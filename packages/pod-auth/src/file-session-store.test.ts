// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { spawn } from "node:child_process";
import { once } from "node:events";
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
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  createFileSessionStore,
  fileSessionStore,
  MAX_SESSION_FILE_BYTES,
  SESSION_LOCK_WAIT_MS,
} from "./file-session-store.js";
import { forClientCredentials, restoreClientCredentials } from "./node.js";
import { createMockOp } from "./testing.js";

type Call = "lstat" | "fstat" | "open" | "rename" | "rm" | "readdir" | "rmdir";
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
  /** Selected host or process metadata for deterministic reboot and PID-reuse fixtures. */
  metadata: new Map<string, string | Error>(),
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
    readFile: async (path: string, encoding: BufferEncoding) => {
      const value = faults.metadata.get(path);
      if (value instanceof Error) throw value;
      return value ?? actual.readFile(path, encoding);
    },
    readlink: async (path: string) => faults.metadata.get(path) ?? actual.readlink(path),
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
    rmdir: async (path: string) => {
      faults.before?.("rmdir", path);
      return await actual.rmdir(path);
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
  faults.metadata.clear();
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
  [0o1777, false],
  [0o1770, false],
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
  faults.before = (call, _path, to) => {
    // Between this store's first look and its lock, another process removes the same entry.
    if (call === "rename" && to === lock && inode === undefined) {
      writeFileSync(file, without, { mode: 0o600 });
      inode = statSync(file).ino;
    }
  };
  await store.removeItem("a");
  expect(readFileSync(file, "utf8")).toBe(without);
  expect(statSync(file).ino).toBe(inode);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

// Capture a real marker instead of duplicating the host fingerprint algorithm here.
async function markerFor(platform = process.platform) {
  const parent = mkdtempSync(join(tmpdir(), "pod-auth-marker-"));
  const path = join(parent, "probe");
  let marker = "";
  try {
    await createFileSessionStore(path, { platform }).setItem("probe", {
      toJSON() {
        marker = readdirSync(`${path}.lock`).join("");
        return {};
      },
    });
    return marker;
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}
let suffix: string;
beforeAll(async () => {
  suffix = (await markerFor()).split(".").slice(2).join(".");
});
const owner = (pid = process.pid) => join(lock, `${pid}.${uuid}.${suffix}`);
function heldBy(pid = process.pid) {
  mkdirSync(lock, { mode: 0o700 });
  mkdirSync(owner(pid));
}
const releaseLock = () => rmSync(lock, { recursive: true, force: true });

function holdMarker(marker: string) {
  mkdirSync(lock, { mode: 0o700 });
  const path = join(lock, marker);
  mkdirSync(path);
  return path;
}

const machinePath = "/etc/machine-id";
const bootPath = "/proc/sys/kernel/random/boot_id";
const namespacePath = "/proc/self/ns/pid";
const statPath = (pid: number | "self") => `/proc/${pid}/stat`;
const procStat = (ticks: number) =>
  `${process.pid} (worker ) one) S ${"0 ".repeat(18)}${ticks} 12 34\n`;
const linuxHost = () => {
  faults.metadata.set(machinePath, "a".repeat(32));
  faults.metadata.set(bootPath, uuid);
  faults.metadata.set(namespacePath, "pid:[100]");
  faults.metadata.set(statPath("self"), procStat(123));
  faults.metadata.set(statPath(process.pid), procStat(123));
};

test.each([
  "reboot",
  "PID reuse",
])("a stale owner with this process's live PID is recovered after %s", async (change) => {
  linuxHost();
  const store = createFileSessionStore(file, { platform: "linux", sleep: async () => {} });
  await store.setItem("login", { secret });
  const marker = await markerFor("linux");
  expect(marker.endsWith(`.${uuid}.123`)).toBe(true);
  expect(marker).not.toContain("a".repeat(32));
  holdMarker(marker);
  if (change === "reboot") faults.metadata.set(bootPath, uuid.replace("0f", "1f"));
  else {
    faults.metadata.set(statPath("self"), procStat(234));
    faults.metadata.set(statPath(process.pid), procStat(234));
  }
  await store.removeItem("login");
  expect(readdirSync(directory)).toEqual([]);
});

test.each([
  "host",
  "namespace",
  "unverified reboot",
])("refuses a foreign lock (%s) even if the PID appears dead", async (change) => {
  linuxHost();
  if (change === "unverified reboot") faults.metadata.set(machinePath, failing("ENOENT"));
  const path = holdMarker(await markerFor("linux"));
  if (change === "host") faults.metadata.set(machinePath, "b".repeat(32));
  if (change === "namespace") faults.metadata.set(namespacePath, "pid:[101]");
  if (change === "unverified reboot") faults.metadata.set(bootPath, uuid.replace("0f", "1f"));
  const probe = vi.spyOn(process, "kill").mockImplementation(() => {
    throw failing("ESRCH");
  });
  const timer = lockTimer();
  const store = createFileSessionStore(file, { platform: "linux", ...timer });
  const error = await rejection(() => store.removeItem("login"));
  expect(timer.now()).toBe(SESSION_LOCK_WAIT_MS);
  expect(error?.message).toContain("host");
  expect(error?.message).toContain(`Stop all writers, then remove ${lock} and retry`);
  expect(probe).not.toHaveBeenCalled();
  expect(existsSync(path)).toBe(true);
});

function lockTimer(afterWait?: (tick: number) => void) {
  let tick = 0;
  return {
    now: () => tick,
    sleep: async (ms: number) => {
      tick += ms;
      afterWait?.(tick);
    },
  };
}

test("breaking a foreign lock requires explicit boolean opt-in", () => {
  expect(() => fileSessionStore(file, { breakForeignLock: "true" as never })).toThrow("boolean");
});

test("the public store requires an own recovery option and only consumes it on a mutation", async () => {
  const marker = (await markerFor()).split(".");
  marker[2] = "f".repeat(32);
  const held = holdMarker(marker.join("."));
  let tick = 0;
  vi.spyOn(performance, "now").mockImplementation(() => tick);
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === lock) tick += SESSION_LOCK_WAIT_MS;
  };
  const inherited = fileSessionStore(file, Object.create({ breakForeignLock: true }));
  await expect(inherited.setItem("k", { secret })).rejects.toThrow("Stop all writers");
  expect(existsSync(held)).toBe(true);
  const store = fileSessionStore(file, { breakForeignLock: true });
  expect(await store.getItem("k")).toBeNull();
  await store.setItem("k", { secret });
  expect(existsSync(lock)).toBe(false);
  expect(await store.getItem("k")).toEqual({ secret });
});

