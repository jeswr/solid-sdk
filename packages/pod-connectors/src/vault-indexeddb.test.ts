// AUTHORED-BY Codex GPT-6.1-Sol
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ConnectorTokenVault,
  ConnectorVaultError,
  deleteLegacyVaultDatabases,
  IndexedDbVaultStore,
  LEGACY_VAULT_DATABASE_NAME,
  MAX_VAULT_RECORDS,
  VAULT_KEY_PBKDF2_ITERATIONS,
  vaultId,
} from "./vault.js";

/** Minimal structured-cloning IDB fake: queued transactions, commit/abort and cursors.
 * No provider/network or browser globals are used. Writes roll back on abort.
 */
function fakeIndexedDb() {
  type Request = { result?: unknown; onsuccess?: () => void; onerror?: () => void };
  const databases = new Map<string, Map<string, Map<IDBValidKey, unknown>>>();
  const connections: { onversionchange?: () => void }[] = [];
  let tail = Promise.resolve();
  let failOpen = false;
  let failCommit = false;
  let blocked = false;
  let failDelete: "error" | "blocked" | "throw" | undefined;
  const factory = {
    deleteDatabase(name: string) {
      if (failDelete === "throw") throw new Error("delete refused");
      const request: Request & { onblocked?: () => void } = {};
      queueMicrotask(() => {
        if (failDelete === "error") request.onerror?.();
        else if (failDelete === "blocked") request.onblocked?.();
        else {
          databases.delete(name);
          request.onsuccess?.();
        }
      });
      return request;
    },
    open(name: string) {
      const request: Request & { onupgradeneeded?: () => void; onblocked?: () => void } = {};
      queueMicrotask(() => {
        if (failOpen) {
          request.onerror?.();
          return;
        }
        if (blocked) {
          request.onblocked?.();
          return;
        }
        let data = databases.get(name);
        const fresh = !data;
        if (!data) {
          data = new Map();
          databases.set(name, data);
        }
        const storage = data;
        let closed = false;
        const db: {
          onversionchange?: () => void;
          close(): void;
          createObjectStore(name: string): void;
          transaction(name: string, mode: string): unknown;
        } = {
          close() {
            closed = true;
          },
          createObjectStore(name: string) {
            storage.set(name, new Map());
          },
          transaction(name: string, _mode: string) {
            if (closed) throw new Error("closed database");
            let finish!: () => void;
            const ready = tail;
            tail = new Promise<void>((resolve) => {
              finish = resolve;
            });
            let local: Map<IDBValidKey, unknown>;
            let pending = 0;
            let aborted = false;
            let started = false;
            const tx: {
              oncomplete?: () => void;
              onabort?: () => void;
              onerror?: () => void;
              abort(): void;
              objectStore(): unknown;
            } = {
              abort() {
                if (!aborted) {
                  aborted = true;
                  queueMicrotask(() => {
                    tx.onabort?.();
                    finish();
                  });
                }
              },
              objectStore() {
                return store;
              },
            };
            const commit = () =>
              queueMicrotask(() => {
                if (aborted || pending || !started) return;
                if (failCommit) {
                  tx.abort();
                  return;
                }
                storage.set(name, local);
                tx.oncomplete?.();
                finish();
              });
            const schedule = (action: () => void) => {
              pending++;
              void ready.then(() => {
                if (!started) {
                  local = new Map(storage.get(name));
                  started = true;
                }
                if (!aborted) {
                  try {
                    action();
                  } catch {
                    tx.abort();
                  }
                }
                pending--;
                commit();
              });
            };
            const operation = (read: () => unknown) => {
              const request: Request = {};
              schedule(() => {
                request.result = structuredClone(read());
                request.onsuccess?.();
              });
              return request;
            };
            const store = {
              transaction: tx,
              get(key: IDBValidKey) {
                return operation(() => local.get(key));
              },
              count() {
                return operation(() => local.size);
              },
              put(value: unknown, key: IDBValidKey) {
                return operation(() => {
                  local.set(key, structuredClone(value));
                  return key;
                });
              },
              delete(key: IDBValidKey) {
                return operation(() => {
                  local.delete(key);
                });
              },
              openKeyCursor() {
                const request: Request = {};
                let keys: IDBValidKey[] | undefined;
                let index = 0;
                const next = () =>
                  schedule(() => {
                    keys ??= [...local.keys()];
                    const key = keys[index++];
                    request.result = key === undefined ? null : { key, continue: next };
                    request.onsuccess?.();
                  });
                next();
                return request;
              },
            };
            return tx;
          },
        };
        connections.push(db);
        request.result = db;
        if (fresh) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  } as unknown as IDBFactory;
  return {
    factory,
    databases,
    connections,
    failOpen: () => {
      failOpen = true;
    },
    failCommit: () => {
      failCommit = true;
    },
    blocked: () => {
      blocked = true;
    },
    failDelete: (mode: typeof failDelete) => {
      failDelete = mode;
    },
  };
}

const key = { connectorId: "spotify", account: "fixture" };
const OWNER = "https://alice.example/profile/card#me";
const databaseName = (owner: string) =>
  JSON.stringify(["pod-connectors-vault", 1, createHash("sha256").update(owner).digest("hex")]);
const OWNER_DB = databaseName(OWNER);
describe("IndexedDB encrypted vault", () => {
  it("keeps each Pod owner's records in a separate database", async () => {
    const fake = fakeIndexedDb();
    const other = "https://bob.example/profile/card#me";
    await new IndexedDbVaultStore(OWNER, fake.factory).put(vaultId(key), "sealed");
    const second = new IndexedDbVaultStore(other, fake.factory);
    expect(await second.get(vaultId(key))).toBeUndefined();
    expect(await second.list()).toEqual([]);
    expect([...fake.databases.keys()]).toEqual([OWNER_DB, databaseName(other)]);
    // Review finding A-5: no WebID appears in a database name.
    expect([...fake.databases.keys()].join()).not.toMatch(/alice|bob|example/);
    expect(OWNER_DB).toMatch(/^\["pod-connectors-vault",1,"[0-9a-f]{64}"\]$/);
    expect(await new IndexedDbVaultStore(OWNER, fake.factory).get(vaultId(key))).toBe("sealed");
  });
  it("fails closed without an owner WebID and has no shared default database", () => {
    const fake = fakeIndexedDb();
    for (const owner of [
      undefined,
      "",
      "default",
      "pod-connectors-vault",
      "owner",
      "urn:uuid:5f4d5b0e-7a53-4b7a-8d6c-0a3d7c2b9e11",
      "file:///home/alice",
      "https://user:secret@alice.example/profile/card#me",
      "https://alice.example/profile/card#me ",
      "https://alice.example/pro\u0000file",
      "https://alice.example/\ud800",
      `https://alice.example/${"a".repeat(2048)}`,
      42,
    ])
      expect(() => new IndexedDbVaultStore(owner as string, fake.factory)).toThrow(
        ConnectorVaultError,
      );
    expect(
      () => new IndexedDbVaultStore("http://localhost:3000/alice#me", fake.factory),
    ).not.toThrow();
    expect(fake.databases.size).toBe(0);
  });
  it("fails with the generic error when the owner digest cannot be computed, then recovers", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValueOnce(new Error());
    try {
      const error = await store.get(vaultId(key)).catch((error) => error);
      expect(error).toBeInstanceOf(ConnectorVaultError);
      expect(error.cause).toBeUndefined();
      expect(fake.databases.size).toBe(0);
      digest.mockRejectedValueOnce(new Error());
      await expect(store.withLock(vaultId(key), async () => 1)).rejects.toBeInstanceOf(
        ConnectorVaultError,
      );
    } finally {
      digest.mockRestore();
    }
    await store.put(vaultId(key), "sealed");
    expect([...fake.databases.keys()]).toEqual([OWNER_DB]);
  });
  it("deletes the databases earlier releases left behind and never a current one", async () => {
    // Review finding A-4: the old shared database is unreachable through the owner-scoped store.
    const fake = fakeIndexedDb();
    const seed = (name: string) =>
      fake.databases.set(name, new Map([["records", new Map([["id", "sealed"]])]]));
    await new IndexedDbVaultStore(OWNER, fake.factory).put(vaultId(key), "sealed");
    seed(LEGACY_VAULT_DATABASE_NAME);
    seed("host-label");
    expect(LEGACY_VAULT_DATABASE_NAME).toBe("pod-connectors-vault");
    expect(await deleteLegacyVaultDatabases({ factory: fake.factory })).toBe(true);
    expect([...fake.databases.keys()]).toEqual([OWNER_DB, "host-label"]);
    // Absent databases count as deleted; duplicates are deleted once.
    expect(
      await deleteLegacyVaultDatabases({
        factory: fake.factory,
        names: ["host-label", "host-label", LEGACY_VAULT_DATABASE_NAME],
      }),
    ).toBe(true);
    expect([...fake.databases.keys()]).toEqual([OWNER_DB]);
    // Refused names are reported and skipped; the legacy default is still deleted.
    seed(LEGACY_VAULT_DATABASE_NAME);
    for (const names of [[OWNER_DB], [""], ["a".repeat(257)], [42 as unknown as string]]) {
      expect(await deleteLegacyVaultDatabases({ factory: fake.factory, names })).toBe(false);
      expect([...fake.databases.keys()]).toEqual([OWNER_DB]);
    }
    seed(LEGACY_VAULT_DATABASE_NAME);
    for (const names of [new Array<string>(65).fill("x"), "host-label" as unknown as string[]]) {
      expect(await deleteLegacyVaultDatabases({ factory: fake.factory, names })).toBe(false);
      expect(fake.databases.has(LEGACY_VAULT_DATABASE_NAME)).toBe(true);
    }
    expect(await new IndexedDbVaultStore(OWNER, fake.factory).get(vaultId(key))).toBe("sealed");
  });
  it("reports an unconfirmed legacy deletion without throwing", async () => {
    const fake = fakeIndexedDb();
    for (const mode of ["error", "blocked", "throw"] as const) {
      fake.failDelete(mode);
      expect(await deleteLegacyVaultDatabases({ factory: fake.factory })).toBe(false);
    }
    expect(await deleteLegacyVaultDatabases(null as never)).toBe(false);
    vi.stubGlobal("indexedDB", fakeIndexedDb().factory);
    try {
      expect(await deleteLegacyVaultDatabases()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("clears a version-changed handle and reopens on the next call", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    await store.put(vaultId(key), "sealed");
    expect(fake.connections).toHaveLength(1);
    fake.connections[0]!.onversionchange!();
    expect(await store.get(vaultId(key))).toBe("sealed");
    expect(fake.connections).toHaveLength(2);
  });
  it("uses Web Locks when present and releases the callback on throw", async () => {
    const request = vi.fn(async (_name, fn) => fn());
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      const fake = fakeIndexedDb();
      const store = new IndexedDbVaultStore(OWNER, fake.factory);
      await expect(
        store.withLock(vaultId(key), async () => {
          throw new Error("callback");
        }),
      ).rejects.toThrow("callback");
      expect(await store.withLock(vaultId(key), async () => 1)).toBe(1);
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0]![0]).toBe(request.mock.calls[1]![0]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("fallback mutex serializes separate store instances sharing a database", async () => {
    vi.stubGlobal("navigator", {});
    try {
      const fake = fakeIndexedDb();
      const one = new IndexedDbVaultStore(OWNER, fake.factory);
      const two = new IndexedDbVaultStore(OWNER, fake.factory);
      const ready = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const events: number[] = [];
      const first = one
        .withLock(vaultId(key), async () => {
          events.push(1);
          ready.resolve();
          await release.promise;
          throw new Error("callback");
        })
        .catch(() => {});
      await ready.promise;
      const second = two.withLock(vaultId(key), async () => {
        events.push(2);
      });
      await Promise.resolve();
      expect(events).toEqual([1]);
      release.resolve();
      await Promise.all([first, second]);
      expect(events).toEqual([1, 2]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("persists a non-extractable CryptoKey in the same DB and restores after reopening", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    const cryptoKey = await store.getOrCreateKey();
    expect(cryptoKey.extractable).toBe(false);
    const vault = new ConnectorTokenVault(cryptoKey, store);
    expect(await vault.get(key)).toBeUndefined();
    await vault.put(key, { refreshToken: "synthetic-sensitive-refresh", obtainedAt: 1 });
    const raw = fake.databases.get(OWNER_DB)!;
    expect(raw.get("keys")?.get("aes256gcm")).toBeInstanceOf(CryptoKey);
    expect(raw.get("records")?.get(vaultId(key))).not.toContain("synthetic-sensitive-refresh");
    await store.close();
    const reopened = new IndexedDbVaultStore(OWNER, fake.factory);
    const restored = new ConnectorTokenVault(await reopened.getOrCreateKey(), reopened);
    expect((await restored.get(key))?.refreshToken).toBe("synthetic-sensitive-refresh");
    expect(await restored.list()).toEqual([key]);
    await restored.delete(key);
    await restored.delete(key);
    expect(await restored.list()).toEqual([]);
  });
  it("stores only a PBKDF2-wrapped key with a passphrase and refuses a wrong one", async () => {
    const fake = fakeIndexedDb();
    const passphrase = "synthetic correct horse";
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    const cryptoKey = await store.getOrCreateKey({ passphrase });
    expect(cryptoKey.extractable).toBe(false);
    await new ConnectorTokenVault(cryptoKey, store).put(key, {
      refreshToken: "synthetic-sensitive-refresh",
      obtainedAt: 1,
    });
    const keys = fake.databases.get(OWNER_DB)?.get("keys");
    expect([...(keys?.keys() ?? [])]).toEqual(["aes256gcm-pbkdf2"]);
    const entry = keys?.get("aes256gcm-pbkdf2") as Record<string, unknown>;
    expect(Object.keys(entry).sort()).toEqual(["iv", "salt", "version", "wrapped"]);
    expect(entry.salt).toBeInstanceOf(Uint8Array);
    expect((entry.salt as Uint8Array).length).toBe(16);
    expect(Object.values(entry).some((value) => value instanceof CryptoKey)).toBe(false);
    expect(VAULT_KEY_PBKDF2_ITERATIONS).toBe(600_000);
    await store.close();
    const reopened = new IndexedDbVaultStore(OWNER, fake.factory);
    const restored = new ConnectorTokenVault(
      await reopened.getOrCreateKey({ passphrase }),
      reopened,
    );
    expect((await restored.get(key))?.refreshToken).toBe("synthetic-sensitive-refresh");
    for (const options of [{ passphrase: "synthetic wrong horse" }, {}]) {
      const error = await reopened.getOrCreateKey(options).catch((error) => error);
      expect(error).toMatchObject({
        name: "ConnectorVaultError",
        message: "Connector vault operation failed.",
      });
      expect(error.cause).toBeUndefined();
    }
    // A wrapped entry that was tampered with fails the same way.
    (entry.wrapped as Uint8Array)[0] ^= 1;
    keys?.set("aes256gcm-pbkdf2", entry);
    await expect(reopened.getOrCreateKey({ passphrase })).rejects.toThrow(
      "Connector vault operation failed.",
    );
  });
  it("never mixes passphrase and unprotected key modes and bounds the passphrase", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    for (const passphrase of ["short", "x".repeat(1025), "synthetic \uD800 lone"])
      await expect(store.getOrCreateKey({ passphrase })).rejects.toThrow(
        "Connector vault operation failed.",
      );
    await store.getOrCreateKey();
    await expect(store.getOrCreateKey({ passphrase: "synthetic passphrase" })).rejects.toThrow(
      "Connector vault operation failed.",
    );
    expect([...(fake.databases.get(OWNER_DB)?.get("keys")?.keys() ?? [])]).toEqual(["aes256gcm"]);
  });
  it("concurrent passphrase opens elect one wrapped key", async () => {
    const fake = fakeIndexedDb();
    const passphrase = "synthetic shared secret";
    const first = new IndexedDbVaultStore(OWNER, fake.factory);
    const second = new IndexedDbVaultStore(OWNER, fake.factory);
    const [one, two] = await Promise.all([
      first.getOrCreateKey({ passphrase }),
      second.getOrCreateKey({ passphrase }),
    ]);
    await new ConnectorTokenVault(one, first).put(key, { refreshToken: "same-key", obtainedAt: 1 });
    expect((await new ConnectorTokenVault(two, second).get(key))?.refreshToken).toBe("same-key");
  });
  it("concurrent opens elect one key transactionally", async () => {
    const fake = fakeIndexedDb();
    const first = new IndexedDbVaultStore(OWNER, fake.factory);
    const second = new IndexedDbVaultStore(OWNER, fake.factory);
    const [one, two] = await Promise.all([first.getOrCreateKey(), second.getOrCreateKey()]);
    await new ConnectorTokenVault(one, first).put(key, { refreshToken: "same-key", obtainedAt: 1 });
    expect((await new ConnectorTokenVault(two, second).get(key))?.refreshToken).toBe("same-key");
  });
  it("caps records and cursor traversal, but allows replacement/deletion at the cap", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    await store.getOrCreateKey();
    const records = fake.databases.get(OWNER_DB)!.get("records")!;
    for (let index = 0; index < MAX_VAULT_RECORDS; index++)
      records.set(vaultId({ ...key, account: String(index) }), "sealed");
    await expect(store.put(vaultId(key), "new")).rejects.toThrow(
      "Connector vault operation failed.",
    );
    expect(records.has(vaultId(key))).toBe(false);
    await store.put(vaultId({ ...key, account: "0" }), "replaced");
    expect(await store.list()).toHaveLength(MAX_VAULT_RECORDS);
    await store.delete(vaultId({ ...key, account: "0" }));
    await store.put(vaultId(key), "new");
    fake.databases
      .get(OWNER_DB)
      ?.get("records")
      ?.set(vaultId({ ...key, account: "overflow" }), "sealed");
    await expect(store.list()).rejects.toThrow("Connector vault operation failed.");
  });
  it("rejects corrupt/extractable keys, bad stored data and invalid cursor identities", async () => {
    for (const badKey of [
      { extractable: false },
      await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
        "encrypt",
        "decrypt",
      ]),
    ]) {
      const fake = fakeIndexedDb();
      const store = new IndexedDbVaultStore(OWNER, fake.factory);
      await store.getOrCreateKey();
      fake.databases.get(OWNER_DB)?.get("keys")?.set("aes256gcm", badKey);
      await expect(store.getOrCreateKey()).rejects.toThrow("Connector vault operation failed.");
    }
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    await store.getOrCreateKey();
    fake.databases.get(OWNER_DB)?.get("records")?.set(vaultId(key), { token: "sensitive" });
    await expect(store.get(vaultId(key))).rejects.toThrow("Connector vault operation failed.");
    fake.databases.get(OWNER_DB)?.get("records")?.set("noncanonical", "sealed");
    await expect(store.list()).rejects.toThrow("Connector vault operation failed.");
  });
  it("masks open/blocked/transaction failures and waits for commit before resolving", async () => {
    for (const failure of ["failOpen", "blocked", "failCommit"] as const) {
      const fake = fakeIndexedDb();
      const store = new IndexedDbVaultStore(OWNER, fake.factory);
      if (failure === "failCommit") await store.getOrCreateKey();
      fake[failure]();
      await expect(store.getOrCreateKey()).rejects.toMatchObject({
        message: "Connector vault operation failed.",
      });
    }
  });
});

describe("IndexedDB vault edges (Claude Fable 5.2)", () => {
  it("refuses a malformed wrapped-key entry", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    const passphrase = "synthetic correct horse";
    await store.getOrCreateKey({ passphrase });
    const keys = fake.databases.get(OWNER_DB)?.get("keys");
    const entry = keys?.get("aes256gcm-pbkdf2") as Record<string, unknown>;
    for (const bad of [null, "wrapped", { ...entry, version: 2 }, { ...entry, salt: [1, 2] }]) {
      keys?.set("aes256gcm-pbkdf2", bad);
      await expect(store.getOrCreateKey({ passphrase })).rejects.toThrow(
        "Connector vault operation failed.",
      );
    }
  });
  it("refuses an unwrapped key the platform hands back as extractable", async () => {
    const fake = fakeIndexedDb();
    const store = new IndexedDbVaultStore(OWNER, fake.factory);
    const passphrase = "synthetic correct horse";
    await store.getOrCreateKey({ passphrase });
    const extractable = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ]);
    const unwrap = vi.spyOn(crypto.subtle, "unwrapKey").mockResolvedValue(extractable);
    try {
      await expect(store.getOrCreateKey({ passphrase })).rejects.toThrow(
        "Connector vault operation failed.",
      );
    } finally {
      unwrap.mockRestore();
    }
  });
  it("closes a database that opens after its upgrade was rejected", async () => {
    const close = vi.fn();
    const abort = vi.fn();
    const factory = {
      open() {
        const request: Record<string, unknown> = {
          result: {
            close,
            createObjectStore() {
              throw new Error("quota");
            },
          },
          transaction: { abort },
        };
        queueMicrotask(() => {
          (request.onupgradeneeded as () => void)();
          (request.onsuccess as () => void)();
        });
        return request;
      },
    };
    const store = new IndexedDbVaultStore(OWNER, factory as unknown as IDBFactory);
    await expect(store.get(vaultId(key))).rejects.toThrow("Connector vault operation failed.");
    expect(abort).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
