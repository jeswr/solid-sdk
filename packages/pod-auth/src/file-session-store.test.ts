// AUTHORED-BY Claude Fable 5.2
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fileSessionStore, MAX_SESSION_FILE_BYTES } from "./file-session-store.js";
import { forClientCredentials, restoreClientCredentials } from "./node.js";
import { createMockOp } from "./testing.js";

/** Faults injected into the real file system calls of the module under test. */
const faults = vi.hoisted(() => ({
  rename: undefined as (() => Promise<void>) | undefined,
  beforeRename: undefined as (() => void) | undefined,
  grow: false,
}));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      faults.beforeRename?.();
      if (faults.rename) return await faults.rename();
      return await actual.rename(from, to);
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      if (!faults.grow) return handle;
      // A file that reports a small size and then yields more than the limit.
      return new Proxy(handle, {
        get(target, property) {
          if (property === "stat")
            return async () => {
              const stat = await target.stat();
              return new Proxy(stat, {
                get: (s, p) =>
                  p === "size"
                    ? 1
                    : typeof (s as any)[p] === "function"
                      ? (s as any)[p].bind(s)
                      : (s as any)[p],
              });
            };
          if (property === "read")
            return async (buffer: Buffer, offset: number, length: number) => {
              const bytesRead = Math.min(length, 100_000);
              buffer.fill(0x20, offset, offset + bytesRead);
              return { bytesRead, buffer };
            };
          const value = (target as any)[property];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  };
});

let directory: string;
let file: string;
const getuid = process.getuid;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pod-auth-session-"));
  file = join(directory, "sessions.json");
});
afterEach(() => {
  faults.rename = undefined;
  faults.beforeRename = undefined;
  faults.grow = false;
  process.getuid = getuid;
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});
const mode = (path: string) => statSync(path).mode & 0o7777;
const envelope = (entries: Record<string, unknown>) =>
  JSON.stringify({ podAuthSessions: 1, entries });
const secret = "access-token-secret-text";

