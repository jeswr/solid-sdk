// AUTHORED-BY Claude Fable 5.2
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { KvStore } from "./types.js";

/** The largest session file that is read or written. One stored session is about 1 KiB. */
export const MAX_SESSION_FILE_BYTES = 256 * 1024;

const refuse = (reason: string) => new Error(`Session file refused: ${reason}`);
const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;

/**
 * A session store for Node agents, kept in one JSON file that only the current user can read.
 *
 * - The file is created with mode 0600, and a parent directory this creates with mode 0700.
 * - Every change writes a new file beside it and renames it into place, so a reader sees the old
 *   or the new contents, never part of either.
 * - It refuses (rejects, without reading the contents) a symbolic link, anything that is not a
 *   regular file, a file larger than 256 KiB, and on POSIX a file that any other user can access
 *   (any mode bit outside 0600) or that the current user does not own.
 * - It refuses a file that is not one of its own (other JSON, or not JSON), and never overwrites
 *   or deletes one: point it at the wrong path and that file is left alone.
 * - Removing the last entry deletes the file.
 *
 * On Windows there are no POSIX mode bits or numeric owners, so the mode and owner checks are
 * skipped and the file gets the permissions its directory grants: keep it in a directory only
 * the service account can read. Changes are serialized within this store; separate processes
 * writing the same file do not corrupt it, but the last writer wins.
 *
 * Errors name the path and the reason, never the contents.
 */
export function fileSessionStore(path: string): KvStore {
  if (typeof path !== "string" || path.length === 0)
    throw new TypeError("fileSessionStore requires a file path");
  const file = resolve(path);
  const directory = dirname(file);

  const read = async (): Promise<Map<string, {}>> => {
    try {
      if ((await lstat(file)).isSymbolicLink()) throw refuse("it is a symbolic link");
    } catch (error) {
      if (errorCode(error) === "ENOENT") return new Map();
      throw error;
    }
    // O_NOFOLLOW closes the window between the check above and the open (absent on Windows).
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let text: string;
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw refuse("it is not a regular file");
      const uid = process.getuid?.();
      if (uid !== undefined) {
        if (stat.uid !== uid) throw refuse("it belongs to another user");
        if ((stat.mode & 0o177) !== 0) throw refuse("its mode is wider than 0600");
      }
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

  const write = async (sessions: Map<string, {}>): Promise<void> => {
    if (sessions.size === 0) {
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
    await mkdir(directory, { recursive: true, mode: 0o700 });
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

  // One change at a time: each is a read of the whole file followed by a replacement.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(change: () => Promise<T>): Promise<T> => {
    const result = queue.then(change);
    queue = result.catch(() => {});
    return result;
  };

  return {
    getItem: async (key) => (await exclusive(read)).get(key) ?? null,
    setItem: (key, value) =>
      exclusive(async () => {
        const sessions = await read();
        sessions.set(key, value);
        await write(sessions);
      }),
    removeItem: (key) =>
      exclusive(async () => {
        const sessions = await read();
        if (sessions.delete(key)) await write(sessions);
      }),
  };
}
