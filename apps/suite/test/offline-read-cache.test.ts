// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CACHE_CHARS,
  MAX_DOCUMENT_BYTES,
  OfflineReadCache,
  removeSavedEntries,
} from "../src/lib/offline/read-cache";

const DOC = "https://pod.example/app/doc.ttl";
const OTHER = "https://pod.example/app/other.ttl";
const KEY = "suite.test.cache.v1.key";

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

function pod(files: Record<string, string | number>) {
  const state = { down: false };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (state.down) throw new TypeError("Failed to fetch");
    const url = String(input instanceof Request ? input.url : input).replace(/#.*/, "");
    if ((init?.method ?? "GET") !== "GET") return new Response(null, { status: 204 });
    const file = files[url];
    if (file === undefined) return new Response(null, { status: 404 });
    if (typeof file === "number") return new Response(null, { status: file });
    return new Response(file, { headers: { "content-type": "text/n3", etag: '"1"' } });
  });
  return { state, fetch: fetch as unknown as typeof globalThis.fetch };
}

const saved = (storage: MemoryStorage) => JSON.parse(storage.getItem(KEY) ?? "null");

afterEach(() => vi.unstubAllGlobals());

describe("OfflineReadCache", () => {
  it("serves the saved body when offline, using the browser's flag by default", async () => {
    const storage = new MemoryStorage();
    const net = pod({ [DOC]: "<a> <b> <c> ." });
    const cache = new OfflineReadCache(storage, KEY);
    const load = cache.begin();
    await cache.wrap(net.fetch)(new Request(`${DOC}#it`));
    cache.persist(load, true);
    expect(saved(storage)).toEqual([
      [DOC, { body: "<a> <b> <c> .", etag: '"1"', type: "text/n3" }],
    ]);

    net.state.down = true;
    // Online by the browser's flag: the TypeError is a bug or a transient failure, not offline.
    vi.stubGlobal("navigator", { onLine: true });
    const fresh = new OfflineReadCache(storage, KEY);
    await expect(fresh.wrap(net.fetch)(DOC)).rejects.toThrow(TypeError);
    vi.stubGlobal("navigator", { onLine: false });
    const served = await fresh.wrap(net.fetch)(DOC);
    expect(await served.text()).toBe("<a> <b> <c> .");
    expect([fresh.hits, fresh.failures]).toEqual([1, 1]);
    // Writes and unsaved documents still fail.
    await expect(fresh.wrap(net.fetch)(DOC, { method: "PUT" })).rejects.toThrow(TypeError);
    await expect(fresh.wrap(net.fetch)(OTHER)).rejects.toThrow(TypeError);
    expect(fresh.failures).toBe(3);
  });

  it("keeps a missing ETag and a default content type", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, { offline: () => true });
    const load = cache.begin();
    await cache.wrap(async () => new Response("x"))(DOC);
    cache.persist(load, false);
    const [[, doc]] = saved(storage);
    expect(doc.etag).toBeNull();
    expect(doc.type).toMatch(/^text\/plain/);
    const served = await new OfflineReadCache(storage, KEY, { offline: () => true }).wrap(
      async () => {
        throw new TypeError("offline");
      },
    )(DOC);
    expect(served.headers.get("etag")).toBeNull();

    // A body with no content type is kept as Turtle; a saved copy that is not a list is no copy.
    storage.setItem(KEY, "{}");
    const untyped = new OfflineReadCache(storage, KEY);
    const untypedLoad = untyped.begin();
    await untyped.wrap(async () => new Response(new TextEncoder().encode("y")))(DOC);
    untyped.persist(untypedLoad, false);
    expect(saved(storage)).toEqual([[DOC, { body: "y", etag: null, type: "text/turtle" }]]);
  });

  it("drops bodies over the default limit and passes on other read errors", async () => {
    expect(MAX_DOCUMENT_BYTES).toBe(512 * 1024);
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY);
    const load = cache.begin();
    const fetch = cache.wrap(pod({ [DOC]: "x".repeat(MAX_DOCUMENT_BYTES + 1) }).fetch);
    expect((await fetch(DOC)).status).toBe(200);
    cache.persist(load, false);
    expect(saved(storage)).toEqual([]);

    const small = new OfflineReadCache(storage, KEY, { maxBodyBytes: 2 });
    small.begin();
    await small.wrap(pod({ [DOC]: "abc" }).fetch)(DOC);
    const broken = new OfflineReadCache(storage, KEY);
    broken.begin();
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error("stream broke"));
      },
    });
    await expect(broken.wrap(async () => new Response(body))(DOC)).rejects.toThrow("stream broke");
  });

  it("removes 404 and 410 documents, ignores other errors, and merges unless replacing", async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify([
        [DOC, { body: "old", etag: null, type: "text/turtle" }],
        [OTHER, { body: "other", etag: null, type: "text/turtle" }],
        ["bad"],
      ]),
    );
    const cache = new OfflineReadCache(storage, KEY);
    const net = pod({ [DOC]: 410, [OTHER]: 500 });
    let load = cache.begin();
    await cache.wrap(net.fetch)(DOC);
    await cache.wrap(net.fetch)(OTHER);
    cache.persist(load, false);
    expect(saved(storage).map(([url]: [string]) => url)).toEqual([OTHER]);
    load = cache.begin();
    cache.persist(load, true);
    expect(saved(storage)).toEqual([]);
  });

  it.each([
    401, 403,
  ])("removes a document refused with %i at once, even if the load fails", async (status) => {
    const storage = new MemoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify([
        [DOC, { body: "old", etag: null, type: "text/turtle" }],
        [OTHER, { body: "other", etag: null, type: "text/turtle" }],
      ]),
    );
    const cache = new OfflineReadCache(storage, KEY, { offline: () => true });
    const net = pod({ [DOC]: status, [OTHER]: "<a> <b> <c> ." });
    const read = cache.wrap(net.fetch);
    const load = cache.begin();
    expect((await read(DOC)).status).toBe(status);
    cache.end(load);
    expect(saved(storage).map(([url]: [string]) => url)).toEqual([OTHER]);
    net.state.down = true;
    await expect(read(DOC)).rejects.toThrow("Failed to fetch");
    expect((await read(OTHER)).status).toBe(200);
  });

  it("removes a refused document when no load is running, and from a load that saves", async () => {
    const storage = new MemoryStorage();
    const files: Record<string, string | number> = { [DOC]: "<a> <b> <c> ." };
    const cache = new OfflineReadCache(storage, KEY);
    const read = cache.wrap(pod(files).fetch);
    const load = cache.begin();
    await read(DOC);
    files[DOC] = 403;
    await read(DOC);
    cache.persist(load, false);
    expect(saved(storage)).toEqual([]);
    files[DOC] = "<a> <b> <c> .";
    const again = cache.begin();
    await read(DOC);
    cache.persist(again, false);
    expect(saved(storage)).toHaveLength(1);
    files[DOC] = 401;
    await read(DOC);
    expect(saved(storage)).toEqual([]);
  });

  it("records only for loads already running, and lets an older load be superseded", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY);
    const fetch = cache.wrap(pod({ [DOC]: "a" }).fetch);
    await fetch(DOC); // No load running: nothing recorded.
    const older = cache.begin();
    const newer = cache.begin();
    await fetch(DOC);
    cache.persist(newer, false);
    storage.removeItem(KEY);
    cache.persist(older, false); // Superseded: writes nothing.
    expect(storage.getItem(KEY)).toBeNull();
    cache.persist(newer, false); // Already ended: writes nothing.
    const failed = cache.begin();
    cache.end(failed);
    cache.persist(failed, false);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("passes aborted requests on, and serves nothing while off", async () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "a", etag: null, type: "text/n3" }]]));
    const down = async () => {
      throw new TypeError("offline");
    };
    const cache = new OfflineReadCache(storage, KEY, { offline: () => true });
    const controller = new AbortController();
    controller.abort();
    await expect(cache.wrap(down)(DOC, { signal: controller.signal })).rejects.toThrow(TypeError);
    expect(cache.failures).toBe(0);
    await expect(cache.wrap(async () => Promise.reject(new Error("401")))(DOC)).rejects.toThrow(
      "401",
    );
    cache.setEnabled(false);
    expect(storage.getItem(KEY)).toBeNull();
    await expect(cache.wrap(down)(DOC)).rejects.toThrow(TypeError);
    const load = cache.begin();
    await cache.wrap(pod({ [DOC]: "b" }).fetch)(DOC);
    cache.persist(load, false);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("keeps a load in memory until the setting is known, then writes it once it is on", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, { enabled: null });
    const load = cache.begin();
    await cache.wrap(pod({ [DOC]: "a" }).fetch)(DOC);
    cache.persist(load, false);
    expect(storage.getItem(KEY)).toBeNull();
    cache.setEnabled(true);
    expect(saved(storage)).toHaveLength(1);
    storage.removeItem(KEY);
    cache.setEnabled(true); // Nothing left unsaved.
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("drops a refused document read before the setting was known", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, { enabled: null });
    const load = cache.begin();
    await cache.wrap(pod({ [DOC]: "a", [OTHER]: "b" }).fetch)(DOC);
    await cache.wrap(pod({ [DOC]: "a", [OTHER]: "b" }).fetch)(OTHER);
    cache.persist(load, false);
    await cache.wrap(pod({ [DOC]: 403 }).fetch)(DOC);
    expect(storage.getItem(KEY)).toBeNull();
    cache.setEnabled(true);
    expect(saved(storage).map(([url]: [string]) => url)).toEqual([OTHER]);
  });

  it("clearing drops loads in progress", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY);
    const load = cache.begin();
    await cache.wrap(pod({ [DOC]: "a" }).fetch)(DOC);
    cache.clear();
    cache.persist(load, false);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("keeps no partial copy when it is too large or storage fails, and tolerates blocked storage", async () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, "not json");
    const cache = new OfflineReadCache(storage, KEY, { maxBodyBytes: 4 * MAX_CACHE_CHARS });
    const load = cache.begin();
    await cache.wrap(pod({ [DOC]: "x".repeat(MAX_CACHE_CHARS) }).fetch)(DOC);
    cache.persist(load, false);
    expect(storage.getItem(KEY)).toBeNull();

    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const blockedCache = new OfflineReadCache(blocked, KEY);
    const blockedLoad = blockedCache.begin();
    await blockedCache.wrap(pod({ [DOC]: "a" }).fetch)(DOC);
    expect(() => blockedCache.persist(blockedLoad, false)).not.toThrow();
    expect(() => blockedCache.clear()).not.toThrow();

    const none = new OfflineReadCache(null, KEY);
    const noneLoad = none.begin();
    await none.wrap(pod({ [DOC]: "a" }).fetch)(DOC);
    none.persist(noneLoad, false);
    none.clear();
    await expect(
      new OfflineReadCache(null, KEY, { offline: () => true }).wrap(async () => {
        throw new TypeError("offline");
      })(DOC),
    ).rejects.toThrow(TypeError);
  });
});

