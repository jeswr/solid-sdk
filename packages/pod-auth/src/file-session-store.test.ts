// AUTHORED-BY Claude Fable 5.2
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  createFileSessionStore,
  fileSessionStore,
  MAX_SESSION_FILE_BYTES,
  SESSION_LOCK_STALE_MS,
  SESSION_LOCK_WAIT_MS,
} from "./file-session-store.js";
import { forClientCredentials, restoreClientCredentials } from "./node.js";
import { createMockOp } from "./testing.js";

type Call = "lstat" | "fstat" | "open" | "rename" | "rm" | "readdir" | "link";
/** Faults injected around the real file system calls of the module under test. */
const faults = vi.hoisted(() => ({
  /** Runs before a call; may change the file system or throw to fail the call. */
  before: undefined as ((call: Call, path: string, to?: string) => void) | undefined,
  /** Replaces members of a stat result (`fstat` is a stat through an open handle). */
  stat: undefined as
    | ((call: "lstat" | "fstat", path: string) => Record<string, unknown> | undefined)
    | undefined,
  /** A file that reports a small size and then yields more than the limit. */
  grow: false,
}));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  const patched = <T extends object>(target: T, members: Record<string, unknown> | undefined) =>
    members === undefined
      ? target
      : new Proxy(target, {
          get(object, property) {
            if (typeof property === "string" && property in members) return members[property];
            const value = (object as any)[property];
            return typeof value === "function" ? value.bind(object) : value;
          },
        });
  return {
    ...actual,
    lstat: async (path: string) => {
      faults.before?.("lstat", path);
      return patched(await actual.lstat(path), faults.stat?.("lstat", path));
    },
    readdir: async (path: string) => {
      faults.before?.("readdir", path);
      return await actual.readdir(path);
    },
    rename: async (from: string, to: string) => {
      faults.before?.("rename", from, to);
      return await actual.rename(from, to);
    },
    link: async (from: string, to: string) => {
      faults.before?.("link", from, to);
      return await actual.link(from, to);
    },
    rm: async (path: string, options: object) => {
      faults.before?.("rm", path);
      return await actual.rm(path, options);
    },
    open: async (path: string, flags: number, mode?: number) => {
      faults.before?.("open", path);
      const handle = await actual.open(path, flags, mode);
      return patched(handle, {
        stat: async () => {
          faults.before?.("fstat", path);
          return patched(await handle.stat(), faults.stat?.("fstat", path));
        },
        ...(faults.grow
          ? {
              read: async (buffer: Buffer, offset: number, length: number) => {
                const bytesRead = Math.min(length, 100_000);
                buffer.fill(0x20, offset, offset + bytesRead);
                return { bytesRead, buffer };
              },
            }
          : {}),
      });
    },
  };
});

let directory: string;
let file: string;
let lock: string;
const geteuid = process.geteuid;
const uuid = "0f0e0d0c-0b0a-4908-8706-050403020100";
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pod-auth-session-"));
  file = join(directory, "sessions.json");
  lock = `${file}.lock`;
});
afterEach(() => {
  faults.before = undefined;
  faults.stat = undefined;
  faults.grow = false;
  process.geteuid = geteuid;
  vi.restoreAllMocks();
  chmodSync(directory, 0o700);
  rmSync(directory, { recursive: true, force: true });
});
const mode = (path: string) => statSync(path).mode & 0o7777;
const envelope = (entries: Record<string, unknown>) =>
  JSON.stringify({ podAuthSessions: 1, entries });
const secret = "access-token-secret-text";
const rejection = (work: () => Promise<unknown>) =>
  work().then(
    () => undefined,
    (error: Error & { code?: string }) => error,
  );
const aged = (path: string, ms: number) => {
  const then = new Date(Date.now() - ms);
  utimesSync(path, then, then);
};
const isAside = (path: string) => /\.lock\.[0-9a-f-]{36}\.tmp$/.test(path);
const failing = (code: string) => Object.assign(new Error(`${code}: injected`), { code });

