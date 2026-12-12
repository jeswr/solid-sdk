// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  rmdir,
} from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { KvStore } from "./types.js";

/** The largest session file that is read or written. One stored session is about 1 KiB. */
export const MAX_SESSION_FILE_BYTES = 256 * 1024;
/** How long a change waits for another writer's lock before it is refused. */
export const SESSION_LOCK_WAIT_MS = 3_000;
const LOCK_RETRY_MS = 20;
/** Temporary files this old were left by a crash and still hold a session. */
const TEMPORARY_STALE_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Internal seams for tests of contention and platform-specific filesystem behavior. */
export interface FileSessionStoreInternals {
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
  lockWaitMs?: number;
  platform?: NodeJS.Platform;
}

const refuse = (reason: string) => new Error(`Session file refused: ${reason}`);
const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;

/** Linux stat field 22 is measured in ticks since boot. The command in parentheses
 * can contain spaces and closing parentheses. Never use an ambiguous procfs view. */
async function startTicks(pid: number | "self") {
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  const end = stat.lastIndexOf(") ");
  const ticks = stat.slice(end + 2).split(" ")[19] ?? "";
  if (
    !stat.startsWith(`${pid === "self" ? process.pid : pid} (`) ||
    end < 0 ||
    !/^\d+$/.test(ticks)
  )
    throw refuse("cannot determine lock process start time");
  return ticks;
}

async function lockIdentity(platform: NodeJS.Platform) {
  let machine = "";
  let namespace = "";
  let boot = "-";
  let start = "-";
  if (platform === "linux") {
    const id = (await readFile("/etc/machine-id", "utf8").catch(() => "")).trim();
    if (/^[0-9a-f]{32}$/.test(id)) machine = id;
    namespace = await readlink("/proc/self/ns/pid");
    boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
    if (!/^pid:\[\d+\]$/.test(namespace) || !UUID.test(boot))
      throw refuse("cannot determine lock process namespace or boot");
    start = await startTicks("self");
  }
  // Scope PID probes to this host and PID namespace without putting machine IDs in paths.
  const scope = createHash("sha256")
    .update(JSON.stringify(["pod-auth file lock", platform, hostname(), machine, namespace]))
    .digest("hex")
    .slice(0, 32);
  return { scope, boot, start, stableHost: machine !== "" };
}
type LockIdentity = Awaited<ReturnType<typeof lockIdentity>>;

async function deadOwner(marker: string, local: LockIdentity) {
  const parts = marker.split(".");
  const [pidText, nonce = "", scope, boot = "", start = ""] = parts;
  const pid = Number(pidText);
  if (
    parts.length !== 5 ||
    !Number.isInteger(pid) ||
    pid <= 0 ||
    pid > 0x7fffffff ||
    pidText !== String(pid) ||
    !UUID.test(nonce) ||
    (local.boot === "-" ? boot !== "-" || start !== "-" : !UUID.test(boot) || !/^\d+$/.test(start))
  )
    throw refuse("unrecognized lock owner");
  if (scope !== local.scope) throw refuse("lock belongs to another host or PID namespace");
  if (boot !== local.boot) {
    // A hostname alone cannot distinguish a reboot from another host with the same name.
    if (!local.stableHost) throw refuse("cannot verify the host of a lock from another boot");
    return true;
  }
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (errorCode(error) !== "ESRCH") throw error;
    return true;
  }
  // A PID can be reused even within the same boot. Never infer death from elapsed time.
  return local.boot !== "-" && (await startTicks(pid)) !== start;
}