test("stores, reads back and removes values in a 0600 file inside a 0700 directory it created", async () => {
  const nested = join(directory, "a", "b", "sessions.json");
  const store = fileSessionStore(nested);
  expect(await store.getItem("one")).toBeNull();
  expect(existsSync(join(directory, "a"))).toBe(false);
  await store.setItem("one", { accessToken: secret, n: 1 });
  await store.setItem("two", { n: 2 });
  expect(mode(nested)).toBe(0o600);
  expect(mode(join(directory, "a"))).toBe(0o700);
  expect(mode(join(directory, "a", "b"))).toBe(0o700);
  expect(statSync(nested).uid).toBe(process.getuid!());
  expect(await store.getItem("one")).toEqual({ accessToken: secret, n: 1 });
  expect(await store.getItem("two")).toEqual({ n: 2 });
  expect(await store.getItem("three")).toBeNull();
  // A second store on the same path (another process) reads the same data.
  expect(await fileSessionStore(nested).getItem("two")).toEqual({ n: 2 });
  expect(JSON.parse(readFileSync(nested, "utf8"))).toEqual({
    podAuthSessions: 1,
    entries: { one: { accessToken: secret, n: 1 }, two: { n: 2 } },
  });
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
    const error = await work().then(
      () => undefined,
      (e: Error) => e,
    );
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

test("a file owned by another user is refused", async () => {
  writeFileSync(file, envelope({ k: { accessToken: secret } }), { mode: 0o600 });
  const owner = statSync(file).uid;
  process.getuid = () => owner + 1;
  const store = fileSessionStore(file);
  await expect(store.getItem("k")).rejects.toThrow(
    "Session file refused: it belongs to another user",
  );
  await expect(store.setItem("k", { v: 1 })).rejects.toThrow("another user");
  process.getuid = getuid;
  expect(await store.getItem("k")).toEqual({ accessToken: secret });
});

test("without POSIX users (Windows) the mode and owner checks are skipped", async () => {
  writeFileSync(file, envelope({ k: { v: 1 } }), { mode: 0o600 });
  chmodSync(file, 0o644);
  (process as { getuid?: unknown }).getuid = undefined;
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

test("a link swapped in after the check is not followed", async () => {
  // The lstat check is bypassed here, as if the file were replaced by a link just after it.
  const fs = await import("node:fs/promises");
  const target = join(directory, "real.json");
  writeFileSync(target, envelope({ k: { accessToken: secret } }), { mode: 0o600 });
  symlinkSync(target, file);
  const { constants } = await import("node:fs");
  await expect(
    fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK),
  ).rejects.toMatchObject({ code: "ELOOP" });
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
  await expect(store.getItem("k")).rejects.toMatchObject({ code: "ENOTDIR" });
  await expect(store.setItem("k", { v: 1 })).rejects.toMatchObject({ code: "ENOTDIR" });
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
  const error = await store.setItem("cyclic", cyclic).then(
    () => undefined,
    (e: Error) => e,
  );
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
])("a file holding %s is refused and never overwritten or deleted", async (_name, content) => {
  writeFileSync(file, content, { mode: 0o600 });
  const store = fileSessionStore(file);
  for (const work of [
    () => store.getItem("k"),
    () => store.setItem("k", { v: 1 }),
    () => store.removeItem("k"),
  ]) {
    const error = await work().then(
      () => undefined,
      (e: Error) => e,
    );
    expect(error?.message).toBe("Session file refused: it is not a pod-auth session file");
    expect(error?.cause).toBeUndefined();
    expect(String(error?.stack)).not.toContain("secret");
  }
  expect(readFileSync(file, "utf8")).toBe(content);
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

test("a replacement is written beside the file and renamed over it: readers never see part of it", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: "old" });
  const old = readFileSync(file, "utf8");
  const inode = statSync(file).ino;
  let during: { names: string[]; current: string; temporary: string; temporaryMode: number };
  faults.beforeRename = () => {
    const names = readdirSync(directory).sort();
    const temporary = names.find((name) => name.endsWith(".tmp"))!;
    during = {
      names,
      current: readFileSync(file, "utf8"),
      temporary: readFileSync(join(directory, temporary), "utf8"),
      temporaryMode: mode(join(directory, temporary)),
    };
  };
  await store.setItem("k", { v: "new" });
  // At the moment of the rename the old file is intact and the new one is complete.
  expect(during!.names.length).toBe(2);
  expect(during!.names[1]).toMatch(/^sessions\.json\.[0-9a-f-]{36}\.tmp$/);
  expect(during!.current).toBe(old);
  expect(JSON.parse(during!.temporary).entries).toEqual({ k: { v: "new" } });
  expect(during!.temporaryMode).toBe(0o600);
  expect(statSync(file).ino).not.toBe(inode);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
});

test("a failed replacement leaves the old file intact and no temporary file behind", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { accessToken: "old" });
  const old = readFileSync(file, "utf8");
  const failure = Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
  faults.rename = async () => {
    throw failure;
  };
  await expect(store.setItem("k", { accessToken: secret })).rejects.toBe(failure);
  expect(readFileSync(file, "utf8")).toBe(old);
  expect(readdirSync(directory)).toEqual(["sessions.json"]);
  expect(mode(file)).toBe(0o600);
  // Even when the temporary file cannot be cleaned up, the rename failure is the one reported.
  const fs = await import("node:fs/promises");
  vi.spyOn(fs, "rm").mockRejectedValueOnce(new Error("cleanup failed"));
  await expect(store.setItem("k", { accessToken: secret })).rejects.toBe(failure);
  expect(readFileSync(file, "utf8")).toBe(old);
  // The store keeps working after a failure.
  faults.rename = undefined;
  await store.setItem("k", { accessToken: "newer" });
  expect(await store.getItem("k")).toEqual({ accessToken: "newer" });
});

test("a file that cannot be deleted reports the failure", async () => {
  const store = fileSessionStore(file);
  await store.setItem("k", { v: 1 });
  const fs = await import("node:fs/promises");
  const failure = Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
  vi.spyOn(fs, "rm").mockRejectedValueOnce(failure);
  await expect(store.removeItem("k")).rejects.toBe(failure);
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
  expect(text).toContain('"accessToken"');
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
});