test("one explicit recovery lets a restarted container log out after a bounded wait", async () => {
  linuxHost();
  faults.metadata.set(machinePath, failing("ENOENT"));
  await createFileSessionStore(file, { platform: "linux" }).setItem("login", { secret });
  const marker = await markerFor("linux");
  const held = holdMarker(marker);
  faults.metadata.set(namespacePath, "pid:[101]");
  const timer = lockTimer(() => expect(existsSync(held)).toBe(true));
  const store = createFileSessionStore(file, {
    platform: "linux",
    breakForeignLock: true,
    ...timer,
  });
  expect(await store.getItem("login")).toEqual({ secret });
  await store.removeItem("login");
  expect(timer.now()).toBe(SESSION_LOCK_WAIT_MS);
  expect(readdirSync(directory)).toEqual([]);
  const next = holdMarker(marker);
  await expect(store.setItem("login", { secret })).rejects.toThrow("Stop all writers");
  expect(timer.now()).toBe(2 * SESSION_LOCK_WAIT_MS);
  expect(existsSync(next)).toBe(true);
});

test.each([
  "wait",
  "release",
])("a different foreign writer cannot be broken during %s", async (phase) => {
  linuxHost();
  const first = holdMarker(await markerFor("linux"));
  const successor = await markerFor("linux");
  faults.metadata.set(namespacePath, "pid:[101]");
  let next: string | undefined;
  function replace() {
    releaseLock();
    next = holdMarker(successor);
  }
  const timer = lockTimer((tick) => {
    if (phase === "wait" && tick === 60) replace();
  });
  const store = createFileSessionStore(file, {
    platform: "linux",
    breakForeignLock: true,
    ...timer,
  });
  faults.before = (call, path) => {
    if (phase === "release" && call === "rmdir" && path === first) replace();
  };
  await expect(store.setItem("k", { secret })).rejects.toThrow();
  expect(timer.now()).toBe(SESSION_LOCK_WAIT_MS);
  expect(next).toBe(join(lock, successor));
  expect(readdirSync(lock)).toEqual([successor]);
  expect(existsSync(file)).toBe(false);
});