test("stores, reads back and removes values in a 0600 file inside a 0700 directory it created", async () => {
  const nested = join(directory, "a", "b", "sessions.json");
  const store = fileSessionStore(nested);
  expect(await store.getItem("one")).toBeNull();
  // Reading, or removing what is not there, creates nothing.
  await store.removeItem("one");
  expect(existsSync(join(directory, "a"))).toBe(false);
  await store.setItem("one", { accessToken: secret, n: 1 });
  await store.setItem("two", { n: 2 });
  expect(mode(nested)).toBe(0o600);
  expect(mode(join(directory, "a"))).toBe(0o700);
  expect(mode(join(directory, "a", "b"))).toBe(0o700);
  expect(statSync(nested).uid).toBe(process.geteuid!());
  expect(await store.getItem("one")).toEqual({ accessToken: secret, n: 1 });
  expect(await store.getItem("two")).toEqual({ n: 2 });
  expect(await store.getItem("three")).toBeNull();
  // A second store on the same path (another process) reads the same data.
  expect(await fileSessionStore(nested).getItem("two")).toEqual({ n: 2 });
  expect(JSON.parse(readFileSync(nested, "utf8"))).toEqual({
    podAuthSessions: 1,
    entries: { one: { accessToken: secret, n: 1 }, two: { n: 2 } },
  });
  // No lock or temporary file is left behind.
  expect(readdirSync(join(directory, "a", "b"))).toEqual(["sessions.json"]);
  await store.removeItem("one");
  expect(await store.getItem("one")).toBeNull();
  expect(mode(nested)).toBe(0o600);
  // Removing an absent key changes nothing; removing the last entry deletes the file.
  const before = statSync(nested).ino;
  await store.removeItem("absent");
  expect(statSync(nested).ino).toBe(before);
  await store.removeItem("two");
  expect(existsSync(nested)).toBe(false);
  await store.removeItem("two");
  expect(readdirSync(join(directory, "a", "b"))).toEqual([]);
});

test("the file mode is exactly 0600 whatever the process umask, and an existing directory is left alone", async () => {
  chmodSync(directory, 0o755);
  const previous = process.umask(0);
  try {
    const store = fileSessionStore(file);
    await store.setItem("k", { v: 1 });
    expect(mode(file)).toBe(0o600);
    process.umask(0o777);
    await store.setItem("k", { v: 2 });
    expect(mode(file)).toBe(0o600);
  } finally {
    process.umask(previous);
  }
  expect(mode(directory)).toBe(0o755);
  expect(await fileSessionStore(file).getItem("k")).toEqual({ v: 2 });
});

test("a relative path is resolved once, against the working directory at creation", async () => {
  const store = fileSessionStore(relative(process.cwd(), file));
  await store.setItem("k", { v: 1 });
  expect(JSON.parse(readFileSync(file, "utf8")).entries).toEqual({ k: { v: 1 } });
});

test.each([[""], [undefined], [7]])("a path of %j is rejected", (path) => {
  expect(() => fileSessionStore(path as string)).toThrow("fileSessionStore requires a file path");
});

test.each([
  0o640, 0o604, 0o660, 0o644, 0o666, 0o700, 0o601, 0o620,
])("a file with mode %o is refused for reading, writing and removing, and left untouched", async (bits) => {
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(file, bits);
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ]) {
    const error = await rejection(work);
    expect(error?.message).toBe("Session file refused: its mode is wider than 0600");
    expect(String(error?.stack)).not.toContain(secret);
  }
  expect(readFileSync(file, "utf8")).toBe(content);
  expect(mode(file)).toBe(bits);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test.each([0o600, 0o400])("a file with mode %o is accepted", async (bits) => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  chmodSync(file, bits);
  expect(await fileSessionStore(file).getItem("k")).toEqual({ v: 1 });
});

test("a file the effective user does not own is refused", async () => {
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(file, content, { mode: 0o600 });
  const owner = statSync(file).uid;
  const store = fileSessionStore(file);
  // The directory is ours; only the opened file reports another owner.
  faults.stat = (call, path) =>
    call === "fstat" && path === file ? { uid: owner + 1 } : undefined;
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.message).toBe(
      "Session file refused: it belongs to another user",
    );
  expect(readFileSync(file, "utf8")).toBe(content);
  faults.stat = undefined;
  expect(await store.getItem("k")).toEqual({ accessToken: secret });
});

test("ownership is judged by the effective user, not the real one", async () => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  const owner = statSync(file).uid;
  const getuid = vi.spyOn(process, "getuid").mockReturnValue(owner + 1);
  // A different real uid changes nothing.
  expect(await fileSessionStore(file).getItem("k")).toEqual({ v: 1 });
  // A different effective uid refuses the directory before the file is even examined.
  process.geteuid = () => owner + 1;
  getuid.mockReturnValue(owner);
  await expect(fileSessionStore(file).getItem("k")).rejects.toThrow(
    "Session file refused: its directory belongs to another user",
  );
});

