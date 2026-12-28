// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import {
  CALENDAR_CACHE_PREFIX,
  CalendarReadCache,
  calendarCacheKey,
  calendarCacheStorage,
  deviceOffline,
  sharedCacheKey,
  unreachable,
} from "../src/apps/calendar/state/offline-cache";
import { clearCopiedKeys, purgeDeviceKeys } from "../src/lib/session/device-storage";

const ROOT = "https://pod.example/";
const WEBID = `${ROOT}profile/card#me`;
const KEY = calendarCacheKey(WEBID, ROOT);
const WORK = `${ROOT}calendar/work.ttl`;
const EVENT = `${ROOT}calendar/work/stand-up.ttl`;

class MemoryStorage {
  readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

/** A pod whose documents answer with Turtle and an ETag, until `down` makes fetch throw. */
function pod() {
  const state = {
    down: undefined as Error | undefined,
    status: 200,
    offline: true,
    gates: new Map<string, Promise<void>>(),
  };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    await state.gates.get(url);
    if (state.down) throw state.down;
    return new Response(`<#it> <#v> "${url}" .`, {
      status: state.status,
      headers: { "content-type": "text/turtle", etag: `"${url.length}"` },
    });
  });
  return { state, fetch };
}
function reader(storage: MemoryStorage | null, publicFetch?: typeof globalThis.fetch) {
  const { state, fetch } = pod();
  const cache = new CalendarReadCache(
    { webId: WEBID, storageUrl: ROOT, fetch, ...(publicFetch ? { publicFetch } : {}) },
    storage,
    { enabled: true, offline: () => state.offline },
  );
  const read = (url: string) => cache.track(async (account) => (await account.fetch(url)).text());
  return { state, fetch, cache, read };
}
const saved = (storage: MemoryStorage) =>
  (JSON.parse(storage.getItem(KEY) ?? "[]") as [string][]).map(([url]) => url);

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keys the copy per WebID and storage", () => {
  expect(KEY).toBe(`${CALENDAR_CACHE_PREFIX}${WEBID}\u0000${ROOT}`);
});

it("serves a saved document only for a network failure while the device is offline", async () => {
  const storage = new MemoryStorage();
  const { state, cache, read } = reader(storage);
  expect(await read(EVENT)).toContain(EVENT);
  expect(saved(storage)).toEqual([EVENT]);
  expect(cache.usedCopy).toBe(false);
  // Offline and unreachable: the saved copy stands in, and the reader says so.
  state.down = new TypeError("Failed to fetch");
  expect(await read(EVENT)).toContain(EVENT);
  expect(cache.usedCopy).toBe(true);
  cache.acknowledge();
  expect(cache.usedCopy).toBe(false);
  // A document never read is not invented.
  await expect(read(WORK)).rejects.toBe(state.down);
  // Online, a TypeError is not a connection problem the copy may hide.
  state.offline = false;
  await expect(read(EVENT)).rejects.toBe(state.down);
  // Nor is any other error while offline.
  state.offline = true;
  state.down = new Error("session expired");
  await expect(read(EVENT)).rejects.toBe(state.down);
  expect(cache.usedCopy).toBe(false);
});

it("keeps other people's calendars apart from the person's own, and removes both together", async () => {
  const storage = new MemoryStorage();
  const theirs = "https://alice.example/calendar/team.ttl";
  const { fetch } = pod();
  const options = { enabled: true, offline: () => false };
  const account = { webId: WEBID, storageUrl: ROOT, fetch };
  const shared = new CalendarReadCache(account, storage, options, sharedCacheKey(WEBID, ROOT));
  await shared.track(async (reading) => (await reading.fetch(theirs)).text());
  await reader(storage).read(EVENT);
  expect(storage.items.size).toBe(2);
  expect(saved(storage)).toEqual([EVENT]);
  const alice = { id: "a", webId: WEBID, storageUrl: ROOT, kind: "solid" } as const;
  purgeDeviceKeys(alice, [], [storage]);
  expect(storage.items.size).toBe(0);
});
it("tells an unreachable pod from one that answered", () => {
  vi.stubGlobal("navigator", { onLine: true });
  expect(unreachable(new TypeError("Failed to fetch"))).toBe(true);
  expect(unreachable(new Error("wrapped", { cause: new TypeError("Failed to fetch") }))).toBe(true);
  expect(unreachable(new DOMException("Too slow", "TimeoutError"))).toBe(true);
  expect(unreachable(new Error("refused"))).toBe(false);
  vi.stubGlobal("navigator", { onLine: false });
  expect(unreachable(new Error("refused"))).toBe(true);
  vi.unstubAllGlobals();
});

it("passes refusals through and drops a document that is refused or gone", async () => {
  const storage = new MemoryStorage();
  const { state, cache, read } = reader(storage);
  await read(EVENT);
  state.status = 401;
  const refused = await cache.track((account) => account.fetch(EVENT));
  expect(refused.status).toBe(401);
  // Someone who is refused the document may not read it offline either.
  expect(saved(storage)).toEqual([]);
  state.status = 200;
  await read(EVENT);
  expect(saved(storage)).toEqual([EVENT]);
  state.status = 404;
  await cache.track((account) => account.fetch(EVENT));
  expect(saved(storage)).toEqual([]);
});

it("saves loads in the order they started, whichever finishes first", async () => {
  const storage = new MemoryStorage();
  const { state, read } = reader(storage);
  let open = () => {};
  state.gates.set(
    WORK,
    new Promise<void>((resolve) => {
      open = resolve;
    }),
  );
  const first = read(WORK);
  await read(EVENT);
  // The later load waits for the earlier one, so its documents are not superseded.
  expect(saved(storage)).toEqual([]);
  open();
  await first;
  expect(saved(storage).sort()).toEqual([EVENT, WORK].sort());
});