test.each([
  "foreign",
  "legacy",
  "unverifiable",
  "unknown",
])("waits for a %s owner to release normally", async (kind) => {
  linuxHost();
  const marker = await markerFor("linux");
  holdMarker(kind === "legacy" ? `${process.pid}.${uuid}` : kind === "unknown" ? "other" : marker);
  if (kind === "foreign") faults.metadata.set(namespacePath, "pid:[101]");
  if (kind === "unverifiable")
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw failing("EPERM");
    });
  const timer = lockTimer((tick) => {
    if (tick === 60) releaseLock();
  });
  const store = createFileSessionStore(file, { platform: "linux", ...timer });
  await store.setItem("after", { v: 1 });
  expect(timer.now()).toBe(60);
  expect(await store.getItem("after")).toEqual({ v: 1 });
});

test("explicit recovery never evicts a verified live owner", async () => {
  heldBy();
  const store = createFileSessionStore(file, { breakForeignLock: true, lockWaitMs: 0 });
  await expect(store.setItem("k", { secret })).rejects.toThrow("another writer");
  expect(existsSync(owner())).toBe(true);
  expect(existsSync(file)).toBe(false);
});

test.each([
  [statPath("self"), "0 (other) S 0"],
  [statPath("self"), `${process.pid} (unclosed`],
  [statPath(process.pid), `${process.pid} (short) S`],
  [statPath(process.pid), procStat(123).replace("123", "bad")],
  [bootPath, "unknown"],
  [namespacePath, "unknown"],
] as const)("ambiguous process metadata at %s fails closed (%s)", async (path, bad) => {
  linuxHost();
  const held = holdMarker(await markerFor("linux"));
  faults.metadata.set(path, bad);
  const store = createFileSessionStore(file, { platform: "linux", lockWaitMs: 0 });
  await expect(store.setItem("k", { secret })).rejects.toThrow("cannot determine lock process");
  expect(existsSync(held)).toBe(true);
  expect(existsSync(file)).toBe(false);
});

test.each([
  "EPERM",
  "EACCES",
])("Windows rename %s waits for a live writer, then removes an empty lock", async (code) => {
  const held = holdMarker(await markerFor("win32"));
  let waits = 0;
  const store = createFileSessionStore(file, {
    platform: "win32",
    now: () => waits * 20,
    sleep: async () => {
      if (++waits === 1) rmSync(held, { recursive: true });
    },
  });
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === lock && existsSync(lock)) throw failing(code);
  };
  await store.setItem("k", { secret });
  expect(waits).toBe(2);
  expect(await store.getItem("k")).toEqual({ secret });
  expect(existsSync(lock)).toBe(false);
});

test("foreign versions, malformed owner fields and multiple markers never permit takeover", async () => {
  const store = createFileSessionStore(file, { lockWaitMs: 0, breakForeignLock: true });
  const marker = `${process.pid}.${uuid}.${suffix}`;
  for (const invalid of [
    marker.replace(suffix, `bad.${suffix.split(".").slice(1).join(".")}`),
    `${process.pid}.${uuid}`,
    `abc.${uuid}.${suffix}`,
    `0.${uuid}.${suffix}`,
    `2147483648.${uuid}.${suffix}`,
    `0${marker}`,
    `${process.pid}.bad.${suffix}`,
    `${marker}bad`,
  ]) {
    const held = holdMarker(invalid);
    await expect(store.setItem("k", { secret })).rejects.toThrow("unrecognized lock owner");
    expect(existsSync(held)).toBe(true);
    releaseLock();
  }
  heldBy();
  mkdirSync(join(lock, "other"));
  await expect(store.setItem("k", { secret })).rejects.toThrow("unrecognized lock owner");
  expect(readdirSync(lock)).toHaveLength(2);
});