test.each([
  [0o777, false],
  [0o775, false],
  [0o757, false],
  [0o720, false],
  [0o702, false],
  [0o755, true],
  [0o750, true],
  [0o700, true],
  [0o1777, true],
  [0o1770, true],
])("a parent directory with mode %o is accepted: %s", async (bits, accepted) => {
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(directory, bits);
  const store = fileSessionStore(file);
  if (accepted) {
    expect(await store.getItem("k")).toEqual({ accessToken: secret });
    await store.setItem("k", { v: 1 });
    expect(await store.getItem("k")).toEqual({ v: 1 });
    return;
  }
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.message).toBe(
      "Session file refused: its directory is writable by other users",
    );
  expect(readFileSync(file, "utf8")).toBe(content);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a parent directory another user owns is refused", async () => {
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(file, content, { mode: 0o600 });
  const owner = statSync(directory).uid;
  faults.stat = (call, path) =>
    call === "fstat" && path === directory ? { uid: owner + 1 } : undefined;
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.message).toBe(
      "Session file refused: its directory belongs to another user",
    );
  expect(readFileSync(file, "utf8")).toBe(content);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a parent directory that is a symbolic link is refused, also when swapped in after the check", async () => {
  const real = join(directory, "real");
  mkdirSync(real, { mode: 0o700 });
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(join(real, "sessions.json"), content, { mode: 0o600 });
  const linked = join(directory, "linked");
  symlinkSync(real, linked);
  const store = fileSessionStore(join(linked, "sessions.json"));
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.message).toBe(
      "Session file refused: its directory is a symbolic link",
    );
  // With the path check blinded, the open itself refuses to follow the link.
  faults.stat = (call, path) =>
    call === "lstat" && path === linked ? { isSymbolicLink: () => false } : undefined;
  expect((await rejection(() => store.getItem("k")))?.code).toMatch(/^(ELOOP|ENOTDIR|EMLINK)$/);
  expect((await rejection(() => store.setItem("k", { v: 1 })))?.code).toMatch(
    /^(ELOOP|ENOTDIR|EMLINK)$/,
  );
  expect(readFileSync(join(real, "sessions.json"), "utf8")).toBe(content);
  expect(readdirSync(real)).toEqual(["sessions.json"]);
});

test("without POSIX users (Windows) the directory, mode and owner checks are skipped", async () => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  chmodSync(file, 0o644);
  chmodSync(directory, 0o777);
  (process as { geteuid?: unknown }).geteuid = undefined;
  const store = fileSessionStore(file);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  await store.setItem("k", { v: 2 });
  expect(await store.getItem("k")).toEqual({ v: 2 });
});

test("a symbolic link is refused, whether it points at a session file, elsewhere or nowhere", async () => {
  const target = join(directory, "real.json");
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(target, content, { mode: 0o600 });
  symlinkSync(target, file);
  const store = fileSessionStore(file);
  const refusal = "Session file refused: it is a symbolic link";
  await expect(store.getItem("k")).rejects.toThrow(refusal);
  await expect(store.setItem("k", { v: 1 })).rejects.toThrow(refusal);
  await expect(store.removeItem("k")).rejects.toThrow(refusal);
  expect(readFileSync(target, "utf8")).toBe(content);
  expect(lstatSync(file).isSymbolicLink()).toBe(true);
  expect(readdirSync(directory).sort()).toEqual(["real.json", "sessions.json"]);
  // A dangling link is a link too: it is not treated as a missing file and written through.
  const dangling = join(directory, "dangling.json");
  symlinkSync(join(directory, "missing-target.json"), dangling);
  await expect(fileSessionStore(dangling).setItem("k", { v: 1 })).rejects.toThrow(refusal);
  expect(existsSync(join(directory, "missing-target.json"))).toBe(false);
});

test("a link swapped in after the path check is not followed by the store's own open", async () => {
  const target = join(directory, "real.json");
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(target, content, { mode: 0o600 });
  symlinkSync(target, file);
  // The path check sees a regular file, as it would just before an attacker swaps in a link.
  faults.stat = (call, path) =>
    call === "lstat" && path === file ? { isSymbolicLink: () => false } : undefined;
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.code).toBe("ELOOP");
  expect(readFileSync(target, "utf8")).toBe(content);
  expect(lstatSync(file).isSymbolicLink()).toBe(true);
});

test("a file with a second hard link is refused", async () => {
  const content = envelope({ k: { accessToken: secret } });
  writeFileSync(file, content, { mode: 0o600 });
  const other = join(directory, "kept-by-someone.json");
  linkSync(file, other);
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ])
    expect((await rejection(work))?.message).toBe(
      "Session file refused: it has more than one hard link",
    );
  expect(readFileSync(other, "utf8")).toBe(content);
  rmSync(other);
  expect(await store.getItem("k")).toEqual({ accessToken: secret });
});