/**
 * A session store for Node agents, kept in one JSON file in a directory private to the current
 * user. Several processes (or several store objects) may share the file.
 *
 * - The file is created with mode 0600, and a parent directory this creates with mode 0700.
 * - Every change holds a lock directory (`<file>.lock`, published atomically) while it re-reads the
 *   file, writes a new file beside it and renames it into place. Concurrent changes are applied
 *   one after another, none is lost, and a reader sees the old or the new contents, never part of
 *   either. A change waits up to three seconds. Only a confirmed dead process loses its lock.
 *   Use one machine and PID namespace, with atomic directory rename and non-recursive rmdir.
 *   Linux requires procfs and checks start ticks for PID reuse. Recovery across a reboot
 *   requires a matching host, machine ID and namespace. Other platforms use host and PID.
 * - On POSIX it refuses a parent directory that is a symbolic link, is owned by another user, or
 *   is writable by group or others, even with the sticky bit: in such a directory another user
 *   could swap the file between any check and its use.
 * - It refuses (rejects, without reading the contents) a symbolic link, anything that is not a
 *   regular file, a file with a second hard link, a file larger than 256 KiB, and on POSIX a file
 *   that any other user can access (any mode bit outside 0600) or that the effective user does
 *   not own.
 * - It refuses a file that is not one of its own (other JSON, or not JSON) and does not replace
 *   or delete it. This is a check before the write; it holds because the directory is private.
 * - Removing the last entry deletes the file. Temporary files a crashed writer left behind are
 *   removed by the next change, and by the first use of a store once they are a minute old.
 *
 * What POSIX path calls cannot rule out: ancestors of the directory are not checked, so a
 * directory reached through a path another user can rename is not protected; root can do
 * anything; and ACLs that grant more than the mode bits show are not seen.
 *
 * On Windows there are no POSIX mode bits or numeric owners, so the directory, mode and owner
 * checks are skipped and links are only checked before the open: keep the file in a directory
 * only the service account can use.
 *
 * Errors name the path and the reason, never the contents.
 */
export function fileSessionStore(path: string): KvStore {
  return createFileSessionStore(path);
}