it("still saves later loads when an earlier one fails", async () => {
  const storage = new MemoryStorage();
  const { cache, read } = reader(storage);
  let fail = (_error: Error) => {};
  const first = cache.track(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  await read(EVENT);
  expect(saved(storage)).toEqual([]);
  fail(new Error("broken"));
  await expect(first).rejects.toThrow("broken");
  expect(saved(storage)).toEqual([EVENT]);
});

it("removes the copy when Settings > Offline is turned off", async () => {
  const storage = new MemoryStorage();
  const { state, cache, read } = reader(storage);
  await read(EVENT);
  cache.setEnabled(false);
  expect(storage.getItem(KEY)).toBeNull();
  state.down = new TypeError("Failed to fetch");
  await expect(read(EVENT)).rejects.toBe(state.down);
  cache.setEnabled(true);
  expect(storage.getItem(KEY)).toBeNull();
});

it("puts the copy in front of the public profile transport too", async () => {
  const storage = new MemoryStorage();
  const pub = vi.fn(async () => new Response("<#a> <#b> <#c> .", { status: 200 }));
  const given = reader(storage, pub);
  await given.cache.track((account) => (account.publicFetch as typeof fetch)(WEBID));
  expect(pub).toHaveBeenCalledOnce();
  expect(saved(storage)).toEqual([`${ROOT}profile/card`]);
  // Without one, the browser's fetch is used at call time.
  const browser = vi.fn(async () => new Response("", { status: 200 }));
  vi.stubGlobal("fetch", browser);
  const fallback = reader(null);
  await fallback.cache.track((account) => (account.publicFetch as typeof fetch)(WEBID));
  expect(browser).toHaveBeenCalledOnce();
});

it("removes every saved copy of one account and nobody else's", () => {
  const storage = new MemoryStorage();
  storage.setItem(KEY, "[]");
  storage.setItem(calendarCacheKey(WEBID, "https://other.example/"), "[]");
  storage.setItem(calendarCacheKey("https://else.example/#me", ROOT), "[]");
  storage.setItem("suite.tasks.cache.v1.x", "[]");
  clearCopiedKeys([WEBID], storage);
  expect([...storage.items.keys()].sort()).toEqual(
    [calendarCacheKey("https://else.example/#me", ROOT), "suite.tasks.cache.v1.x"].sort(),
  );
  // The browser's storage by default; a blocked store is no error.
  const browser = new MemoryStorage();
  vi.stubGlobal("localStorage", browser);
  browser.setItem(KEY, "[]");
  clearCopiedKeys([WEBID]);
  expect(browser.getItem(KEY)).toBeNull();
  const blocked = {
    get length(): number {
      throw new DOMException("blocked", "SecurityError");
    },
    key: () => null,
    removeItem: () => {},
  };
  expect(() => clearCopiedKeys([WEBID], blocked as unknown as Storage)).not.toThrow();
});

it("keeps no copy for the demo pod, or where storage is blocked", () => {
  const browser = new MemoryStorage();
  vi.stubGlobal("localStorage", browser);
  expect(calendarCacheStorage("demo")).toBeNull();
  expect(calendarCacheStorage("solid")).toBe(browser);
  expect(calendarCacheStorage(undefined)).toBe(browser);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("blocked", "SecurityError");
    },
  });
  expect(calendarCacheStorage("solid")).toBeNull();
});

it("knows the device is offline from the shell or the browser", () => {
  vi.stubGlobal("navigator", { onLine: true });
  expect(deviceOffline("online")).toBe(false);
  expect(deviceOffline("offline")).toBe(true);
  expect(deviceOffline("unreachable")).toBe(true);
  vi.stubGlobal("navigator", { onLine: false });
  expect(deviceOffline("online")).toBe(true);
  vi.stubGlobal("navigator", undefined);
  expect(deviceOffline("online")).toBe(false);
});

it("drops the least recently read events over the cap, never the calendar list or current window", async () => {
  const storage = new MemoryStorage();
  // Four of these fit in the copy beside the calendar list; five do not.
  const body = "x".repeat(500_000);
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    String(input) === WORK ? new Response("list") : new Response(body),
  );
  const cache = new CalendarReadCache({ webId: WEBID, storageUrl: ROOT, fetch }, storage, {
    enabled: true,
    offline: () => true,
  });
  const event = (month: number) => `${ROOT}calendar/work/${month}.ttl`;
  await cache.track((account) => account.fetch(WORK), "calendars");
  for (const month of [1, 2, 3, 4, 5])
    await cache.track((account) => account.fetch(event(month)), "window");
  expect(saved(storage)).toEqual([WORK, event(2), event(3), event(4), event(5)]);
});

it.each([
  "integrations/google-calendar/calendar/",
  "events/",
])("keeps the person's calendars when the documents in %s are larger than the whole copy", async (folder) => {
  const storage = new MemoryStorage();
  const large = "x".repeat(160_000);
  const fetch = vi.fn(
    async (input: RequestInfo | URL) =>
      new Response(String(input) === WORK ? `<#it> <#v> "work" .` : `# ${large}`, {
        headers: { "content-type": "text/turtle", etag: '"1"' },
      }),
  );
  const cache = new CalendarReadCache({ webId: WEBID, storageUrl: ROOT, fetch }, storage, {
    enabled: true,
    offline: () => false,
  });
  await cache.track(async (account) => (await account.fetch(WORK)).text(), "calendars");
  await cache.track(async (account) => {
    for (let index = 0; index < 14; index++)
      await (await account.fetch(`${ROOT}${folder}${index}.ttl`)).text();
  }, "hosted");
  expect(saved(storage)).toContain(WORK);
});