test("a reader whose file is replaced or removed mid-read gets the whole version it opened", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: "old" });
  const writer = fileSessionStore(file);
  let replaced = 0;
  faults.before = (call, path) => {
    if (call !== "fstat" || path !== file || replaced++ > 0) return;
    // Another process renames a new version over the file this reader has just opened.
    const next = join(directory, "next");
    writeFileSync(next, envelope({ k: { v: "new" } }), { mode: 0o600 });
    renameSync(next, file);
  };
  // Its link count is now zero: that is not a second hard link, and the read is still whole.
  expect(await store.getItem("k")).toEqual({ v: "old" });
  expect(replaced).toBeGreaterThan(0);
  expect(await store.getItem("k")).toEqual({ v: "new" });
  // The same for a removal: the reader sees the last version, the next reader sees none.
  replaced = 0;
  faults.before = (call, path) => {
    if (call === "fstat" && path === file && replaced++ === 0) rmSync(file);
  };
  expect(await store.getItem("k")).toEqual({ v: "new" });
  expect(await store.getItem("k")).toBeNull();
  // A removal that starts with such a read re-reads under the lock, so it acts on the new file.
  await writer.setItem("k", { v: 1 });
  replaced = 0;
  faults.before = (call, path) => {
    if (call !== "fstat" || path !== file || replaced++ > 0) return;
    const next = join(directory, "next");
    writeFileSync(next, envelope({ k: { v: 2 }, other: { v: 3 } }), { mode: 0o600 });
    renameSync(next, file);
  };
  await store.removeItem("k");
  faults.before = undefined;
  expect(JSON.parse(readFileSync(file, "utf8")).entries).toEqual({ other: { v: 3 } });
});

test("a directory or other non-regular file is refused", async () => {
  mkdirSync(file);
  const store = fileSessionStore(file);
  await expect(store.getItem("k")).rejects.toThrow(
    "Session file refused: it is not a regular file",
  );
  await expect(store.setItem("k", { v: 1 })).rejects.toThrow("not a regular file");
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("file system errors other than a missing file propagate", async () => {
  // The parent of the session file is a regular file, so the path cannot be examined.
  const blocker = join(directory, "blocker");
  writeFileSync(blocker, "");
  const store = fileSessionStore(join(blocker, "sessions.json"));
  expect((await rejection(() => store.getItem("k")))?.code).toBe("ENOTDIR");
  expect((await rejection(() => store.setItem("k", { v: 1 })))?.code).toBeDefined();
  expect((await rejection(() => store.removeItem("k")))?.code).toBe("ENOTDIR");
  // A session file that cannot be examined or opened.
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  const denied = failing("EACCES");
  faults.before = (call, path) => {
    if (call === "open" && path === file) throw denied;
  };
  await expect(fileSessionStore(file).getItem("k")).rejects.toBe(denied);
  faults.before = (call, path) => {
    if (call === "lstat" && path === file) throw denied;
  };
  await expect(fileSessionStore(file).getItem("k")).rejects.toBe(denied);
});

test("a file removed between the path check and the open is an empty store, not an error", async () => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  faults.before = (call, path) => {
    if (call === "open" && path === file) rmSync(file);
  };
  expect(await fileSessionStore(file).getItem("k")).toBeNull();
});

test("a file over the size limit is refused before it is read, and one at the limit is read", async () => {
  const padding = (total: number) => {
    const empty = envelope({ k: { v: "" } }).length;
    return envelope({ k: { v: "x".repeat(total - empty) } });
  };
  writeFileSync(file, padding(MAX_SESSION_FILE_BYTES), { mode: 0o600 });
  expect(statSync(file).size).toBe(MAX_SESSION_FILE_BYTES);
  const store = fileSessionStore(file);
  expect(((await store.getItem("k")) as { v: string }).v.length).toBeGreaterThan(200_000);
  writeFileSync(file, padding(MAX_SESSION_FILE_BYTES + 1), { mode: 0o600 });
  await expect(store.getItem("k")).rejects.toThrow("Session file refused: it is too large");
  await expect(store.setItem("k", { v: 1 })).rejects.toThrow("too large");
  expect(statSync(file).size).toBe(MAX_SESSION_FILE_BYTES + 1);
});

test("a file that grows past the limit while it is read is refused", async () => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  faults.grow = true;
  faults.stat = (call, path) => (call === "fstat" && path === file ? { size: 1 } : undefined);
  await expect(fileSessionStore(file).getItem("k")).rejects.toThrow(
    "Session file refused: it is too large",
  );
});