/** {@link fileSessionStore} with its internal seams; not part of the package's public entry. */
export function createFileSessionStore(
  path: string,
  internals: FileSessionStoreInternals = {},
): KvStore {
  const now = internals.now ?? (() => performance.now());
  const pause = internals.sleep ?? sleep;
  const lockWaitMs = internals.lockWaitMs ?? SESSION_LOCK_WAIT_MS;
  const platform = internals.platform ?? process.platform;
  if (typeof path !== "string" || path.length === 0)
    throw new TypeError("fileSessionStore requires a file path");
  const file = resolve(path);
  const directory = dirname(file);
  const name = basename(file);
  const lock = `${file}.lock`;
  /** Session write remnants, including the previous lock protocol’s temporary hard links. */
  const ownTemporary = (candidate: string) => {
    const prefix = [`${name}.lock.`, `${name}.`].find((p) => candidate.startsWith(p));
    return (
      prefix !== undefined &&
      candidate.endsWith(".tmp") &&
      UUID.test(candidate.slice(prefix.length, -".tmp".length))
    );
  };

  /** Refuse a directory in which another user could replace the files (POSIX only). */
  const privateDirectory = async (): Promise<void> => {
    const user = process.geteuid?.();
    if (user === undefined) return;
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      if ((await lstat(directory)).isSymbolicLink())
        throw refuse("its directory is a symbolic link");
      // The checks below are on the opened directory, not on whatever the path names later.
      handle = await open(
        directory,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
    } catch (error) {
      // Nothing to protect yet; a write creates the directory first.
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    try {
      const stat = await handle.stat();
      if (stat.uid !== user) throw refuse("its directory belongs to another user");
      if ((stat.mode & 0o022) !== 0) throw refuse("its directory is writable by other users");
    } finally {
      await handle.close();
    }
  };

  /** Best-effort cleanup of temporary files and a dead writer's marked staging directories. */
  const sweep = async (olderThanMs: number, local?: LockIdentity): Promise<void> => {
    let candidates: string[];
    try {
      candidates = await readdir(directory);
    } catch {
      return;
    }
    // A reader cannot tell whether a writer is paused before rename. Check after listing so
    // any new writer's unique temporary name cannot be among the candidates.
    if (olderThanMs > 0 && existsSync(lock)) return;
    for (const candidate of candidates) {
      const leftover = join(directory, candidate);
      try {
        if (local && candidate.startsWith(`${name}.lock.`) && candidate.endsWith(".pending")) {
          await recover(leftover, local);
          continue;
        }
        if (!ownTemporary(candidate)) continue;
        const stat = await lstat(leftover);
        if (stat.isFile() && (olderThanMs === 0 || Date.now() - stat.mtimeMs >= olderThanMs))
          await rm(leftover, { force: true });
      } catch {
        /* Housekeeping only: one stubborn entry must not keep the others. */
      }
    }
  };
  let opened: Promise<void> | undefined;
  const firstUse = () => {
    opened ??= sweep(TEMPORARY_STALE_MS);
    return opened;
  };

  const read = async (): Promise<Map<string, {}>> => {
    await privateDirectory();
    await firstUse();
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      if ((await lstat(file)).isSymbolicLink()) throw refuse("it is a symbolic link");
      // O_NOFOLLOW closes the window between the check above and the open (absent on Windows).
      handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      // Also when another process removed the file between the two calls.
      if (errorCode(error) === "ENOENT") return new Map();
      throw error;
    }
    let text: string;
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw refuse("it is not a regular file");
      const user = process.geteuid?.();
      if (user !== undefined) {
        if (stat.uid !== user) throw refuse("it belongs to another user");
        if ((stat.mode & 0o177) !== 0) throw refuse("its mode is wider than 0600");
      }
      // A second name would keep the session readable after this one is deleted. A count of
      // zero is a file another writer replaced or removed after the open: the handle still
      // reads the whole version that was current when this read began.
      if (stat.nlink > 1) throw refuse("it has more than one hard link");
      if (stat.size > MAX_SESSION_FILE_BYTES) throw refuse("it is too large");
      // Bounded even if the file grows after the check.
      const buffer = Buffer.alloc(MAX_SESSION_FILE_BYTES + 1);
      let length = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
        if (length > MAX_SESSION_FILE_BYTES) throw refuse("it is too large");
      }
      text = buffer.toString("utf8", 0, length);
    } finally {
      await handle.close();
    }
    // A file created empty (touch, mktemp) holds no sessions yet.
    if (text.length === 0) return new Map();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // The parser's message quotes the text it failed on; never pass it along.
      throw refuse("it is not a pod-auth session file");
    }
    const entries = (parsed as { entries?: unknown } | null)?.entries;
    if (
      (parsed as { podAuthSessions?: unknown } | null)?.podAuthSessions !== 1 ||
      typeof entries !== "object" ||
      entries === null ||
      Array.isArray(entries)
    )
      throw refuse("it is not a pod-auth session file");
    const sessions = new Map<string, {}>();
    for (const [key, value] of Object.entries(entries))
      if (typeof value === "object" && value !== null) sessions.set(key, value);
    return sessions;
  };

  // Only remove the precise owner's marker. A successor has a different marker even in the
  // same process. Non-recursive rmdir can never remove a successor's non-empty directory.
  const release = async (parent: string, owner: string) => {
    try {
      await rmdir(join(parent, owner));
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
    await removeEmpty(parent);
  };
  const removeEmpty = async (parent: string) => {
    try {
      await rmdir(parent);
    } catch (error) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(String(errorCode(error)))) throw error;
    }
  };

  async function recover(parent: string, local: LockIdentity) {
    try {
      if (!(await lstat(parent)).isDirectory()) throw refuse("unrecognized lock path");
      const entries = await readdir(parent);
      if (entries.length === 0) {
        // Windows cannot rename over even an empty lock directory. Empty staging
        // directories, however, may still be awaiting their marker.
        if (parent === lock) await removeEmpty(parent);
        return;
      }
      if (entries.length !== 1) throw refuse("unrecognized lock owner");
      const marker = entries[0]!;
      if (
        parent !== lock &&
        parent !== `${lock}.${marker.split(".").slice(0, 2).join(".")}.pending`
      )
        return;
      if (await deadOwner(marker, local)) await release(parent, marker);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
  }

  /** Publish a populated directory in one step. Rename cannot replace a non-empty directory. */
  const acquire = async (local: LockIdentity) => {
    const id = `${process.pid}.${randomUUID()}`;
    const owner = `${id}.${local.scope}.${local.boot}.${local.start}`;
    const staging = `${lock}.${id}.pending`;
    const deadline = now() + lockWaitMs;
    await mkdir(staging, { mode: 0o700 });
    try {
      await chmod(staging, 0o700);
      await mkdir(join(staging, owner), { mode: 0o700 });
      for (;;) {
        try {
          await rename(staging, lock);
          return owner;
        } catch (error) {
          const code = errorCode(error);
          const windowsBusy = platform === "win32" && (code === "EPERM" || code === "EACCES");
          if (!windowsBusy && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
        }
        await recover(lock, local);
        if (now() >= deadline) throw refuse("another writer holds its lock");
        await pause(LOCK_RETRY_MS);
      }
    } catch (error) {
      await release(staging, owner).catch(() => {});
      throw error;
    }
  };

  /** Replace the file only while our unique owner marker is present. */
  const write = async (sessions: Map<string, {}>, owner: string): Promise<void> => {
    const stillHeld = () => {
      if (!existsSync(join(lock, owner))) throw refuse("its lock was taken by another writer");
    };
    if (sessions.size === 0) {
      stillHeld();
      // `force`: a file another process already removed is not an error.
      await rm(file, { force: true });
      return;
    }
    let text: string;
    try {
      text = JSON.stringify({ podAuthSessions: 1, entries: Object.fromEntries(sessions) });
    } catch {
      throw refuse("the session cannot be written as JSON");
    }
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length > MAX_SESSION_FILE_BYTES) throw refuse("it would be too large");
    const temporary = `${file}.${randomUUID()}.tmp`;
    // O_EXCL: never write through an existing file or link under the temporary name.
    const handle = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      try {
        // The creation mode is subject to the process umask; make it exact.
        await handle.chmod(0o600);
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      stillHeld();
      await rename(temporary, file);
    } catch (error) {
      try {
        await rm(temporary, { force: true });
      } catch {
        /* The original failure is the one to report. */
      }
      throw error;
    }
  };

  /** Read, change and write under the lock; `change` says whether anything changed. */
  const locked = async (change: (sessions: Map<string, {}>) => boolean): Promise<void> => {
    await privateDirectory();
    const local = await lockIdentity(platform);
    const owner = await acquire(local);
    try {
      const sessions = await read();
      if (change(sessions)) {
        await sweep(0, local);
        await write(sessions, owner);
      }
    } catch (error) {
      // Cleanup must never replace the failure of the operation itself.
      await release(lock, owner).catch(() => {});
      throw error;
    }
    await release(lock, owner);
  };

  // Changes through one store object queue here instead of contending for the lock.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(change: () => Promise<T>): Promise<T> => {
    const result = queue.then(change);
    queue = result.catch(() => {});
    return result;
  };

  return {
    // A read needs no lock: the file is only ever replaced whole.
    getItem: async (key) => (await read()).get(key) ?? null,
    setItem: (key, value) =>
      exclusive(async () => {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await locked((sessions) => {
          sessions.set(key, value);
          return true;
        });
      }),
    removeItem: (key) =>
      exclusive(async () => {
        // Even an absent key may have a write in progress. Only a missing parent needs no lock.
        if (!(await read()).has(key) && !existsSync(directory)) return;
        await locked((sessions) => sessions.delete(key));
      }),
  };
}
