// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  accountFiredPrefix,
  clearFiredRemindersFor,
  createAccountFiredStore,
  createIndexedDbFiredStore,
  createMemoryFiredStore,
  purgeUnscopedFiredReminders,
} from "../../src/apps/tasks/lib/reminders/fired-store";

const { IDBFactory } = createRequire(
  new URL("../../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };

const STORE = "firedReminders";
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function seed(factory: IDBFactory, entries: [IDBValidKey, string][]) {
  const open = factory.open("tasks", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore(STORE);
    open.result.createObjectStore("other");
  };
  const db = await request(open);
  const tx = db.transaction([STORE, "other"], "readwrite");
  for (const [key, value] of entries) tx.objectStore(STORE).put(value, key);
  tx.objectStore("other").put("kept", "plain-key");
  await new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve();
  });
  db.close();
}
async function keys(factory: IDBFactory, store = STORE) {
  const db = await request(factory.open("tasks"));
  try {
    return await request(db.transaction(store).objectStore(store).getAllKeys());
  } finally {
    db.close();
  }
}

describe("purging unscoped fired reminders", () => {
  it("drops clear-text and non-string keys, keeps digests, and releases its connection", async () => {
    const factory = new IDBFactory();
    const digest = "ab".repeat(32);
    const at = new Date().toISOString();
    await seed(factory, [
      [digest, at],
      ["https://pod.test/task#it/reminder--PT1H@2026-10-30T12:00:00.000Z", at],
      ["AB".repeat(32), at], // upper-case hex is not a digest this store writes
      [7, at],
    ]);
    await purgeUnscopedFiredReminders(factory);
    expect(await keys(factory)).toEqual([digest]);
    expect(await keys(factory, "other")).toEqual(["plain-key"]);
    // An upgrade proceeds, so the purge left no connection open to block it.
    const upgrade = factory.open("tasks", 2);
    const blocked = vi.fn();
    upgrade.onblocked = blocked;
    (await request(upgrade)).close();
    expect(blocked).not.toHaveBeenCalled();
  });

  it("leaves a tasks database without a fired-reminder store untouched and closed", async () => {
    const factory = new IDBFactory();
    const open = factory.open("tasks", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("other");
    (await request(open)).close();
    await purgeUnscopedFiredReminders(factory);
    const db = await request(factory.open("tasks"));
    expect([...db.objectStoreNames]).toEqual(["other"]);
    db.close();
    const upgrade = factory.open("tasks", 2);
    const blocked = vi.fn();
    upgrade.onblocked = blocked;
    (await request(upgrade)).close();
    expect(blocked).not.toHaveBeenCalled();
  });
  it("keeps account-scoped claims, so a purge never re-fires a claimed reminder", async () => {
    const factory = new IDBFactory();
    const account = "https://pod.test/alice/profile/card#me";
    const first = createAccountFiredStore(createIndexedDbFiredStore(factory), () => account);
    expect(await first.claim("reminder-key")).toBe(true);
    await purgeUnscopedFiredReminders(factory);
    const reloaded = createAccountFiredStore(createIndexedDbFiredStore(factory), () => account);
    expect(await reloaded.claim("reminder-key")).toBe(false);
    const other = createAccountFiredStore(
      createIndexedDbFiredStore(factory),
      () => "https://pod.test/bob/profile/card#me",
    );
    expect(await other.claim("reminder-key")).toBe(true);
  });

  it("keeps the new URL suppressed when a delivered task is moved and then renamed", async () => {
    const factory = new IDBFactory();
    const store = () => createAccountFiredStore(createIndexedDbFiredStore(factory), () => "alice");
    const send = vi.fn(async () => true);
    expect(await store().deliver?.(["old-url", "original-identity"], send)).toBe(true);
    expect(await store().deliver?.(["new-url", "original-identity"], send)).toBe(false);
    expect(await store().deliver?.(["new-url", "renamed-identity"], send)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });

  it("lets another IndexedDB connection recover a failed delivery and records success across reloads", async () => {
    const factory = new IDBFactory();
    const acquire = async <T>(_name: string, run: () => Promise<T>) => run();
    const store = () =>
      createAccountFiredStore(createIndexedDbFiredStore(factory), () => "alice", {
        request: acquire,
      });
    const send = vi.fn(async () => true).mockRejectedValueOnce(new Error("interrupted"));
    await expect(store().deliver?.(["url", "identity"], send)).rejects.toThrow("interrupted");
    expect(await store().deliver?.(["url", "identity"], send)).toBe(true);
    expect(await store().deliver?.(["url", "identity"], send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("preserves eager claims for an injected store without a receipt lookup", async () => {
    const memory = createMemoryFiredStore();
    const store = createAccountFiredStore({ claim: memory.claim }, () => "alice");
    expect(store.deliver).toBeUndefined();
    expect(await store.claim("one")).toBe(true);
    expect(await store.claim("one")).toBe(false);
  });

  it("gives overlapping IndexedDB connections one delivery without Web Locks", async () => {
    const factory = new IDBFactory();
    const store = () => createAccountFiredStore(createIndexedDbFiredStore(factory), () => "alice");
    const send = vi.fn(async () => true);
    const results = await Promise.all(
      [store(), store()].map((fired) => fired.deliver?.(["url", "identity"], send)),
    );
    expect(results.sort()).toEqual([false, true]);
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not start delivery if the adjacent minute already belongs to another tab", async () => {
    const memory = createMemoryFiredStore();
    vi.spyOn(memory, "claim").mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const store = createAccountFiredStore(memory, () => "alice");
    const send = vi.fn(async () => true);
    expect(await store.deliver?.(["url"], send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["contended", "unavailable"])("stops renewing a %s reservation", async (failure) => {
    vi.useFakeTimers({ now: 0 });
    try {
      const memory = createMemoryFiredStore();
      const claim = vi.spyOn(memory, "claim");
      const store = createAccountFiredStore(memory, () => "alice");
      let finish!: (sent: boolean) => void;
      const pending = store.deliver?.(
        ["url"],
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
        () => true,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(claim).toHaveBeenCalledTimes(2);
      if (failure === "contended") claim.mockResolvedValueOnce(false);
      else claim.mockRejectedValueOnce(new Error("storage unavailable"));
      await vi.advanceTimersByTimeAsync(180_000);
      expect(claim).toHaveBeenCalledTimes(3);
      finish(false);
      expect(await pending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a slow live delivery reserved when another tab scans again without Web Locks", async () => {
    vi.useFakeTimers();
    try {
      const memory = createMemoryFiredStore();
      const store = () => createAccountFiredStore(memory, () => "alice");
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let ready!: () => void;
      const sending = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const first = store().deliver?.(["url"], async () => {
        ready();
        await pending;
        return true;
      });
      await sending;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      const again = vi.fn(async () => true);
      expect(await store().deliver?.(["url"], again)).toBe(false);
      expect(again).not.toHaveBeenCalled();
      finish();
      expect(await first).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rechecks delivery after acquiring a new reservation if a competing tab completed during the lookup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const memory = createMemoryFiredStore();
      const other = createAccountFiredStore(memory, () => "alice");
      let pause = true;
      const stale = createAccountFiredStore(
        {
          claim: memory.claim,
          async has(key) {
            const present = await memory.has?.(key);
            if (pause && key.includes(":")) {
              pause = false;
              expect(await other.deliver?.(["url"], async () => true)).toBe(true);
              vi.setSystemTime(Date.now() + 5 * 60_000);
            }
            return !!present;
          },
        },
        () => "alice",
      );
      const send = vi.fn(async () => true);
      expect(await stale.deliver?.(["url"], send)).toBe(false);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears one account's claims at sign-out and honours pre-prefix digests (sst-1wq3)", async () => {
    const factory = new IDBFactory();
    const alice = "https://pod.test/alice/profile/card#me";
    const bob = "https://pod.test/bob/profile/card#me";
    const { createHash } = await import("node:crypto");
    const bare = createHash("sha256").update(`${alice}\nold-key`).digest("hex");
    await seed(factory, [[bare, new Date().toISOString()]]);
    const store = (account: string) =>
      createAccountFiredStore(createIndexedDbFiredStore(factory), () => account);
    // A claim recorded before the account prefix still suppresses its reminder.
    expect(await store(alice).claim("old-key")).toBe(false);
    const send = vi.fn(async () => true);
    expect(await store(alice).deliver?.(["old-key"], send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(await store(alice).claim("reminder-key")).toBe(true);
    expect(await store(bob).claim("reminder-key")).toBe(true);
    expect(
      (await keys(factory)).filter((key) => String(key).startsWith(accountFiredPrefix(alice))),
    ).toHaveLength(1);
    await purgeUnscopedFiredReminders(factory);
    expect(await keys(factory)).toHaveLength(3);
    await clearFiredRemindersFor(alice, { indexedDB: factory });
    expect(await keys(factory)).toHaveLength(2);
    expect(await store(alice).claim("reminder-key")).toBe(true);
    expect(await store(bob).claim("reminder-key")).toBe(false);
  });

  it("sign-out neither opens nor creates the database when it does not exist (sst-1wq3)", async () => {
    // fake-indexeddb schedules its requests with setImmediate, which fake timers stop; an
    // open request would never settle here, as in the shell's sign-out tests.
    vi.useFakeTimers();
    try {
      const factory = new IDBFactory();
      const open = vi.spyOn(factory, "open");
      await clearFiredRemindersFor("https://pod.test/alice/profile/card#me", {
        indexedDB: factory,
      });
      expect(open).not.toHaveBeenCalled();
      expect(await factory.databases()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    "null",
    "7",
    '"text"',
  ])("sign-out leaves a non-object localStorage record (%s) as it is", async (raw) => {
    const storage = { getItem: vi.fn(() => raw), setItem: vi.fn(), removeItem: vi.fn() };
    await clearFiredRemindersFor("https://pod.test/alice/profile/card#me", { storage });
    expect(storage.getItem).toHaveBeenCalledOnce();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("sign-out clears an account's claims where IndexedDB cannot list databases", async () => {
    const factory = new IDBFactory();
    const alice = "https://pod.test/alice/profile/card#me";
    const bob = "https://pod.test/bob/profile/card#me";
    const store = (account: string) =>
      createAccountFiredStore(createIndexedDbFiredStore(factory), () => account);
    expect(await store(alice).claim("reminder-key")).toBe(true);
    expect(await store(bob).claim("reminder-key")).toBe(true);
    // Older browsers have no IDBFactory.databases(): the database is opened unconditionally.
    const legacy = Object.create(factory, { databases: { value: undefined } }) as IDBFactory;
    await clearFiredRemindersFor(alice, { indexedDB: legacy });
    expect(await keys(factory)).toEqual([expect.stringMatching(`^${accountFiredPrefix(bob)}`)]);
    expect(await store(alice).claim("reminder-key")).toBe(true);
  });

  it("answers has() for a key this tab claimed without opening the database", async () => {
    const factory = new IDBFactory();
    const fired = createIndexedDbFiredStore(factory);
    expect(await fired.claim("reminder-key")).toBe(true);
    const open = vi.spyOn(factory, "open");
    expect(await fired.has?.("reminder-key")).toBe(true);
    expect(open).not.toHaveBeenCalled();
    // Another tab's claim is only in the database.
    expect(await createIndexedDbFiredStore(factory).has?.("reminder-key")).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  });

  it("rejects has() when its read fails and still closes the database", async () => {
    const failure = new Error("read failed");
    const close = vi.fn();
    const db = {
      objectStoreNames: { contains: (name: string) => name === STORE },
      close,
      transaction: () => ({
        objectStore: () => ({
          get: () => {
            const read = { error: failure } as unknown as IDBRequest;
            queueMicrotask(() => read.onerror?.({} as Event));
            return read;
          },
        }),
      }),
    } as unknown as IDBDatabase;
    const factory = {
      open: () => {
        const open = { result: db } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => open.onsuccess?.({} as Event));
        return open;
      },
    } as unknown as IDBFactory;
    await expect(createIndexedDbFiredStore(factory).has?.("reminder-key")).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    "error",
    "abort",
  ] as const)("rejects on a transaction %s and still closes the database", async (mode) => {
    const failure = new Error(`transaction ${mode}`);
    const close = vi.fn();
    const tx = {} as IDBTransaction;
    const db = {
      objectStoreNames: { contains: (name: string) => name === STORE },
      close,
      transaction: () => {
        Object.assign(tx, {
          error: failure,
          objectStore: () => ({
            openCursor: () => {
              const scan = {} as IDBRequest;
              queueMicrotask(() =>
                mode === "error" ? tx.onerror?.({} as Event) : tx.onabort?.({} as Event),
              );
              return scan;
            },
          }),
        });
        return tx;
      },
    } as unknown as IDBDatabase;
    const factory = {
      open: () => {
        const open = { result: db } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => open.onsuccess?.({} as Event));
        return open;
      },
    } as unknown as IDBFactory;
    await expect(purgeUnscopedFiredReminders(factory)).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  });
});