test("a value that would make the file too large, or is not JSON, is refused and nothing changes", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: 1 });
  const before = readFileSync(file, "utf8");
  await expect(store.setItem("big", { v: "x".repeat(MAX_SESSION_FILE_BYTES) })).rejects.toThrow(
    "Session file refused: it would be too large",
  );
  const cyclic: Record<string, unknown> = { accessToken: secret };
  cyclic.self = cyclic;
  const error = await rejection(() => store.setItem("cyclic", cyclic));
  expect(error?.message).toBe("Session file refused: the session cannot be written as JSON");
  expect(error?.cause).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test.each([
  ["text that is not JSON", `{"accessToken":"${secret}"`],
  ["JSON that is not a session file", JSON.stringify({ accessToken: secret })],
  ["a JSON null", "null"],
  ["a JSON string", JSON.stringify(secret)],
  ["an unknown format version", JSON.stringify({ podAuthSessions: 2, entries: {} })],
  ["entries that are an array", JSON.stringify({ podAuthSessions: 1, entries: [] })],
  ["entries that are null", JSON.stringify({ podAuthSessions: 1, entries: null })],
  ["entries that are missing", JSON.stringify({ podAuthSessions: 1 })],
  ["a private key file", "-----BEGIN OPENSSH PRIVATE KEY-----\nsecret-key-material\n"],
])("a file holding %s is refused and not overwritten or deleted", async (_name, content) => {
  writeFileSync(file, content, { mode: 0o600 });
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ]) {
    const error = await rejection(work);
    expect(error?.message).toBe("Session file refused: it is not a pod-auth session file");
    expect(error?.cause).toBeUndefined();
    expect(String(error?.stack)).not.toContain("secret");
  }
  expect(readFileSync(file, "utf8")).toBe(content);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("an empty file is an empty store, and non-object entries are ignored", async () => {
  writeFileSync(file, "", { mode: 0o600 });
  const store = fileSessionStore(file);
  expect(await store.getItem("k")).toBeNull();
  await store.setItem("k", { v: 1 });
  expect(await store.getItem("k")).toEqual({ v: 1 });
  writeFileSync(file, envelope({ text: "value", none: null, n: 3, ok: { v: 2 } }), {
    mode: 0o600,
  });
  for (const key of ["text", "none", "n"]) expect(await store.getItem(key)).toBeNull();
  expect(await store.getItem("ok")).toEqual({ v: 2 });
});

test("keys that name object internals are ordinary keys", async () => {
  const store = fileSessionStore(file);
  for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    expect(await store.getItem(key)).toBeNull();
    await store.setItem(key, { key });
  }
  const reopened = fileSessionStore(file);
  for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"])
    expect(await reopened.getItem(key)).toEqual({ key });
  expect(({} as { key?: string }).key).toBeUndefined();
  await reopened.removeItem("__proto__");
  expect(await store.getItem("__proto__")).toBeNull();
  expect(await store.getItem("constructor")).toEqual({ key: "constructor" });
});

test("a replacement is written beside the file, under the lock, and renamed over it", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: "old" });
  const old = readFileSync(file, "utf8");
  const inode = statSync(file).ino;
  let during:
    | { names: string[]; current: string; temporary: string; temporaryMode: number }
    | undefined;
  faults.before = (call, from, to) => {
    if (call !== "rename" || to !== file) return;
    during = {
      names: readdirSync(directory).sort(),
      current: readFileSync(file, "utf8"),
      temporary: readFileSync(from, "utf8"),
      temporaryMode: mode(from),
    };
  };
  await store.setItem("k", { v: "new" });
  // At the moment of the rename the old file is intact and the new one is complete.
  expect(during!.names.length).toBe(3);
  expect(during!.names[0]).toBe("sessions.json");
  expect(during!.names[1]).toMatch(/^sessions\.json\.[0-9a-f-]{36}\.tmp$/);
  expect(during!.names[2]).toBe("sessions.json.lock");
  expect(during!.current).toBe(old);
  expect(JSON.parse(during!.temporary).entries).toEqual({ k: { v: "new" } });
  expect(during!.temporaryMode).toBe(0o600);
  expect(statSync(file).ino).not.toBe(inode);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a failed replacement leaves the old file intact and no temporary or lock file behind", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { accessToken: "old" });
  const old = readFileSync(file, "utf8");
  const failure = failing("EIO");
  faults.before = (call, _from, to) => {
    if (call === "rename" && to === file) throw failure;
  };
  await expect(store.setItem("k", { accessToken: secret })).rejects.toBe(failure);
  expect(readFileSync(file, "utf8")).toBe(old);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
  expect(mode(file)).toBe(0o600);
  // Even when the temporary file cannot be cleaned up, the rename failure is the one reported.
  faults.before = (call, path, to) => {
    if (call === "rename" && to === file) throw failure;
    if (call === "rm" && path.endsWith(".tmp")) throw failing("EPERM");
  };
  await expect(store.setItem("k", { accessToken: secret })).rejects.toBe(failure);
  expect(readFileSync(file, "utf8")).toBe(old);
  // The store keeps working after a failure, and the next change removes the leftover.
  faults.before = undefined;
  expect(readdirSync(directory).length).toBe(2);
  await store.setItem("k", { accessToken: "newer" });
  expect(await store.getItem("k")).toEqual({ accessToken: "newer" });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a file that cannot be deleted reports the failure", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: 1 });
  const failure = failing("EPERM");
  faults.before = (call, path) => {
    if (call === "rm" && path === file) throw failure;
  };
  await expect(store.removeItem("k")).rejects.toBe(failure);
  faults.before = undefined;
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
  await store.removeItem("k");
  expect(existsSync(file)).toBe(false);
});

