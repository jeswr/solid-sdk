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
