// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { createDraftStorage } from "../../src/apps/slides/state/draft-storage";

const key = "solid-slides:drafts:test";
const record = (name: string) =>
  JSON.stringify({ drafts: [{ url: `https://pod.example/slides/${name}.ttl` }] });
const empty = JSON.stringify({ drafts: [], conflicts: [], trash: [] });
function memory() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => void values.set(name, value),
    removeItem: (name: string) => void values.delete(name),
  } as unknown as Storage;
  return { values, storage: () => storage };
}
function browserStorage() {
  const { values, storage } = memory();
  Object.defineProperties(storage(), {
    length: { get: () => values.size },
    key: { value: (at: number) => [...values.keys()][at] ?? null },
  });
  return { values, storage };
}
/** A Web Locks stand-in: a lock is held until its callback's promise settles. */
function lockManager() {
  const held = new Set<string>();
  return {
    held,
    request: vi.fn(
      async (
        name: string,
        options: { ifAvailable?: boolean },
        callback: (lock: unknown) => Promise<void>,
      ) => {
        if (held.has(name)) {
          if (options.ifAvailable) return callback(null);
          throw new Error("this stand-in does not queue");
        }
        held.add(name);
        try {
          await callback({ name });
        } finally {
          held.delete(name);
        }
      },
    ),
    query: vi.fn(async () => ({ held: [...held].map((name) => ({ name })) })),
  };
}