test("concurrent changes through one store are applied one at a time, none lost", async () => {
  const store = fileSessionStore(file);
  await Promise.all(
    Array.from({ length: 12 }, (_unused, index) => store.setItem(`k${index}`, { index })),
  );
  for (let index = 0; index < 12; index++)
    expect(await store.getItem(`k${index}`)).toEqual({ index });
  await Promise.all([
    store.removeItem("k0"),
    store.setItem("k1", { index: "changed" }),
    store.removeItem("k2"),
  ]);
  expect(await store.getItem("k0")).toBeNull();
  expect(await store.getItem("k1")).toEqual({ index: "changed" });
  expect(await store.getItem("k2")).toBeNull();
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("two store objects on one path never lose each other's changes", async () => {
  const a = fileSessionStore(file);
  const b = fileSessionStore(file);
  // One agent logs out while the other renews: the removed record must stay removed and the
  // renewed one must be there, whichever went first.
  for (let round = 0; round < 40; round++) {
    await a.setItem("A", { round });
    await Promise.all([a.removeItem("A"), b.setItem("B", { round })]);
    const entries = JSON.parse(readFileSync(file, "utf8")).entries;
    expect(entries).toEqual({ B: { round } });
  }
  // Interleaved writers of different keys.
  const stores = [a, b, fileSessionStore(file), fileSessionStore(file)];
  await Promise.all(
    Array.from({ length: 24 }, (_unused, index) =>
      stores[index % stores.length]!.setItem(`k${index}`, { index }),
    ),
  );
  const entries = JSON.parse(readFileSync(file, "utf8")).entries;
  for (let index = 0; index < 24; index++) expect(entries[`k${index}`]).toEqual({ index });
  expect(Object.keys(entries).length).toBe(25);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a removal re-reads under the lock: an entry another writer already removed changes nothing", async () => {
  const store = fileSessionStore(file);
  await store.setItem("a", { v: 1 });
  await store.setItem("b", { v: 2 });
  const without = envelope({ b: { v: 2 } });
  let inode: number | undefined;
  faults.before = (call, path) => {
    // Between this store's first look and its lock, another process removes the same entry.
    if (call === "open" && path === lock && inode === undefined) {
      writeFileSync(file, without, { mode: 0o600 });
      inode = statSync(file).ino;
    }
  };
  await store.removeItem("a");
  expect(readFileSync(file, "utf8")).toBe(without);
  expect(statSync(file).ino).toBe(inode);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a change waits for another writer's lock and is refused when it is not released", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: 1 });
  const before = readFileSync(file, "utf8");
  // Injected time: the lock's clock and its retry sleep, so no real waiting and no real races.
  let clock = Date.now();
  const sleeps: number[] = [];
  let onSleep: (() => void) | undefined;
  const timed = () =>
    createFileSessionStore(file, {
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
        onSleep?.();
      },
    });
  // Another live writer: it keeps its lock fresh for longer than anyone waits.
  writeFileSync(lock, "", { mode: 0o600 });
  onSleep = () => utimesSync(lock, new Date(clock), new Date(clock));
  const started = clock;
  const set = await rejection(() => timed().setItem("k", { v: 2 }));
  expect(set?.message).toBe("Session file refused: another writer holds its lock");
  // It waited exactly the bound, in short retries, and not a retry longer.
  expect(clock - started).toBe(SESSION_LOCK_WAIT_MS);
  expect(new Set(sleeps)).toEqual(new Set([20]));
  const remove = await rejection(() => timed().removeItem("k"));
  expect(remove?.message).toBe("Session file refused: another writer holds its lock");
  // Nothing changed, the other writer's lock is still there, and reads never needed it.
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readdirSync(directory).sort()).toEqual(["sessions.json", "sessions.json.lock"]);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  // Once it is released the waiting change goes through.
  let waited = 0;
  onSleep = () => {
    if (++waited === 5) rmSync(lock);
  };
  await timed().setItem("k", { v: 3 });
  expect(waited).toBe(5);
  expect(await store.getItem("k")).toEqual({ v: 3 });
  // A live lock just short of the stale time is not taken over; at the stale time it is.
  writeFileSync(lock, "", { mode: 0o600 });
  const made = statSync(lock).mtimeMs;
  onSleep = undefined;
  const limits = { lockStaleMs: 1_000, lockWaitMs: 40, sleep: async () => {} };
  let reads = 0;
  const almost = createFileSessionStore(file, {
    ...limits,
    now: () => made + (reads++ === 0 ? 0 : 999),
  });
  expect((await rejection(() => almost.setItem("k", { v: 4 })))?.message).toBe(
    "Session file refused: another writer holds its lock",
  );
  expect(existsSync(lock)).toBe(true);
  await createFileSessionStore(file, { ...limits, now: () => made + 1_000 }).setItem("k", {
    v: 5,
  });
  expect(await store.getItem("k")).toEqual({ v: 5 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a lock left by a writer that died is taken over", async () => {
  const store = fileSessionStore(file);
  writeFileSync(lock, "", { mode: 0o600 });
  aged(lock, SESSION_LOCK_STALE_MS + 1_000);
  await store.setItem("k", { v: 1 });
  expect(await store.getItem("k")).toEqual({ v: 1 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
  // A dead lock that is a link is moved away like any other; its target is never touched.
  const target = join(directory, "target");
  writeFileSync(target, "keep");
  symlinkSync(target, lock);
  const old = new Date(Date.now() - SESSION_LOCK_STALE_MS - 1_000);
  const { lutimesSync } = await import("node:fs");
  lutimesSync(lock, old, old);
  await store.setItem("k", { v: 2 });
  expect(await store.getItem("k")).toEqual({ v: 2 });
  expect(readFileSync(target, "utf8")).toBe("keep");
  expect(readdirSync(directory).sort()).toEqual(["sessions.json", "target"]);
});

test.each([
  ["before this waiter gave it a second name", "link"],
  ["after this waiter gave it a second name", "lstat"],
] as const)("a dead lock another waiter took over %s is left alone", async (_name, moment) => {
  const store = fileSessionStore(file);
  writeFileSync(lock, "", { mode: 0o600 });
  aged(lock, SESSION_LOCK_STALE_MS + 1_000);
  let live: { ino: number; mtimeMs: number } | undefined;
  let checked: { ino: number; mtimeMs: number } | undefined;
  faults.before = (call, path) => {
    const takeover =
      moment === "link" ? call === "link" && path === lock : call === "lstat" && isAside(path);
    if (takeover && live === undefined) {
      // A faster waiter removed the dead lock and now holds a live one under the same name.
      rmSync(lock);
      writeFileSync(lock, "", { mode: 0o600 });
      live = statSync(lock);
      // The live holder finishes a little later.
      setTimeout(() => rmSync(lock), 150);
    }
    // What this waiter's clean-up of its second name finds at the lock path.
    if (call === "rm" && isAside(path) && checked === undefined) checked = statSync(lock);
  };
  await store.setItem("k", { v: 1 });
  // The live lock was never moved or removed by this waiter, not even for a moment.
  expect(live).toBeDefined();
  expect(checked?.ino).toBe(live!.ino);
  expect(checked?.mtimeMs).toBe(live!.mtimeMs);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a dead lock that disappears while it is examined is simply retried", async () => {
  const store = fileSessionStore(file);
  writeFileSync(lock, "", { mode: 0o600 });
  aged(lock, SESSION_LOCK_STALE_MS + 1_000);
  let once = false;
  faults.before = (call, from) => {
    if (call === "link" && from === lock && !once) {
      once = true;
      rmSync(lock);
    }
  };
  await store.setItem("k", { v: 1 });
  expect(once).toBe(true);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("eight waiters on one dead lock all write, and none knocks out another", async () => {
  for (let round = 0; round < 10; round++) {
    writeFileSync(lock, "", { mode: 0o600 });
    aged(lock, SESSION_LOCK_STALE_MS + 1_000);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_unused, index) =>
        rejection(() => fileSessionStore(file).setItem(`r${round}w${index}`, { index })),
      ),
    );
    expect(results).toEqual(Array.from({ length: 8 }, () => undefined));
  }
  expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).entries).length).toBe(80);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a lock that cannot be created fails the change with the file system's error", async () => {
  const store = fileSessionStore(file);
  const failure = failing("EROFS");
  faults.before = (call, path) => {
    if (call === "open" && path === lock) throw failure;
  };
  await expect(store.setItem("k", { v: 1 })).rejects.toBe(failure);
  expect(readdirSync(directory)).toEqual([]);
});

