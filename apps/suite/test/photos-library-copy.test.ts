// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type LibraryPart,
  type LibraryPhoto,
  listLibrary,
  orderLibrary,
} from "../src/apps/photos/lib/data/library";
import {
  type KnownLibrary,
  type LibraryCopy,
  libraryCopyStore,
  PHOTO_LIBRARY_PREFIX,
  stampOf,
} from "../src/apps/photos/lib/data/library-copy";
import type { PhotoStorage } from "../src/apps/photos/lib/model";
import { photoStorage } from "../src/apps/photos/lib/model";

const { IDBFactory: Factory, IDBObjectStore: Store } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBObjectStore: typeof IDBObjectStore };
const ME = "https://me.example/profile#me";
const POD = "https://me.example/";
const ROOT = `${POD}photos/`;
const NAME = `${PHOTO_LIBRARY_PREFIX}${JSON.stringify([ME, POD])}`;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms);

beforeEach(() => {
  vi.stubGlobal("indexedDB", new Factory());
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("tells an unchanged document by its folder, except one that has only just changed", () => {
  expect(stampOf({ modified: ago(60_000), size: 5 }, NOW)).toBe(`${NOW - 60_000}:5`);
  expect(stampOf({ modified: ago(60_000) }, NOW)).toBe(`${NOW - 60_000}:`);
  // It could change again within the same second, and look the same.
  expect(stampOf({ modified: ago(1_000), size: 5 }, NOW)).toBeUndefined();
  expect(stampOf({ size: 5 }, NOW)).toBeUndefined();
  expect(stampOf({ modified: new Date(Number.NaN) }, NOW)).toBeUndefined();
});

it("reads only the photos that changed since the last time", async () => {
  const folder = new Map([
    ["a", { modified: ago(90_000), size: 1 }],
    ["b", { modified: ago(90_000), size: 1 }],
    ["new", { modified: ago(100), size: 1 }],
  ]);
  const read: string[] = [];
  const names = new Map<string, string>();
  const io = {
    root: ROOT,
    entries: async () =>
      [...folder].map(([id, entry]) => ({ url: `${ROOT}items/${id}.ttl`, ...entry })),
    loadPhotos: async (url: string) => {
      read.push(url.slice(`${ROOT}items/`.length, -4));
      const photo = { name: names.get(url) ?? "First", contentUrl: url, keywords: [], exif: {} };
      return { etag: '"1"', photos: [{ subject: `${url}#it`, photo }] };
    },
  } as unknown as PhotoStorage;
  const known: KnownLibrary = new Map();
  expect((await listLibrary(io, known)).items).toHaveLength(3);
  // The one that changed last is read first.
  expect(read.splice(0)).toEqual(["new", "a", "b"]);
  names.set(`${ROOT}items/b.ttl`, "Second");
  folder.set("b", { modified: ago(50_000), size: 2 });
  const again = await listLibrary(io, known);
  expect(read.splice(0)).toEqual(["new", "b"]);
  expect(again.items.map(({ name }) => name).sort()).toEqual(["First", "First", "Second"]);
  folder.delete("a");
  expect((await listLibrary(io, known)).items).toHaveLength(2);
  expect([...known.keys()]).toEqual([`${ROOT}items/b.ttl`]);
  expect(orderLibrary(again.items)).toEqual(again.items);
  // Without anything known, everything is read.
  read.length = 0;
  await listLibrary(io);
  expect(read).toEqual(["new", "b"]);
});

it("tells what a large library has so far, newest first, and nothing for a small one", async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  try {
    const library = (count: number) =>
      ({
        root: ROOT,
        entries: async () =>
          Array.from({ length: count }, (_, index) => ({
            url: `${ROOT}items/${index}.ttl`,
            modified: index % 11 ? ago(1_000_000 - index * 1000) : undefined,
          })),
        loadPhotos: async (url: string) => {
          vi.advanceTimersByTime(10);
          const index = Number(url.slice(`${ROOT}items/`.length, -4));
          const exif = { dateTimeOriginal: new Date(NOW + index * 86_400_000).toISOString() };
          const photo = { name: String(index), contentUrl: url, keywords: [], exif };
          return { etag: '"1"', photos: [{ subject: `${url}#it`, photo }] };
        },
      }) as unknown as PhotoStorage;
    const parts: LibraryPart[] = [];
    const known: KnownLibrary = new Map();
    const { items } = await listLibrary(library(400), known, (part) => parts.push(part));
    expect(items).toHaveLength(400);
    // Once a screen is full, and then every 1.5 s; the whole library is the answer itself.
    expect(parts.map(({ total }) => total)).toEqual([400, 400, 400]);
    expect(parts[0]?.read).toBe(60);
    expect(parts[1]?.read).toBeGreaterThan(150);
    expect(parts[0]?.photos).toHaveLength(60);
    expect(parts[0]?.photos[0]?.name).toBe("399");
    // What was read before counts too.
    parts.length = 0;
    await listLibrary(library(400), known, (part) => parts.push(part));
    expect(parts[0]?.read).toBe(60);
    parts.length = 0;
    await listLibrary(library(149), new Map(), (part) => parts.push(part));
    expect(parts).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("takes the times and sizes from the folder, and nothing from values it can't read", async () => {
  const listing = `@prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix dct: <http://purl.org/dc/terms/>.
    @prefix stat: <http://www.w3.org/ns/posix/stat#>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
    <> ldp:contains <b.ttl>, <a.ttl>, <c.ttl>.
    <a.ttl> dct:modified "2026-12-01T10:00:00Z"^^xsd:dateTime; stat:size 12.
    <b.ttl> dct:modified <#wrong>; stat:size <#wrong>.`;
  const io = photoStorage(
    async (input) => {
      const response = new Response(listing, { headers: { "content-type": "text/turtle" } });
      Object.defineProperty(response, "url", { value: String(input) });
      return response;
    },
    POD,
    { verifyDestination: async () => true },
  );
  const entries = await io.entries(`${ROOT}items/`);
  expect(entries).toEqual([
    { url: `${ROOT}items/a.ttl`, modified: new Date("2026-12-01T10:00:00Z"), size: 12 },
    { url: `${ROOT}items/b.ttl`, modified: undefined, size: undefined },
    { url: `${ROOT}items/c.ttl`, modified: undefined, size: undefined },
  ]);
  expect(await io.list(`${ROOT}items/`)).toEqual(entries.map(({ url }) => url));
});

const copy = (name: string): LibraryCopy => {
  const photo = { name, ref: "r", url: "u" } as LibraryPhoto;
  return {
    photos: [photo],
    albums: [],
    trash: [],
    favourites: ["r"],
    known: new Map([["u", { stamp: "1:1", photos: [photo] }]]),
  };
};

it("keeps one copy for the account, and deletes it when asked", async () => {
  const store = libraryCopyStore(ME, POD);
  expect(await store.read()).toBeUndefined();
  await store.save(copy("Beach"));
  await store.save(copy("Hill"));
  expect(await store.read()).toEqual(copy("Hill"));
  store.close();
  // Closed: nothing is written behind the back of a sign-out.
  await store.save(copy("Late"));
  const next = libraryCopyStore(ME, POD);
  expect(await next.read()).toEqual(copy("Hill"));
  await next.clear();
  expect(await next.read()).toBeUndefined();
  next.close();
  libraryCopyStore(ME, "https://unused.example/").close();
});

it("lets go when the account signs out, also of a copy that is just being opened", async () => {
  const store = libraryCopyStore(ME, POD);
  await store.save(copy("Beach"));
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
  await store.save(copy("Late"));
  expect(await store.read()).toBeUndefined();
  const opening = libraryCopyStore(ME, POD);
  const late = opening.save(copy("Later"));
  opening.close();
  await late;
  const next = libraryCopyStore(ME, POD);
  expect(await next.read()).toBeUndefined();
  next.close();
});

it("fails without harm when the browser keeps nothing", async () => {
  const refuse = vi.spyOn(indexedDB, "open").mockImplementation(() => {
    const request = { error: new Error("No room") } as unknown as IDBOpenDBRequest;
    queueMicrotask(() => request.onerror?.(new Event("error")));
    return request;
  });
  const store = libraryCopyStore(ME, POD);
  await expect(store.read()).rejects.toThrow("No room");
  store.close();
  refuse.mockRestore();
  const full = libraryCopyStore(ME, POD);
  await full.save(copy("Beach"));
  vi.spyOn(Store.prototype, "put").mockImplementation(() => {
    const request = { error: new Error("Full") } as unknown as IDBRequest<IDBValidKey>;
    queueMicrotask(() => request.onerror?.(new Event("error")));
    return request;
  });
  await expect(full.save(copy("Hill"))).rejects.toThrow("Full");
  await full.clear();
  full.close();
});