test("a paused writer remains exclusive across clock jumps, until release or a bounded refusal", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: 1 });
  heldBy();
  aged(lock, 86_400_000);
  let tick = 0;
  let releaseAt = Infinity;
  const waiting = createFileSessionStore(file, {
    now: () => tick,
    sleep: async (ms) => {
      tick += ms;
      if (tick === releaseAt) releaseLock();
    },
  });
  await expect(waiting.setItem("k", { v: 2 })).rejects.toThrow("another writer holds its lock");
  expect(tick).toBe(SESSION_LOCK_WAIT_MS);
  await expect(waiting.removeItem("k")).rejects.toThrow("another writer holds its lock");
  expect(tick).toBe(2 * SESSION_LOCK_WAIT_MS);
  expect(existsSync(owner())).toBe(true);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  releaseAt = tick + 60;
  await waiting.setItem("k", { v: 3 });
  expect(tick).toBe(releaseAt);
  expect(await store.getItem("k")).toEqual({ v: 3 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("one live child writer excludes a competing process and a crashed child leaves a recoverable lock", async () => {
  const source = new URL("./file-session-store.ts", import.meta.url).href;
  const store = fileSessionStore(file);
  await store.setItem("first", { n: 1 });
  // The child signals from inside the real critical section. No wall-time sleeps.
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {createFileSessionStore} from ${JSON.stringify(source)};
    const store=createFileSessionStore(process.argv[1]);
    await store.setItem("paused",{toJSON(){
      process.send("locked");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
    }});
  `,
      file,
    ],
    { stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  const exited = once(child, "exit");
  try {
    const [status] = await Promise.race([once(child, "message"), exited]);
    expect(status).toBe("locked");
    aged(lock, 86_400_000);
    const contender = createFileSessionStore(file, { lockWaitMs: 0 });
    await expect(contender.setItem("second", { n: 2 })).rejects.toThrow(
      "another writer holds its lock",
    );
    expect(await store.getItem("first")).toEqual({ n: 1 });
    expect(await store.getItem("second")).toBeNull();
  } finally {
    child.kill("SIGKILL");
    await exited;
  }
  expect(existsSync(lock)).toBe(true);
  await store.setItem("second", { n: 2 });
  expect(JSON.parse(readFileSync(file, "utf8")).entries).toEqual({
    first: { n: 1 },
    second: { n: 2 },
  });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

function deadHolder() {
  const pid = 123456;
  heldBy(pid);
  const kill = process.kill.bind(process);
  vi.spyOn(process, "kill").mockImplementation((id, signal) => {
    if (id === pid && signal === 0) throw failing("ESRCH");
    return kill(id, signal);
  });
  return owner(pid);
}

test.each([
  "marker",
  "directory",
])("a stale waiter at %s removal cannot remove a live successor", async (moment) => {
  const dead = deadHolder();
  let swapped = false;
  faults.before = (call, path) => {
    if (call === "rmdir" && path === (moment === "marker" ? dead : lock) && !swapped) {
      swapped = true;
      releaseLock();
      heldBy();
    }
  };
  const waiting = createFileSessionStore(file, { lockWaitMs: 0 });
  await expect(waiting.setItem("k", { v: 1 })).rejects.toThrow("another writer holds its lock");
  expect(swapped).toBe(true);
  expect(existsSync(owner())).toBe(true);
  expect(existsSync(file)).toBe(false);
  releaseLock();
  await waiting.setItem("k", { v: 1 });
  expect(await waiting.getItem("k")).toEqual({ v: 1 });
});

test("a lock disappearing during inspection is retried", async () => {
  heldBy();
  let removed = false;
  faults.before = (call, path) => {
    if (call === "readdir" && path === lock && !removed) {
      removed = true;
      releaseLock();
    }
  };
  const sleep = vi.fn(async () => {});
  const store = createFileSessionStore(file, { sleep });
  await store.setItem("k", { v: 1 });
  expect(removed).toBe(true);
  expect(await store.getItem("k")).toEqual({ v: 1 });
});

test("a release interrupted between marker and directory removal is recoverable", async () => {
  heldBy();
  let removed = false;
  faults.before = (call, path) => {
    if (call === "readdir" && path === lock && !removed) {
      removed = true;
      rmSync(owner(), { recursive: true });
    }
  };
  const store = createFileSessionStore(file, { sleep: async () => {} });
  await store.setItem("k", { v: 1 });
  expect(removed).toBe(true);
  expect(await store.getItem("k")).toEqual({ v: 1 });
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("eight concurrent waiters reclaim a dead holder without losing updates", async () => {
  deadHolder();
  const sleep = async () => await new Promise<void>((done) => setImmediate(done));
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      createFileSessionStore(file, { sleep }).setItem(String(i), { i }),
    ),
  );
  expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).entries)).toHaveLength(8);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test.each([
  "EPERM",
  "EACCES",
  "ENOSYS",
  "ENOTSUP",
  "EROFS",
])("unsupported lock publication is reported immediately (%s)", async (code) => {
  const failure = failing(code);
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === lock) throw failure;
  };
  const sleep = vi.fn();
  await expect(
    createFileSessionStore(file, { sleep, platform: "darwin" }).setItem("k", { secret }),
  ).rejects.toBe(failure);
  expect(sleep).not.toHaveBeenCalled();
  expect(readdirSync(directory)).toEqual([]);
});

test.each([
  "acquire",
  "write",
])("a secondary release error preserves the original %s failure", async (step) => {
  const primary = failing("EROFS");
  const cleanup = vi.fn(() => {
    throw failing("EBUSY");
  });
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === (step === "acquire" ? lock : file)) throw primary;
    if (call === "rmdir") cleanup();
  };
  const store = createFileSessionStore(file, lockTimer());
  await expect(store.setItem("k", { secret })).rejects.toBe(primary);
  expect(cleanup).toHaveBeenCalledTimes(3);
  expect(existsSync(file)).toBe(false);
});

test.each([
  ["EBUSY", "marker"],
  ["EBUSY", "directory"],
  ["EPERM", "marker"],
])("a transient %s removing the %s retries before returning from the write", async (code, step) => {
  const pause = vi.fn(async () => {});
  const store = createFileSessionStore(file, { platform: "win32", sleep: pause });
  let attempts = 0;
  faults.before = (call, path) => {
    if (call === "rmdir" && (step === "marker" ? path !== lock : path === lock) && ++attempts < 3)
      throw failing(code);
  };
  await store.setItem("key", { v: 1 });
  expect(attempts).toBe(3);
  expect(pause).toHaveBeenCalledTimes(2);
  expect(existsSync(lock)).toBe(false);
  expect(await store.getItem("key")).toEqual({ v: 1 });
});

test("Windows rename permission denial without a lock preserves the original error", async () => {
  const failure = failing("EACCES");
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === lock) throw failure;
  };
  const timer = lockTimer();
  const store = createFileSessionStore(file, { platform: "win32", ...timer });
  await expect(store.setItem("k", { secret })).rejects.toBe(failure);
  expect(timer.now()).toBe(SESSION_LOCK_WAIT_MS);
  expect(readdirSync(directory)).toEqual([]);
});

test("only a confirmed dead writer's matching populated staging directory is swept", async () => {
  const marker = await markerFor();
  const staging = (pid: number) => `${lock}.${pid}.${uuid}.pending`;
  const stage = (pid: number, contents?: string) => {
    mkdirSync(staging(pid));
    if (contents) mkdirSync(join(staging(pid), contents));
  };
  const dead = 123456;
  const original = process.kill.bind(process);
  vi.spyOn(process, "kill").mockImplementation((id, signal) => {
    if (id === dead) throw failing("ESRCH");
    return original(id, signal);
  });
  stage(dead, `${dead}.${uuid}.${suffix}`);
  stage(process.pid, `${process.pid}.${uuid}.${suffix}`);
  stage(dead + 1, marker); // Mismatched name.
  stage(dead + 2); // No owner information.
  stage(dead + 3, `${dead + 3}.${uuid}`); // Legacy marker.
  symlinkSync(staging(process.pid), staging(dead + 4));
  await fileSessionStore(file).setItem("k", { secret });
  expect(existsSync(staging(dead))).toBe(false);
  for (const pid of [process.pid, dead + 1, dead + 2, dead + 3, dead + 4])
    expect(existsSync(staging(pid))).toBe(true);
});

test("a failed directory removal reports the failure and leaves a recoverable empty lock", async () => {
  const store = fileSessionStore(file);
  const failure = failing("EIO");
  faults.before = (call, path) => {
    if (call === "rmdir" && path === lock) throw failure;
  };
  await expect(store.setItem("k", { secret })).rejects.toBe(failure);
  expect(readdirSync(lock)).toEqual([]);
  faults.before = undefined;
  await store.setItem("next", { v: 1 });
  expect(await store.getItem("k")).toEqual({ secret });
  expect(await store.getItem("next")).toEqual({ v: 1 });
  expect(existsSync(lock)).toBe(false);
});

test("uncertain liveness and unsupported cleanup never result in takeover", async () => {
  heldBy();
  const probe = vi.spyOn(process, "kill").mockImplementation(() => {
    throw failing("EPERM");
  });
  const timer = lockTimer();
  const store = createFileSessionStore(file, timer);
  await expect(store.setItem("k", { secret })).rejects.toMatchObject({ code: "EPERM" });
  expect(timer.now()).toBe(SESSION_LOCK_WAIT_MS);
  expect(existsSync(owner())).toBe(true);
  probe.mockRestore();
  releaseLock();
  const dead = deadHolder();
  faults.before = (call, path) => {
    if (call === "rmdir" && path === dead) throw failing("ENOTSUP");
  };
  await expect(store.setItem("k", { secret })).rejects.toMatchObject({ code: "ENOTSUP" });
  expect(existsSync(dead)).toBe(true);
  expect(existsSync(file)).toBe(false);
});

test("legacy files, symlinks and unrecognized owners are refused without following or removing them", async () => {
  const store = createFileSessionStore(file, { lockWaitMs: 0, breakForeignLock: true });
  const target = join(directory, "target");
  mkdirSync(target);
  mkdirSync(join(target, `123.${uuid}`));
  symlinkSync(target, lock);
  // Some file systems report collisions with links as EEXIST.
  faults.before = (call, _path, to) => {
    if (call === "rename" && to === lock) throw failing("EEXIST");
  };
  await expect(store.setItem("k", { secret })).rejects.toThrow("unrecognized lock path");
  faults.before = undefined;
  expect(lstatSync(lock).isSymbolicLink()).toBe(true);
  expect(readdirSync(target)).toEqual([`123.${uuid}`]);
  rmSync(lock);
  writeFileSync(lock, "legacy");
  await expect(store.setItem("k", { secret })).rejects.toThrow();
  expect(readFileSync(lock, "utf8")).toBe("legacy");
  rmSync(lock);
  mkdirSync(lock);
  mkdirSync(join(lock, "other"));
  await expect(store.setItem("k", { secret })).rejects.toThrow("unrecognized lock");
  expect(readdirSync(lock)).toEqual(["other"]);
  expect(existsSync(file)).toBe(false);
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
      releaseLock();
      if (replaced) heldBy();
    }
  };
  const refusal = "Session file refused: its lock was taken by another writer";
  expect((await rejection(() => store.setItem("a", { v: 3 })))?.message).toBe(refusal);
  expect(readFileSync(file, "utf8")).toBe(before);
  releaseLock();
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
