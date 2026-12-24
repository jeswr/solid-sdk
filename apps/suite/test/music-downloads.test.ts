// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  downloadSong,
  downloadStore,
  keptFirst,
  MUSIC_DOWNLOADS_PREFIX,
  readLibraryWith,
} from "../src/apps/music/lib/data/downloads";
import { deleteDatabase, settleCopies } from "../src/lib/session/device-databases";

const { IDBFactory: Factory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const ME = "https://me.example/profile#me";
const POD = "https://me.example/";
const A = `${POD}music/files/a.mp3`;
const B = `${POD}music/files/b.mp3`;
const NAME = `${MUSIC_DOWNLOADS_PREFIX}${JSON.stringify([ME, POD])}`;
const song = (text: string) => new Blob([text], { type: "audio/mpeg" });
const names = async () => (await indexedDB.databases()).map(({ name }) => name);

beforeEach(() => vi.stubGlobal("indexedDB", new Factory()));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps songs with their sizes, plays them from here, and removes them", async () => {
  const store = downloadStore(ME, POD);
  expect((await store.sizes()).size).toBe(0);
  expect(await store.song(A)).toBeUndefined();
  expect(await store.save(A, song("first"))).toBe(true);
  expect(await store.save(B, song("two"))).toBe(true);
  store.close();

  const again = downloadStore(ME, POD);
  expect([...(await again.sizes())]).toEqual([
    [A, 5],
    [B, 3],
  ]);
  const kept = await again.song(A);
  expect(kept?.type).toBe("audio/mpeg");
  expect(await kept?.text()).toBe("first");
  await again.remove([]);
  await again.remove([A, B]);
  expect((await again.sizes()).size).toBe(0);
  expect(await again.song(A)).toBeUndefined();
  expect(await again.wanted()).toEqual([]);
  await again.want([B]);
  expect(await again.wanted()).toEqual([B]);
});

it("belongs to one account, and goes with it at sign-out without waiting for an open page", async () => {
  const store = downloadStore(ME, POD);
  await store.save(A, song("mine"));
  const other = downloadStore("https://you.example/#me", "https://you.example/");
  expect(await other.song(A)).toBeUndefined();
  expect(await names()).toContain(NAME);
  expect(await settleCopies([{ webId: ME, storageUrl: POD }], { remove: true })).toEqual({
    documents: 0,
    spreadsheets: 0,
    queued: 0,
  });
  expect(await names()).not.toContain(NAME);
  // A download that was still running must not bring the copy back.
  expect(await store.save(A, song("late"))).toBe(false);
  expect(await names()).not.toContain(NAME);
});

it("keeps nothing once closed, even while it was still opening", async () => {
  const store = downloadStore(ME, POD);
  const reading = store.sizes();
  store.close();
  expect((await reading).size).toBe(0);
  expect(await store.save(A, song("late"))).toBe(false);
  downloadStore(ME, POD).close();
  await deleteDatabase(NAME);
});

it("does without a database where the browser has none or refuses it", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const without = downloadStore(ME, POD);
  expect((await without.sizes()).size).toBe(0);
  expect(await without.save(A, song("a"))).toBe(false);
  vi.stubGlobal("indexedDB", {
    open() {
      const request = { error: new DOMException("no", "InvalidStateError") } as Partial<
        IDBOpenDBRequest & { onerror: () => void }
      >;
      queueMicrotask(() => request.onerror?.());
      return request;
    },
  });
  const refused = downloadStore(ME, POD);
  await expect(refused.sizes()).rejects.toThrow("no");
  refused.close();
  const fetch = vi.fn(async () => new Response("from the pod"));
  const response = await keptFirst(downloadStore(ME, POD), fetch)(A);
  expect(await response.text()).toBe("from the pod");
});

it("says so when the device is full, and counts nothing of that song", async () => {
  const store = downloadStore(ME, POD);
  await store.save(A, song("a"));
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(NAME);
    request.onsuccess = () => resolve(request.result);
  });
  const original = Object.getPrototypeOf(db).transaction;
  vi.spyOn(Object.getPrototypeOf(db), "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args: unknown[]
  ) {
    const transaction = original.apply(this, args) as IDBTransaction;
    queueMicrotask(() => transaction.abort());
    return transaction;
  });
  await expect(store.save(B, song("b"))).rejects.toBeDefined();
  vi.restoreAllMocks();
  expect([...(await store.sizes()).keys()]).toEqual([A]);
});