it("isolates writes in open tabs even when the other tab writes between reading and saving", async () => {
  const { values, storage } = browserStorage();
  const locks = lockManager();
  const first = createDraftStorage(key, { storage, locks, id: "first" });
  const second = createDraftStorage(key, { storage, locks, id: "second" });
  await first.load();
  await second.load();
  const write = storage().setItem;
  let raced = false;
  storage().setItem = (name, value) => {
    if (!raced) {
      raced = true;
      second.save(record("two"));
    }
    write(name, value);
  };
  first.save(record("one"));
  expect(values.size).toBe(2);
  first.dispose();
  second.dispose();
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
  const next = createDraftStorage(key, { storage, locks, id: "next" });
  expect((await next.load()).sort()).toEqual([record("one"), record("two")]);
  next.save(record("joined"));
  expect(values.size).toBe(1);
  expect(storage().getItem(key)).toContain("joined");
  next.dispose();
});
it("leaves a newer record and changed window entries alone when saving a recovered edit", async () => {
  const { values, storage } = browserStorage();
  const future = JSON.stringify({ version: 3, windows: { other: { value: "new format" } } });
  values.set(key, future);
  const first = createDraftStorage(key, { storage, locks: null, id: "first", now: () => 1 });
  expect(await first.load()).toEqual([]);
  first.save(record("early"));
  expect(values.get(key)).toBe(future);
  const next = createDraftStorage(key, { storage, locks: null, id: "next", staleAfter: 0 });
  expect(await next.load()).toEqual([record("early")]);
  first.save(record("later"));
  next.save(empty);
  expect(values.get(key)).toBe(future);
  expect([...values.values()].join()).toContain("later");
  expect([...values.values()].join()).not.toContain("early");
});
it("keeps a record upgraded during recovery, including in the first open window", async () => {
  const { values, storage } = browserStorage();
  const locks = lockManager();
  const future = JSON.stringify({ version: 3, data: "later" });
  values.set(key, record("closed"));
  const first = createDraftStorage(key, { storage, locks, id: "first" });
  expect(await first.load()).toEqual([record("closed")]);
  values.set(key, future);
  first.save(record("restored"));
  expect(values.get(key)).toBe(future);
  expect(values.get(`${key}:window:first`)).toContain("restored");
  first.save(empty);
  expect(values.get(key)).toBe(future);
  expect(values.size).toBe(1);
  first.dispose();
});
it("keeps a newer format in a window's own slot alongside ongoing edits", async () => {
  const { values, storage } = browserStorage();
  const slot = `${key}:window:first`;
  const future = JSON.stringify({ version: 3, data: "A change from the newer editor" });
  const first = createDraftStorage(key, { storage, locks: null, id: "first" });
  await first.load();
  first.save(record("one"));
  expect(values.get(slot)).toContain("one");
  values.set(slot, future);
  first.save(record("two"));
  expect(values.get(slot)).toBe(future);
  first.dispose();
  const next = createDraftStorage(key, { storage, locks: null, id: "next", staleAfter: 0 });
  expect(await next.load()).toEqual([record("two")]);
  next.save(empty);
  expect([...values.values()]).toEqual([future]);
  next.dispose();
});
it("keeps separate storage slots when the browser supports locks but hides the lock list", async () => {
  const { values, storage } = browserStorage();
  const locks = lockManager();
  locks.query.mockRejectedValue(new Error("private"));
  const a = createDraftStorage(key, { storage, locks, id: "a" });
  const b = createDraftStorage(key, { storage, locks, id: "b" });
  await Promise.all([a.load(), b.load()]);
  a.save(record("first"));
  b.save(record("second"));
  expect(values.size).toBe(2);
  a.dispose();
  b.dispose();
});
it("keeps each window's drafts when two tabs write the same key", async () => {
  const { values, storage } = memory();
  const a = createDraftStorage(key, { storage, locks: null, id: "a" });
  const b = createDraftStorage(key, { storage, locks: null, id: "b" });
  a.save(record("one"));
  b.save(record("two"));
  b.save(empty);
  const saved = JSON.parse(values.get(key) as string);
  expect(Object.keys(saved.windows)).toEqual(["a"]);
  expect(saved.windows.a.value).toBe(record("one"));
  a.save(empty);
  expect(values.has(key)).toBe(false);
});
it("adopts drafts from closed windows only, using Web Locks to tell which are open", async () => {
  const { storage } = memory();
  const locks = lockManager();
  const open = createDraftStorage(key, { storage, locks, id: "open" });
  const closed = createDraftStorage(key, { storage, locks, id: "closed" });
  open.save(record("open"));
  closed.save(record("closed"));
  await vi.waitFor(() => expect(locks.held.size).toBe(2));
  closed.dispose();
  await vi.waitFor(() => expect(locks.held.size).toBe(1));
  const next = createDraftStorage(key, { storage, locks, id: "next" });
  expect(await next.load()).toEqual([record("closed")]);
  // The adopting window holds the closed window's lock while it is open.
  expect(locks.held.has(`${key}:window:closed`)).toBe(true);
  next.save(record("closed"));
  const saved = JSON.parse(storage().getItem(key) as string);
  expect(Object.keys(saved.windows).sort()).toEqual(["next", "open"]);
  // A second new window finds nothing left to adopt from the closed one.
  const later = createDraftStorage(key, { storage, locks, id: "later" });
  expect(await later.load()).toEqual([]);
  open.dispose();
  next.dispose();
  later.dispose();
});
it("treats a lock query without a held list as no open windows", async () => {
  const { storage } = memory();
  createDraftStorage(key, { storage, locks: null, id: "gone", now: Date.now }).save(record("gone"));
  const locks = {
    request: vi.fn(
      async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => {
        void callback({});
      },
    ),
    query: vi.fn(async () => ({})),
  };
  expect(await createDraftStorage(key, { storage, locks, id: "new" }).load()).toEqual([
    record("gone"),
  ]);
  locks.query.mockResolvedValueOnce({ held: [{}] } as never);
  expect(await createDraftStorage(key, { storage, locks, id: "unnamed" }).load()).toEqual([
    record("gone"),
  ]);
});
it("falls back to entry age without Web Locks, and when a lock query fails", async () => {
  const { storage } = memory();
  let time = 1_000_000;
  const now = () => time;
  createDraftStorage(key, { storage, locks: null, id: "old", now }).save(record("old"));
  const fresh = createDraftStorage(key, {
    storage,
    locks: null,
    id: "fresh",
    now,
    staleAfter: 100,
  });
  expect(await fresh.load()).toEqual([]);
  time += 101;
  expect(await fresh.load()).toEqual([record("old")]);
  const failing = {
    request: vi.fn(async () => {
      throw new Error("blocked");
    }),
    query: vi.fn(async () => {
      throw new Error("blocked");
    }),
  };
  const broken = createDraftStorage(key, { storage, locks: failing, id: "x", now, staleAfter: 1 });
  expect(await broken.load()).toEqual([record("old")]);
  broken.dispose();
});
it("offers a legacy or unreadable record once, then replaces it", async () => {
  const { values, storage } = memory();
  values.set(key, "corrupt");
  const window = createDraftStorage(key, { storage, locks: null, id: "w" });
  expect(await window.load()).toEqual(["corrupt"]);
  window.save(empty);
  expect(values.has(key)).toBe(false);
  values.set(
    key,
    JSON.stringify({
      version: 2,
      windows: { bad: { value: 1 }, ok: { at: 0, value: record("ok") }, w: { at: 0, value: "x" } },
    }),
  );
  expect(await window.load()).toEqual([record("ok")]);
  expect(await createDraftStorage(key, { storage, locks: null, id: "z" }).load()).toEqual([
    record("ok"),
    "x",
  ]);
});
it("treats records with any entry, legacy arrays and unparsable values as worth keeping", () => {
  const { values, storage } = memory();
  const window = createDraftStorage(key, { storage, locks: null, id: "w" });
  for (const value of [
    JSON.stringify([{}]),
    JSON.stringify({ trash: [{}] }),
    JSON.stringify({ conflict: {} }),
    "not json",
  ]) {
    window.save(value);
    expect(values.has(key)).toBe(true);
  }
  window.save(JSON.stringify([]));
  expect(values.has(key)).toBe(false);
});
it("uses browser storage and Web Locks by default", async () => {
  const { values, storage } = memory();
  vi.stubGlobal("localStorage", storage());
  try {
    const window = createDraftStorage(key);
    window.save(record("default"));
    expect(values.get(key)).toContain("default");
    // The shared lock stub has no query(), so liveness falls back to entry age, but the
    // open window still holds its lock, so no other window can claim its drafts.
    expect(await createDraftStorage(key, { staleAfter: 0 }).load()).toEqual([]);
    window.dispose();
    await vi.waitFor(async () => {
      const adopter = createDraftStorage(key, { staleAfter: 0 });
      try {
        expect(await adopter.load()).toEqual([record("default")]);
      } finally {
        adopter.dispose();
      }
    });
    for (const navigator of [undefined, {}]) {
      vi.stubGlobal("navigator", navigator);
      const plain = createDraftStorage(key, { staleAfter: 0 });
      expect(await plain.load()).toEqual([record("default")]);
      plain.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
it("claims each adopted entry with a Web Lock so two windows opening at once never both adopt it", async () => {
  const { storage } = memory();
  const locks = lockManager();
  const crashedLock = `${key}:window:crashed`;
  // A crashed window: its entry stays, its lock is gone.
  createDraftStorage(key, { storage, locks: null, id: "crashed" }).save(record("crashed"));
  // Both new windows query before either claims, so both see no live owner.
  locks.query.mockResolvedValue({ held: [] });
  const a = createDraftStorage(key, { storage, locks, id: "a" });
  const b = createDraftStorage(key, { storage, locks, id: "b" });
  const [first, second] = await Promise.all([a.load(), b.load()]);
  expect([...first, ...second]).toEqual([record("crashed")]);
  const [winner, loser] = first.length ? [a, b] : [b, a];
  const winnerLock = `${key}:window:${first.length ? "a" : "b"}`;
  // A later window read the record before the adopter saved and closed: its claim succeeds,
  // but the entry is gone by then, so it adopts nothing.
  const late = createDraftStorage(key, { storage, locks, id: "late" });
  locks.query.mockImplementationOnce(async () => {
    winner.save(record("adopted"));
    winner.dispose();
    await vi.waitFor(() => expect(locks.held.has(crashedLock)).toBe(false));
    return { held: [{ name: winnerLock }] };
  });
  expect(await late.load()).toEqual([]);
  late.dispose();
  loser.dispose();
});
it("keeps the age rule when a claim cannot be requested", async () => {
  const { storage } = memory();
  createDraftStorage(key, { storage, locks: null, id: "old", now: () => 0 }).save(record("old"));
  const throwing = {
    request: vi.fn(
      (_name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => unknown) => {
        if (options.ifAvailable) throw new Error("blocked");
        return Promise.resolve(callback({}));
      },
    ),
    query: vi.fn(async () => ({ held: [] })),
  };
  const window = createDraftStorage(key, { storage, locks: throwing as never, id: "w" });
  expect(await window.load()).toEqual([record("old")]);
  window.dispose();
});
