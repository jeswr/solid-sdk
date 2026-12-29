// AUTHORED-BY Claude Opus 5.5
// The archive journal is shared by every tab of one account (sst-3bcb): entries carry an owner
// and a timestamp, are guarded by a Web Lock while they run, and expire.
import { describe, expect, it, vi } from "vitest";
import {
  archiveJournal,
  archiveJournalKey,
  JOURNAL_MAX_AGE,
  localStorageOrUndefined,
} from "../../src/apps/tasks/state/archive-journal";

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
/** A minimal cross-tab LockManager: exclusive locks, queued requests, `ifAvailable`. */
function lockManager() {
  const held = new Set<string>();
  const queue = new Map<string, (() => void)[]>();
  const request = (
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: { name: string } | null) => unknown,
  ): Promise<unknown> => {
    if (held.has(name)) {
      if (options.ifAvailable) return Promise.resolve(callback(null));
      return new Promise((resolve) => {
        queue.set(name, [
          ...(queue.get(name) ?? []),
          () => resolve(request(name, options, callback)),
        ]);
      });
    }
    held.add(name);
    return Promise.resolve()
      .then(() => callback({ name }))
      .finally(() => {
        held.delete(name);
        const next = queue.get(name)?.shift();
        next?.();
      });
  };
  return { held, request: request as unknown as LockManager["request"] };
}
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const archive = { url: "https://pod/p.ttl", kind: "archive", children: "promote" } as const;