describe("OfflineReadCache eviction", () => {
  // Four of these fit under the cap with a small document beside them; five do not.
  const big = "x".repeat(MAX_CACHE_CHARS / 4 - 1000);
  const url = (name: string) => `https://pod.example/app/${name}.ttl`;
  const files: Record<string, string | number> = Object.fromEntries(
    ["a", "b", "c", "d", "e"].map((name) => [url(name), big] as const),
  );
  files[url("list")] = "list";
  files[url("gone")] = 404;
  const net = pod(files);
  async function load(cache: OfflineReadCache, group: string, ...names: string[]) {
    const recorded = cache.begin(group);
    for (const name of names) await cache.wrap(net.fetch)(url(name));
    cache.persist(recorded, false);
  }
  const names = (storage: { getItem(key: string): string | null }) =>
    (JSON.parse(storage.getItem(KEY) ?? "null") as [string][] | null)?.map(([doc]) =>
      doc.replace(/^.*\/(\w+)\.ttl$/, "$1"),
    );
  const options = { evict: true, maxBodyBytes: MAX_CACHE_CHARS, offline: () => true };

  it("drops the least recently read documents first, never each group's newest load", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, options);
    await load(cache, "calendars", "list", "gone");
    await load(cache, "window", "a", "b");
    await load(cache, "window", "c", "d");
    // Reading a document again makes it recent.
    await load(cache, "window", "a");
    expect(names(storage)).toEqual(["list", "b", "c", "d", "a"]);
    await load(cache, "window", "e");
    // "list" is the oldest but is its group's newest load; "b" is the least recent of the rest.
    expect(names(storage)).toEqual(["list", "c", "d", "a", "e"]);
    // Memory matches the saved copy: an evicted document is not served offline either.
    const down = async () => Promise.reject(new TypeError("Failed to fetch"));
    await expect(cache.wrap(down)(url("b"))).rejects.toThrow(TypeError);
    expect(await (await cache.wrap(down)(url("a"))).text()).toBe(big);
  });

  it("drops a document that is refused, though its group's newest load protects it", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, options);
    await load(cache, "window", "a", "b");
    await cache.wrap(async () => new Response(null, { status: 403 }))(url("a"));
    expect(names(storage)).toEqual(["b"]);
  });

  it("drops the whole copy when the documents it must keep are too large", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, options);
    await load(cache, "calendars", "list");
    expect(names(storage)).toEqual(["list"]);
    await load(cache, "window", "a", "b", "c", "d", "e");
    expect(storage.getItem(KEY)).toBeNull();
    // This tab still has them in memory.
    const down = async () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await (await cache.wrap(down)(url("e"))).text()).toBe(big);
  });

  it("drops expendable documents rather than the whole copy, though just read", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, {
      ...options,
      expendable: (address) => address !== url("list"),
    });
    await load(cache, "window", "list", "a", "b", "c", "d", "e");
    expect(names(storage)).toEqual(["list", "b", "c", "d", "e"]);
  });
  it("keeps only the pinned documents when storage refuses the copy, else none", async () => {
    class SmallStorage extends MemoryStorage {
      // Two documents with their protection markers fit; three do not.
      limit = 250;
      override setItem(key: string, value: string) {
        if (value.length > this.limit) throw new DOMException("Full", "QuotaExceededError");
        super.setItem(key, value);
      }
    }
    const small = pod({ [url("list")]: "l", [url("a")]: "a", [url("b")]: "b" });
    const storage = new SmallStorage();
    const cache = new OfflineReadCache(storage, KEY, options);
    const read = async (group: string, name: string) => {
      const recorded = cache.begin(group);
      await cache.wrap(small.fetch)(url(name));
      cache.persist(recorded, false);
    };
    await read("calendars", "list");
    await read("window", "a");
    expect(names(storage)).toEqual(["list", "a"]);
    await read("window", "b");
    expect(names(storage)).toEqual(["list", "b"]);
    storage.limit = 10;
    await read("window", "a");
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("frees half the copy when storage refuses one within the cap, never resending it", async () => {
    class SmallStorage extends MemoryStorage {
      limit = Number.POSITIVE_INFINITY;
      attempts: number[] = [];
      override setItem(key: string, value: string) {
        this.attempts.push(value.length);
        if (value.length > this.limit) throw new DOMException("Full", "QuotaExceededError");
        super.setItem(key, value);
      }
    }
    const docs = ["list", "a", "b", "c", "d", "e", "f", "g"];
    const small = pod(Object.fromEntries(docs.map((name) => [url(name), name] as const)));
    const storage = new SmallStorage();
    const cache = new OfflineReadCache(storage, KEY, options);
    const read = async (group: string, name: string) => {
      const recorded = cache.begin(group);
      await cache.wrap(small.fetch)(url(name));
      cache.persist(recorded, false);
    };
    await read("calendars", "list");
    for (const name of ["a", "b", "c", "d", "e", "f"]) await read("window", name);
    expect(names(storage)).toEqual(["list", "a", "b", "c", "d", "e", "f"]);
    const full = storage.attempts.at(-1) as number;
    storage.limit = full;
    storage.attempts = [];
    await read("window", "g");
    // The full copy is refused once, then half of it (oldest unpinned documents first) is saved.
    expect(storage.attempts).toHaveLength(2);
    expect(storage.attempts[1]).toBeLessThanOrEqual(
      Math.floor((storage.attempts[0] as number) / 2),
    );
    // "f" is neither pinned nor dropped: this is not the pinned-only copy.
    expect(names(storage)).toEqual(["list", "f", "g"]);
  });

  it("keeps each group's newest load protected after a reload", async () => {
    const storage = new MemoryStorage();
    const first = new OfflineReadCache(storage, KEY, options);
    await load(first, "calendars", "list");
    await load(first, "window", "a");
    await load(first, "window", "b", "c", "d");
    // The protection is saved with the documents it covers.
    const stored = saved(storage) as [string, { pinned?: string[] }][];
    expect(stored.map(([, doc]) => doc.pinned)).toEqual([
      ["calendars"],
      undefined,
      ["window"],
      ["window"],
      ["window"],
    ]);
    // A new session: "list" is the oldest document but still its group's newest load.
    const second = new OfflineReadCache(storage, KEY, options);
    await load(second, "window", "e");
    expect(names(storage)).toEqual(["list", "b", "c", "d", "e"]);
    // A group that saves again replaces its restored protection: "b" is no longer kept.
    await load(second, "window", "a");
    expect(names(storage)).toEqual(["list", "c", "d", "e", "a"]);
    // The marker is not part of the served document.
    const down = async () => Promise.reject(new TypeError("Failed to fetch"));
    const served = await second.wrap(down)(url("list"));
    expect(await served.text()).toBe("list");
  });

  it("ignores a malformed protection marker", async () => {
    const storage = new MemoryStorage();
    const doc = { body: "l", etag: null, type: "text/turtle" };
    storage.setItem(
      KEY,
      JSON.stringify([
        [url("list"), { ...doc, pinned: [7, "calendars"] }],
        [url("a"), { ...doc, pinned: "window" }],
      ]),
    );
    const cache = new OfflineReadCache(storage, KEY, options);
    await load(cache, "window", "b");
    const stored = saved(storage) as [string, { pinned?: string[] }][];
    expect(stored.map(([, entry]) => entry.pinned)).toEqual([["calendars"], undefined, ["window"]]);
  });

  it("counts a document served offline as read again, and protects it", async () => {
    const storage = new MemoryStorage();
    const first = new OfflineReadCache(storage, KEY, options);
    await load(first, "calendars", "list");
    await load(first, "window", "a", "b", "c");
    await load(first, "window", "d");
    // A new session, offline: the window load is answered from the copy and saves.
    const second = new OfflineReadCache(storage, KEY, options);
    const down = async () => Promise.reject(new TypeError("Failed to fetch"));
    const recorded = second.begin("window");
    expect(await (await second.wrap(down)(url("a"))).text()).toBe(big);
    second.persist(recorded, false);
    expect(second.hits).toBe(1);
    expect(names(storage)).toEqual(["list", "b", "c", "d", "a"]);
    const stored = saved(storage) as [string, { pinned?: string[] }][];
    expect(stored.at(-1)?.[1].pinned).toEqual(["window"]);
    // Back online, a new window: "b" is the least recently read, not "a".
    await load(second, "window", "e");
    expect(names(storage)).toEqual(["list", "c", "d", "a", "e"]);
  });

  it("without eviction (Contacts), an offline read changes neither order nor protection", async () => {
    const storage = new MemoryStorage();
    const small = pod({ [url("a")]: "a", [url("b")]: "b" });
    const cache = new OfflineReadCache(storage, KEY, { offline: () => true });
    const recorded = cache.begin();
    await cache.wrap(small.fetch)(url("a"));
    await cache.wrap(small.fetch)(url("b"));
    cache.persist(recorded, true);
    const before = storage.getItem(KEY);
    const down = async () => Promise.reject(new TypeError("Failed to fetch"));
    const offline = cache.begin();
    expect(await (await cache.wrap(down)(url("a"))).text()).toBe("a");
    cache.persist(offline, false);
    expect(storage.getItem(KEY)).toBe(before);
    expect(before).not.toContain("pinned");
  });

  it("without eviction (Contacts), an over-large merged copy is not kept at all", async () => {
    const storage = new MemoryStorage();
    const cache = new OfflineReadCache(storage, KEY, { maxBodyBytes: MAX_CACHE_CHARS });
    await load(cache, "", "a", "b", "c");
    expect(names(storage)).toEqual(["a", "b", "c"]);
    await load(cache, "", "d", "e");
    expect(storage.getItem(KEY)).toBeNull();
  });
});

describe("removeSavedEntries", () => {
  it("removes only the entries under the prefix", () => {
    const storage = new MemoryStorage();
    for (const key of ["p.a", "p.b", "q.a"]) storage.setItem(key, "1");
    removeSavedEntries("p.", storage);
    expect([...storage.items.keys()]).toEqual(["q.a"]);
  });

  it("uses localStorage by default and never throws", () => {
    const storage = new MemoryStorage();
    storage.setItem("p.a", "1");
    vi.stubGlobal("localStorage", storage);
    removeSavedEntries("p.");
    expect(storage.length).toBe(0);
    vi.stubGlobal("localStorage", undefined);
    expect(() => removeSavedEntries("p.")).not.toThrow();
  });
});