it("plays a kept song without asking the pod, and any other from the pod", async () => {
  const store = downloadStore(ME, POD);
  await store.save(A, song("kept"));
  const fetch = vi.fn(async () => new Response("from the pod"));
  const read = keptFirst(store, fetch);
  const kept = await read(new Request(A));
  expect(kept.headers.get("content-type")).toBe("audio/mpeg");
  expect(await kept.text()).toBe("kept");
  expect(fetch).not.toHaveBeenCalled();
  expect(await (await read(new URL(B))).text()).toBe("from the pod");
});

it("downloads a song, but not a page that came instead of it, nor one that was stopped", async () => {
  const store = downloadStore(ME, POD);
  const controller = new AbortController();
  const get = (answer: () => Response) =>
    downloadSong(store, {
      fetch: async () => answer(),
      storage: POD,
      url: A,
      signal: controller.signal,
    });
  const audio = (status = 200, type?: string) =>
    new Response("sound", { status, headers: { "Content-Type": type ?? "audio/mpeg" } });
  await expect(get(() => audio(404))).rejects.toThrow("did not send");
  await expect(get(() => audio(200, "text/html"))).rejects.toThrow("did not send");
  await expect(get(() => new Response(null, { status: 500 }))).rejects.toThrow("did not send");
  expect((await store.sizes()).size).toBe(0);
  expect(await get(() => audio())).toBe(true);
  expect(await (await store.song(A))?.text()).toBe("sound");
  controller.abort();
  await expect(get(() => audio())).rejects.toThrow();
});

it("reads the library from the copy when the pod can't be reached", async () => {
  const store = downloadStore(ME, POD);
  const root = `${POD}music/`;
  const missing = `${POD}integrations/`;
  const pod: typeof fetch = async (input) =>
    String(input) === root
      ? new Response("<> a <#Music>.", { headers: { "Content-Type": "text/turtle", ETag: '"1"' } })
      : new Response("gone", { status: String(input) === missing ? 404 : 500 });
  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const last = {};

  const before = readLibraryWith(store, offline, true, last);
  await expect(before.fetch(root)).rejects.toThrow("Failed to fetch");
  expect(before.offline()).toBe(false);

  const online = readLibraryWith(store, pod, true, last);
  for (const url of [root, missing, `${root}broken`]) await online.fetch(new Request(url).url);
  await online.fetch(new Request(root), { method: "GET" }).catch(() => {});
  await online.keep();
  expect(online.offline()).toBe(false);
  const save = vi.spyOn(store, "savePages");
  const same = readLibraryWith(store, pod, true, last);
  for (const url of [root, missing]) await same.fetch(url);
  await same.keep();
  expect(save).not.toHaveBeenCalled();

  const away = readLibraryWith(store, offline, true, {});
  const response = await away.fetch(root);
  expect(response.headers.get("etag")).toBe('"1"');
  expect(await response.text()).toBe("<> a <#Music>.");
  expect((await away.fetch(missing)).status).toBe(404);
  // What the pod refused is not remembered.
  await expect(away.fetch(`${root}broken`)).rejects.toThrow("Failed to fetch");
  expect(away.offline()).toBe(true);
  await away.keep();
  expect(save).not.toHaveBeenCalled();
});

it("copies nothing without downloads, and leaves other failures alone", async () => {
  const store = downloadStore(ME, POD);
  const save = vi.spyOn(store, "savePages");
  const plain = readLibraryWith(store, async () => new Response("a"), false, {});
  await plain.fetch(POD);
  await plain.keep();
  expect(save).not.toHaveBeenCalled();
  const refused = readLibraryWith(
    store,
    async () => {
      throw new Error("Sign in to continue");
    },
    true,
    {},
  );
  await expect(refused.fetch(POD)).rejects.toThrow("Sign in");
  vi.spyOn(store, "pages").mockRejectedValue(new Error("unreadable"));
  const away = readLibraryWith(store, async () => Promise.reject(new TypeError("away")), true, {});
  await expect(away.fetch(POD)).rejects.toThrow("away");
});

it("knows when the phone app answered from its own copies", async () => {
  const reading = readLibraryWith(
    downloadStore(ME, POD),
    async () => new Response("a", { headers: { "X-Offline": "stale" } }),
    true,
    {},
  );
  await reading.fetch(POD);
  expect(reading.offline()).toBe(true);
});