test.each([
  ["replaced by another writer's", true],
  ["removed", false],
])("a writer whose lock was %s lock does not write or delete", async (_name, replaced) => {
  const store = fileSessionStore(file);
  await store.setItem("a", { v: 1 });
  await store.setItem("b", { v: 2 });
  const before = readFileSync(file, "utf8");
  // The writer stalls after reading; someone else takes its lock over meanwhile.
  let taken = false;
  faults.before = (call, path) => {
    if (call === "readdir" && path === directory && existsSync(lock) && !taken) {
      taken = true;
      rmSync(lock);
      if (replaced) writeFileSync(lock, "", { mode: 0o600 });
    }
  };
  const refusal = "Session file refused: its lock was taken by another writer";
  expect((await rejection(() => store.setItem("a", { v: 3 })))?.message).toBe(refusal);
  expect(readFileSync(file, "utf8")).toBe(before);
  rmSync(lock, { force: true });
  // The same holds for the removal of the last entry, which would delete the file.
  await store.removeItem("b");
  taken = false;
  expect((await rejection(() => store.removeItem("a")))?.message).toBe(refusal);
  expect(existsSync(file)).toBe(true);
  // The other writer's lock is not removed by the writer that lost its own.
  expect(existsSync(lock)).toBe(replaced);
  expect(readdirSync(directory).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test("temporary files a crashed writer left are removed; nothing else is", async () => {
  const mine = [
    `sessions.json.${uuid}.tmp`,
    `sessions.json.lock.${uuid}.tmp`,
    `sessions.json.${uuid.replace("0f", "1f")}.tmp`,
  ];
  const foreign = [
    "sessions.json.not-a-uuid.tmp",
    `other.json.${uuid}.tmp`,
    `sessions.json.${uuid}.tmp.bak`,
    `sessions.json.${uuid}`,
    `sessions.jsonX${uuid}.tmp`,
    "sessions.json.tmp",
    "unrelated.txt",
  ];
  for (const leftover of [...mine, ...foreign])
    writeFileSync(join(directory, leftover), secret, { mode: 0o600 });
  // A directory with a temporary file's name is not a file this store created.
  const folder = `sessions.json.${uuid.replace("0f", "2f")}.tmp`;
  mkdirSync(join(directory, folder));
  // Only the first two are old enough to be a crash rather than a write in progress elsewhere.
  aged(join(directory, mine[0]!), 120_000);
  aged(join(directory, mine[1]!), 120_000);
  aged(join(directory, folder), 120_000);
  for (const name of foreign) aged(join(directory, name), 120_000);
  const store = fileSessionStore(file);
  expect(await store.getItem("k")).toBeNull();
  expect(readdirSync(directory).sort()).toEqual([...foreign, folder, mine[2]].sort());
  // A change holds the lock, so every temporary file of this store is a leftover.
  await store.setItem("k", { v: 1 });
  expect(readdirSync(directory).sort()).toEqual([...foreign, folder, "sessions.json"].sort());
  for (const name of foreign) expect(readFileSync(join(directory, name), "utf8")).toBe(secret);
});

test("a leftover that cannot be examined or removed never fails anything, nor keeps the others", async () => {
  const names = ["0f", "1f", "2f", "3f"].map(
    (prefix) => `sessions.json.${uuid.replace("0f", prefix)}.tmp`,
  );
  const fresh = () => {
    for (const leftover of names) {
      writeFileSync(join(directory, leftover), secret, { mode: 0o600 });
      aged(join(directory, leftover), 120_000);
    }
  };
  fresh();
  faults.before = (call, path) => {
    if (call === "lstat" && path.endsWith(names[0]!)) throw failing("EIO");
    if (call === "rm" && path.endsWith(names[2]!)) throw failing("EPERM");
  };
  // First use: the two stubborn entries stay, the two after each of them still go.
  const store = fileSessionStore(file);
  expect(await store.getItem("k")).toBeNull();
  expect(readdirSync(directory).sort()).toEqual([names[0], names[2]].sort());
  // The same during a change.
  fresh();
  await store.setItem("k", { v: 1 });
  expect(readdirSync(directory).sort()).toEqual([names[0], names[2], "sessions.json"].sort());
  expect(await store.getItem("k")).toEqual({ v: 1 });
});

test("a client-credentials session survives in the file and restores without a token request", async () => {
  const credentials = { clientId: "file-agent", clientSecret: "file-credential-never-stored" };
  const op = createMockOp({ clientCredentials: credentials });
  const options = {
    issuer: op.issuer,
    ...credentials,
    boundary: [op.root],
    fetch: op.fetch,
    sessionStore: fileSessionStore(file),
  };
  const first = await forClientCredentials(options);
  expect(mode(file)).toBe(0o600);
  const text = readFileSync(file, "utf8");
  expect(text).not.toContain(credentials.clientSecret);
  expect(text).not.toContain("clientSecret");
  expect(text).not.toContain("accessToken");
  expect(text).toContain('"sealed"');
  // A new process: a new store object on the same path.
  const restored = (await restoreClientCredentials({
    ...options,
    sessionStore: fileSessionStore(file),
  }))!;
  expect((await restored.fetch(op.root + "private")).status).toBe(200);
  expect(op.stats.tokens).toBe(1);
  // A file made readable by others is refused: restore rejects, login goes on without storing.
  chmodSync(file, 0o644);
  await expect(restoreClientCredentials(options)).rejects.toThrow("wider than 0600");
  const errors: unknown[] = [];
  const unstored = await forClientCredentials({
    ...options,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect((await unstored.fetch(op.root + "private")).status).toBe(200);
  expect(errors.length).toBe(2);
  expect(readFileSync(file, "utf8")).toBe(text);
  chmodSync(file, 0o600);
  await restored.logout();
  expect(existsSync(file)).toBe(false);
  await first.logout();
  expect(readdirSync(directory)).toEqual([]);
});
