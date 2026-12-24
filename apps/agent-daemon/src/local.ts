// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { CredentialStore } from "@jeswr/agent-credentials";
import { canonicalJson } from "@jeswr/agent-model";
import { randomUUID } from "crypto";
import { constants, lstatSync, type Stats } from "fs";
import { lstat, open, readFile, rename, unlink } from "fs/promises";
import { uptime } from "os";
import { join } from "path";
import { checkedProposalResult, proposalResultKey } from "./proposal-results.js";
import type { Checkpoints, ProcessLease, ProposalResults } from "./types.js";

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
export async function syncDirectory(directory: string) {
  const file = await open(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
export async function readPrivate(
  path: string,
  maxBytes = 1024 * 1024,
): Promise<string | undefined> {
  let file: Awaited<ReturnType<typeof open>>;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.mode & 0o077 ||
      stat.uid !== process.getuid?.() ||
      stat.size > maxBytes
    )
      throw new Error("Unsafe local state");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}
/** HALT records its stop time so Resume freshness doesn't rest on the file's mtime alone. */
const haltRecord = () => `halted ${new Date().toISOString()}\n`;
export async function writePrivate(directory: string, name: string, text: string) {
  const temporary = join(directory, `${randomUUID()}.tmp`);
  const file = await open(temporary, "wx", 0o600);
  try {
    try {
      await file.writeFile(text, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, join(directory, name));
    await syncDirectory(directory);
  } finally {
    try {
      await unlink(temporary);
    } catch {
      // Preserve the original durability failure if temporary cleanup also fails.
    }
  }
}
/** Linux's name for the time since it last started. Other systems have none that can be read here. */
async function bootId(): Promise<string | undefined> {
  try {
    const id = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
    return /^[0-9a-f-]{36}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
/** A crash leaves the lease present. Recovery requires the operator to establish quiescence. */
export async function acquireLocalLease(directory: string, name: string, attempts = 1) {
  const path = join(directory, name);
  let file: Awaited<ReturnType<typeof open>>;
  for (let attempt = 1; ; attempt++) {
    try {
      file = await open(path, "wx", 0o600);
      break;
    } catch (error) {
      if (attempt >= attempts || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  let identity: Stats;
  try {
    await file.writeFile([process.pid, await bootId()].filter(Boolean).join("\n"));
    await file.sync();
    await syncDirectory(directory);
    identity = await file.stat();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(path)
      .then(() => syncDirectory(directory))
      .catch(() => {});
    throw error;
  }
  let released = false;
  return async () => {
    if (released) return;
    try {
      const current = await lstat(path);
      if (current.ino !== identity.ino || current.dev !== identity.dev)
        throw new Error("Process lease replaced");
      await unlink(path);
      await syncDirectory(directory);
    } finally {
      await file.close();
    }
    released = true;
  };
}
export function createProcessLease(directory: string): ProcessLease {
  return {
    async acquire() {
      new CredentialStore({ dir: directory });
      return acquireLocalLease(directory, LEASE);
    },
  };
}
const LEASE = "daemon.lock";
/** Allowance for a clock corrected between a crash and the restart that followed it. */
const BOOT_MARGIN_MS = 60_000;
/**
 * Whether the lease belongs to a live process. `unknown` when the file cannot say, which callers
 * must treat as live. Nothing here takes a lease over.
 */
export async function leaseState(directory: string): Promise<"none" | "live" | "dead" | "unknown"> {
  const path = join(directory, LEASE);
  let written: Stats;
  let text: string | undefined;
  try {
    written = await lstat(path);
    text = await readPrivate(path);
  } catch (error) {
    return missing(error) ? "none" : "unknown";
  }
  if (text === undefined) return "none";
  const [, pid, boot] = /^([1-9]\d{0,9})(?:\n([0-9a-f-]{36}))?$/.exec(text) ?? [];
  if (pid === undefined) return "unknown";
  const current = await bootId();
  // Process numbers start again after a restart, so a lease from before it has no process.
  if (boot && current && boot !== current) return "dead";
  try {
    process.kill(Number(pid), 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return "dead";
  }
  if (boot && current) return "live";
  // Without that name, only the file's time says whether the process could be another one, and a
  // computer whose clock was wrong when the agent started has the wrong time on it.
  return written.mtimeMs < Date.now() - uptime() * 1000 - BOOT_MARGIN_MS ? "unknown" : "live";
}
/** What to say when the lease can't show whether its process is the agent. */
export const unsureLease = (path: string) =>
  `Your agent may already be running on this computer, but it isn't possible to tell. If you are sure it isn't, delete the file ${path}, then try again.`;
/** Remove a crashed process's lease, only on the operator's explicit decision. */
export async function clearDeadLease(
  directory: string,
  confirm: () => Promise<boolean>,
): Promise<boolean> {
  const path = join(directory, LEASE);
  const before = await lstat(path);
  if ((await leaseState(directory)) !== "dead") throw new Error("Process lease is not dead");
  if (!(await confirm())) return false;
  const now = await lstat(path);
  if (now.ino !== before.ino || now.mtimeMs !== before.mtimeMs)
    throw new Error("Process lease replaced");
  await unlink(path);
  await syncDirectory(directory);
  return true;
}
export function createLocalState(directory: string) {
  new CredentialStore({ dir: directory });
  // Only Resume takes the lock. Halt must work even after a crashed lock holder.
  // The dispatch fence treats the lock as stopped while HALT is being removed.
  const mutateHalt = async (work: () => Promise<void>) => {
    const path = join(directory, "halt.lock");
    let lock: Awaited<ReturnType<typeof open>> | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        lock = await open(path, "wx", 0o600);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    if (!lock) throw new Error("Local stop is locked");
    let release = false;
    try {
      // Persist the dispatch fence before temporarily moving HALT.
      await syncDirectory(directory);
      await work();
      release = true;
    } finally {
      await lock.close();
      if (!release) {
        try {
          await lstat(join(directory, "HALT"));
          await syncDirectory(directory);
          release = true;
        } catch {
          // Recovery could not establish a durable HALT. Retain the lock fence.
        }
      }
      if (release) {
        await unlink(path);
        await syncDirectory(directory);
      }
    }
  };
  const proposalResults: ProposalResults = {
    async get(key) {
      const text = await readPrivate(join(directory, `proposal-${proposalResultKey(key)}.json`));
      return text === undefined ? undefined : checkedProposalResult(JSON.parse(text));
    },
    async put(key, result) {
      await writePrivate(
        directory,
        `proposal-${proposalResultKey(key)}.json`,
        canonicalJson(checkedProposalResult(result)),
      );
    },
  };
  // Matrix and Teams can return 1 MiB cursors. A JSON string can take six
  // bytes per control character plus its two surrounding quotes.
  const maxCursorBytes = 1024 * 1024;
  const validCursor = (value: unknown): value is string =>
    typeof value === "string" && Buffer.byteLength(value) <= maxCursorBytes;
  const checkpoints: Checkpoints = {
    async get(account) {
      const text = await readPrivate(
        join(directory, `cursor-${key(account)}.json`),
        maxCursorBytes * 6 + 2,
      );
      if (text === undefined) return undefined;
      const cursor: unknown = JSON.parse(text);
      if (!validCursor(cursor)) throw new Error("Invalid cursor state");
      return cursor;
    },
    async put(account, cursor) {
      if (!validCursor(cursor)) throw new Error("Invalid cursor");
      await writePrivate(directory, `cursor-${key(account)}.json`, JSON.stringify(cursor));
    },
  };
  const halted = async () => {
    for (const name of ["HALT", "halt.lock"]) {
      try {
        await lstat(join(directory, name));
        return true;
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
    return false;
  };
  return {
    checkpoints,
    proposalResults,
    halted,
    assertNotHalted() {
      for (const name of ["HALT", "halt.lock"]) {
        try {
          lstatSync(join(directory, name));
        } catch (error) {
          if (missing(error)) continue;
          throw error;
        }
        throw new Error("Local stop active");
      }
    },
    async halt() {
      await writePrivate(directory, "HALT", haltRecord());
    },
    /**
     * The trusted host verifies a fresh owner Resume before removing the local stop. The
     * check runs under halt.lock (the dispatch fence), against the stop time recorded in
     * HALT and its mtime, whichever is later; a HALT without a readable time is kept.
     */
    async resume(authorize: (haltedAt: number) => Promise<boolean>) {
      const path = join(directory, "HALT");
      try {
        await lstat(path);
      } catch (error) {
        if (missing(error)) return false;
        throw error;
      }
      await mutateHalt(async () => {
        const halted = await lstat(path);
        if (!halted.isFile()) throw new Error("A fresh signed Resume is required");
        const recorded = /^halted (\S+)\n$/.exec((await readPrivate(path)) ?? "")?.[1];
        const at = Date.parse(recorded ?? "");
        if (!Number.isFinite(at))
          throw new Error("This local stop has no recorded time, so it was kept");
        if (!(await authorize(Math.max(at, halted.mtimeMs))))
          throw new Error("A fresh signed Resume is required");
        const current = await lstat(path);
        if (
          current.ino !== halted.ino ||
          current.dev !== halted.dev ||
          current.mtimeMs !== halted.mtimeMs ||
          current.ctimeMs !== halted.ctimeMs
        )
          throw new Error("HALT changed during resume");
        // Rename first so we can inspect the identity actually removed. A Halt
        // can replace the file between the identity check above and this rename.
        const removed = join(directory, `${randomUUID()}.halt`);
        await rename(path, removed);
        try {
          const moved = await lstat(removed);
          if (
            moved.ino !== halted.ino ||
            moved.dev !== halted.dev ||
            moved.mtimeMs !== halted.mtimeMs
          )
            throw new Error("HALT changed during resume");
          await unlink(removed);
          try {
            await lstat(path);
          } catch (error) {
            if (!missing(error)) throw error;
            await syncDirectory(directory);
            return;
          }
          throw new Error("HALT changed during resume");
        } catch (error) {
          // Keep any new Halt, or restore one if the renamed file was newer or
          // a filesystem failure prevented us from establishing absence.
          await writePrivate(directory, "HALT", haltRecord());
          await unlink(removed).catch(() => {});
          throw error;
        }
      });
      return true;
    },
    async status() {
      let leasePresent = false;
      try {
        await lstat(join(directory, LEASE));
        leasePresent = true;
      } catch (error) {
        if (!missing(error)) throw error;
      }
      return { halted: await halted(), leasePresent };
    },
  };
}
function key(account: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(account)) throw new Error("Invalid account identifier");
  return account;
}