describe("archive journal (sst-3bcb)", () => {
  it("records an entry with its owner and time only while the lock is held", async () => {
    const storage = memory();
    const locks = lockManager();
    const tab = archiveJournal("k", storage, { owner: "a", locks, now: () => 5 });
    const run = deferred<string>();
    const tracked = tab.track(archive, () => run.promise);
    await flush();
    expect(locks.held.has("k\u0000https://pod/p.ttl")).toBe(true);
    expect(tab.entries()).toEqual([{ ...archive, owner: "a", at: 5 }]);
    run.resolve("done");
    expect(await tracked).toBe("done");
    await flush();
    expect(tab.entries()).toEqual([]);
    expect(storage.values.size).toBe(0);
    expect(locks.held.size).toBe(0);
  });
  it("never records a run that settled before its lock was granted, and passes failures on", async () => {
    const storage = memory();
    const locks = lockManager();
    const other = archiveJournal("k", storage, { owner: "b", locks });
    const holding = deferred();
    void other.track(archive, () => holding.promise);
    await flush();
    const tab = archiveJournal("k", storage, { owner: "a", locks });
    const failing = tab.track({ url: archive.url, kind: "unarchive" }, () =>
      Promise.reject(new Error("412")),
    );
    await expect(failing).rejects.toThrow("412");
    holding.resolve();
    await flush();
    await flush();
    expect(tab.entries()).toEqual([]);
  });
  it("removes only its own entries and resumes only entries whose owner has left", async () => {
    const storage = memory();
    const locks = lockManager();
    const a = archiveJournal("k", storage, { owner: "a", locks });
    const running = deferred();
    void a.track(archive, () => running.promise);
    await flush();
    // Another tab starting now must not resume the live archive.
    const b = archiveJournal("k", storage, { owner: "b", locks });
    const resumed = vi.fn(() => undefined);
    b.resume(resumed);
    await flush();
    expect(resumed).not.toHaveBeenCalled();
    // A settled run in tab B does not remove tab A's entry.
    await b.track({ url: archive.url, kind: "unarchive" }, async () => {});
    expect(b.entries()).toEqual([expect.objectContaining({ owner: "a" })]);
    running.resolve();
    await flush();
    expect(a.entries()).toEqual([]);
  });
  it("takes over a left entry, re-owns it while it runs and removes it after", async () => {
    const storage = memory();
    storage.setItem(
      "k",
      JSON.stringify([
        { ...archive, scope: ["https://pod/c.ttl"], owner: "gone", at: Date.now() },
        { url: "https://pod/q.ttl", kind: "unarchive", owner: "gone", at: Date.now() },
      ]),
    );
    const tab = archiveJournal("k", storage, { owner: "a", locks: lockManager() });
    const run = deferred();
    const seen: unknown[] = [];
    tab.resume((entry) => {
      seen.push(entry);
      return entry.kind === "archive" ? run.promise : undefined;
    });
    await flush();
    expect(seen).toEqual([
      expect.objectContaining({ kind: "archive", scope: ["https://pod/c.ttl"], owner: "gone" }),
      expect.objectContaining({ kind: "unarchive" }),
    ]);
    expect(tab.entries()).toEqual([expect.objectContaining({ url: archive.url, owner: "a" })]);
    run.resolve();
    await flush();
    expect(tab.entries()).toEqual([]);
  });
  it("removes a resumed entry whose run fails", async () => {
    const storage = memory();
    storage.setItem("k", JSON.stringify([{ ...archive, owner: "gone", at: Date.now() }]));
    const tab = archiveJournal("k", storage, { owner: "a", locks: lockManager() });
    const resumed = vi.fn(() => Promise.reject(new Error("offline")));
    tab.resume(resumed);
    await flush();
    await flush();
    expect(resumed).toHaveBeenCalledOnce();
    expect(tab.entries()).toEqual([]);
  });
  it("skips an entry its owner finished between the listing and the lock", async () => {
    const storage = memory();
    storage.setItem("k", JSON.stringify([{ ...archive, owner: "gone", at: Date.now() }]));
    const locks = lockManager();
    const tab = archiveJournal("k", storage, {
      owner: "a",
      locks: {
        request: ((name: string, options: object, callback: (lock: unknown) => unknown) => {
          storage.removeItem("k");
          return locks.request(name, options, callback as never);
        }) as unknown as LockManager["request"],
      },
    });
    const run = vi.fn(() => undefined);
    tab.resume(run);
    await flush();
    expect(run).not.toHaveBeenCalled();
  });
  it("expires only entries whose owner has left, and ignores malformed ones", async () => {
    const storage = memory();
    const locks = lockManager();
    let now = 1_000;
    const a = archiveJournal("k", storage, { owner: "a", locks, now: () => now });
    // An archive still waiting for confirmation in a live tab, now past the age limit.
    const running = deferred();
    void a.track(archive, () => running.promise);
    await flush();
    const left = { url: "https://pod/q.ttl", kind: "unarchive", owner: "gone", at: now } as const;
    storage.setItem("k", JSON.stringify([...a.entries(), left]));
    now += JOURNAL_MAX_AGE;
    const b = archiveJournal("k", storage, { owner: "b", locks, now: () => now });
    const resumed = vi.fn(() => undefined);
    b.resume(resumed);
    await flush();
    // The left entry is dropped without being replayed; the live owner's entry stays.
    expect(resumed).not.toHaveBeenCalled();
    expect(b.entries()).toEqual([expect.objectContaining({ url: archive.url, owner: "a" })]);
    running.resolve();
    await flush();
    expect(storage.values.has("k")).toBe(false);
    storage.setItem("k", "{not json");
    expect(b.entries()).toEqual([]);
  });
  it("without Web Locks records and resumes nothing; works without storage", async () => {
    const storage = memory();
    const plain = archiveJournal("k", storage, { owner: "a", locks: undefined });
    const run = deferred();
    const tracked = plain.track(archive, () => run.promise);
    expect(plain.entries()).toEqual([]);
    run.resolve();
    await tracked;
    // An entry another tab is running cannot be told from a left one: it is not run twice.
    storage.setItem("k", JSON.stringify([{ ...archive, owner: "b", at: Date.now() }]));
    const resumed = vi.fn(() => Promise.resolve());
    plain.resume(resumed);
    await flush();
    expect(resumed).not.toHaveBeenCalled();
    expect(plain.entries()).toEqual([expect.objectContaining({ owner: "b" })]);

    const broken = archiveJournal("k", storage, {
      locks: { request: (() => Promise.reject(new Error("denied"))) as never },
    });
    await expect(broken.track(archive, async () => 1)).resolves.toBe(1);
    broken.resume(vi.fn());
    const none = archiveJournal("k", undefined, { locks: lockManager() });
    await none.track(archive, async () => {});
    expect(none.entries()).toEqual([]);
    const throwing = archiveJournal(
      "k",
      {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {},
      },
      { locks: lockManager() },
    );
    const quota = deferred();
    void throwing.track(archive, () => quota.promise);
    await flush();
    quota.resolve();
  });
  it("defaults to this browser's storage, locks, clock and a fresh owner", async () => {
    expect(archiveJournalKey("w", "s")).toContain("archives");
    expect(localStorageOrUndefined()).toBe(globalThis.localStorage);
    const locks = lockManager();
    vi.stubGlobal("navigator", { locks });
    try {
      const tab = archiveJournal("k", memory());
      const run = deferred();
      void tab.track(archive, () => run.promise);
      await flush();
      expect(tab.entries()[0]?.owner).toMatch(/[0-9a-f-]{36}/);
      run.resolve();
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubGlobal("navigator", undefined);
    try {
      expect(archiveJournal("k", memory()).entries()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("blocked");
      },
    });
    try {
      expect(localStorageOrUndefined()).toBeUndefined();
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    }
  });
});
