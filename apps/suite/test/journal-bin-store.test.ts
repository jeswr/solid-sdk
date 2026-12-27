// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { JournalEntry } from "@jeswr/solid-journal";
import type { StorageClient } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draftPhotos } from "../src/apps/journal/lib/drafts";
import {
  BinStore,
  type DeletedEntry,
  deletedWhen,
  photosLeft,
} from "../src/apps/journal/state/bin-store";
import type { Bin } from "../src/lib/bin";
import {
  folder,
  photo,
  photoCleanup,
  photoHead,
  photoLocks,
  photoPod,
} from "./journal-photo-fixture";

const NOW = new Date("2026-12-25T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const entry = (name: string, images: string[] = []): JournalEntry => ({
  url: `${folder}${name}.ttl`,
  etag: '"1"',
  text: name,
  created: NOW,
  images,
});
const binned = (name: string, images: string[] = [], days = 1): DeletedEntry => ({
  url: `${folder}.trash/${name}.ttl`,
  etag: '"b"',
  original: `${folder}${name}.ttl`,
  deletedAt: new Date(NOW.getTime() - days * DAY),
  storedAt: new Date(NOW.getTime() - days * DAY),
  data: entry(name, images),
});
beforeEach(() => {
  photoLocks();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});
function fixture(items: DeletedEntry[] = [], entries: JournalEntry[] = []) {
  const order: string[] = [];
  const state = {
    items,
    entries: [entry("one"), ...entries],
    unreadable: 0,
    skipped: 0,
    files: [photo, `${folder}one.ttl`],
    drafts: new Set<string>() as Set<string> | undefined,
  };
  const bin = {
    folder: `${folder}.trash/`,
    available: true,
    put: vi.fn(async () => {}),
    list: vi.fn(async () => ({ items: [...state.items], unreadable: state.unreadable })),
    restore: vi.fn(async (item: DeletedEntry) => {
      state.items = state.items.filter(({ url }) => url !== item.url);
      return item.original;
    }),
    remove: vi.fn(async (item: DeletedEntry) => {
      order.push(item.url);
      state.items = state.items.filter(({ url }) => url !== item.url);
      return item;
    }),
  } satisfies Bin<JournalEntry>;
  const storage = {
    ...photoPod(state),
    delete: vi.fn(async (url: string) => {
      order.push(url);
    }),
  };
  const list = vi.fn(async (options?: { onPrivacySkip?: (url: string) => void }) => {
    for (let at = 0; at < state.skipped; at++) options?.onPrivacySkip?.("skipped");
    return state.entries;
  });
  const open = vi.fn(async () => ({ bin, storage: storage as unknown as StorageClient }));
  const restored = vi.fn(async () => {});
  const store = new BinStore({
    open,
    store: {
      container: folder,
      photoCleanup: photoCleanup(storage),
      list,
      photo: async () => new Blob(["image"], { type: "image/png" }),
    },
    inUse: () => state.drafts,
    restored,
  });
  return { store, state, bin, storage, list, open, restored, order };
}

it("says when an entry was deleted and how long it has left", () => {
  const when = (days: number) => deletedWhen(binned("a", [], days));
  expect(when(3)).toBe("Deleted 3 days ago, deleted for good in 27 days");
  expect(when(0)).toBe("Deleted less than a day ago, deleted for good in 30 days");
  expect(when(29)).toBe("Deleted 29 days ago, deleted for good in 1 day");
  expect(when(1)).toContain("Deleted 1 day ago");
  expect(when(31)).toContain("deleted for good within a day");
  expect(deletedWhen({ ...binned("a", [], 60), ageMs: null })).toBe(
    "We couldn't check when this was deleted",
  );
  expect(deletedWhen({ ...binned("a", [], 60), ageMs: DAY })).toBe(
    "Deleted 1 day ago, deleted for good in 29 days",
  );
});

it("reports photos that are still in the pod", () => {
  const left = (photosKept: number, photosFailed: number) =>
    photosLeft({ deleted: 1, failed: 0, photosKept, photosFailed });
  expect(left(0, 0)).toBe("");
  expect(left(1, 1)).toBe(
    "1 photo was kept because we couldn't check whether it was still in use. 1 photo couldn't be deleted and is still in your journal folder in Drive.",
  );
  expect(left(2, 2)).toContain("2 photos were kept");
  expect(left(2, 2)).toContain("2 photos couldn't be deleted and are still");
  expect(
    photosLeft({ deleted: 2, failed: 0, photosKept: 0, photosFailed: 2, photosUnconfirmed: 2 }),
  ).toBe("We couldn't confirm whether 2 photos were deleted.");
});

it("loads, tells its listeners, and tries again after failing to open", async () => {
  const { store, open } = fixture([binned("one")]);
  const heard = vi.fn();
  const stop = store.subscribe(heard);
  open.mockRejectedValueOnce(new Error("offline"));
  await store.load();
  expect(store.getSnapshot().status).toBe("error");
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ status: "ready", unreadable: 0 });
  expect(store.getSnapshot().items).toHaveLength(1);
  const calls = heard.mock.calls.length;
  stop();
  await store.load();
  expect(heard).toHaveBeenCalledTimes(calls);
  expect(open).toHaveBeenCalledTimes(2);
});

it("does not start a listing on a pod unable to keep a bin", async () => {
  const { store, bin } = fixture();
  Object.assign(bin, { available: false });
  await store.load();
  expect(store.getSnapshot().status).toBe("unavailable");
  expect(bin.list).not.toHaveBeenCalled();
});

it("only shows the latest reading", async () => {
  const { store, bin, state } = fixture([binned("one")]);
  bin.list.mockRejectedValueOnce(new Error("offline"));
  const failing = store.load();
  bin.list.mockResolvedValueOnce({ items: [binned("old")], unreadable: 0 });
  const older = store.load();
  state.items = [binned("two")];
  await Promise.all([failing, older, store.load()]);
  expect(store.getSnapshot().items.map(({ data }) => data.text)).toEqual(["two"]);
});

it("takes in a deleted entry, and reads the bin again only when it has been opened", async () => {
  const { store, bin } = fixture();
  const item = { url: `${folder}one.ttl`, etag: '"1"' };
  await store.put(item);
  expect(bin.put).toHaveBeenCalledWith(item);
  expect(bin.list).not.toHaveBeenCalled();
  await store.load();
  await store.put(item);
  await vi.waitFor(() => expect(bin.list).toHaveBeenCalledTimes(2));
  bin.put.mockRejectedValueOnce(new Error("offline"));
  await expect(store.put(item)).rejects.toThrow("offline");
});

it("quietly deletes for good what has been there for 30 days", async () => {
  const { store, bin, storage } = fixture([binned("new"), binned("old", [photo], 30)]);
  await store.load();
  expect(store.getSnapshot().items.map(({ data }) => data.text)).toEqual(["new"]);
  expect(bin.remove).toHaveBeenCalledOnce();
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith(photo, { ifMatch: '"p"' });
});
it("reports a refused expiry, keeps the photo and tries the same copy again on refresh", async () => {
  const old = binned("old", [photo], 30);
  const { store, bin, storage } = fixture([old]);
  bin.remove.mockRejectedValueOnce({ status: 403 });
  await store.load();
  expect(store.getSnapshot().expiry).toMatchObject({ denied: true, failed: 1 });
  expect(storage.delete).not.toHaveBeenCalled();
  await store.load();
  expect(store.getSnapshot().expiry).toMatchObject({ deleted: 1, failed: 0 });
  expect(bin.remove).toHaveBeenCalledTimes(2);
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith(photo, { ifMatch: '"p"' });
});
it("a late error removing an expired entry cannot cover a newer list", async () => {
  const old = binned("old", [], 31);
  const { store, bin, state } = fixture([old]);
  let latest: Promise<void> | undefined;
  bin.remove.mockImplementationOnce(async () => {
    state.items = [binned("today")];
    latest = store.load();
    throw new Error("offline");
  });
  await store.load();
  await latest;
  expect(store.getSnapshot().expiry).toBeUndefined();
  expect(store.getSnapshot().items[0]?.data.text).toBe("today");
});

it("restores an entry and shows the journal again", async () => {
  const { store, restored, bin } = fixture([binned("one"), binned("two")]);
  await store.load();
  const [first] = store.getSnapshot().items as [DeletedEntry];
  await store.restore(first);
  expect(store.getSnapshot().items.map(({ data }) => data.text)).toEqual(["two"]);
  expect(restored).toHaveBeenCalledOnce();
  bin.restore.mockRejectedValueOnce(new Error("offline"));
  await expect(store.restore(binned("two"))).rejects.toThrow("offline");
  expect(store.getSnapshot().items).toHaveLength(1);
});

it("deletes the document first and then its own photos", async () => {
  const item = binned("one", [photo, photo]);
  const { store, order } = fixture([item]);
  await store.load();
  expect(await store.purge([item])).toEqual({
    deleted: 1,
    failed: 0,
    photosKept: 0,
    photosFailed: 0,
  });
  expect(order).toEqual([item.url, photo]);
});
it("does not start hundreds of photo reads when the whole batch cannot be checked", async () => {
  const images = Array.from({ length: 257 }, () => `${folder}${crypto.randomUUID()}.png`);
  const item = binned("album", images);
  const { store, storage, list } = fixture([item]);
  expect(await store.purge([item])).toMatchObject({ deleted: 1, photosKept: 257 });
  expect(list).not.toHaveBeenCalled();
  expect(storage.head).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
});

it("deletes a photo when the other entries have none", async () => {
  const item = binned("one", [photo]);
  const { images: _none, ...plain } = entry("two");
  const { store, storage } = fixture([item], [plain]);
  await store.purge([{ ...binned("three"), data: plain }, item]);
  expect(storage.delete).toHaveBeenCalledOnce();
});

it("leaves everything of an entry that couldn't be deleted", async () => {
  const one = binned("one", [photo]);
  const two = binned("two", [photo]);
  const { store, bin, storage } = fixture([one, two]);
  await store.load();
  bin.remove.mockRejectedValueOnce(new Error("offline"));
  // The first still uses the photo they share.
  expect(await store.purge([one, two])).toMatchObject({ deleted: 1, failed: 1, photosKept: 0 });
  expect(store.getSnapshot().items).toEqual([one]);
  expect(storage.delete).not.toHaveBeenCalled();
});

it("never touches addresses that are not files beside the entries", async () => {
  const item = binned("one", [
    "not a url",
    "https://elsewhere.example/journal/a.png",
    `${folder}deeper/a.png`,
    `${folder}.trash/a.png`,
    `${folder}a.png?size=1`,
    `${folder}a.png#x`,
    `${folder}x/../a.png`,
    `${folder}two.ttl`,
    `${folder}photos/`,
    folder,
  ]);
  const { store, storage, list } = fixture([item]);
  await store.purge([item]);
  expect(storage.head).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

type Fixture = ReturnType<typeof fixture>;
it.each<[string, (made: Fixture) => void, number]>([
  ["an entry uses it", ({ state }) => state.entries.push(entry("two", [photo])), 0],
  ["another deleted entry uses it", ({ state }) => state.items.push(binned("two", [photo])), 0],
  ["a draft uses it", ({ state }) => state.drafts?.add(photo), 0],
  ["the drafts can't be read", ({ state }) => (state.drafts = undefined), 1],
  ["an entry was left out", ({ state }) => (state.skipped = 1), 1],
  ["a deleted entry can't be read", ({ state }) => (state.unreadable = 1), 1],
  ["the journal can't be read", ({ list }) => list.mockRejectedValueOnce(new Error("offline")), 1],
  ["a file might be an entry", ({ state }) => state.files.push(`${folder}other.jsonld`), 1],
])("keeps a photo when %s", async (_name, arrange, photosKept) => {
  const item = binned("one", [photo]);
  const made = fixture([item]);
  arrange(made);
  expect(await made.store.purge([item])).toEqual({
    deleted: 1,
    failed: 0,
    photosKept,
    photosFailed: 0,
  });
  expect(made.storage.delete).not.toHaveBeenCalled();
});

it("keeps a photo of an entry that is being restored elsewhere", async () => {
  const item = binned("one", [photo]);
  const { store, bin, storage, state } = fixture([item, binned("two", [photo])]);
  const { list } = bin;
  const read = list.getMockImplementation() as typeof bin.list;
  list.mockImplementationOnce(async () => {
    const result = await read();
    state.items = [];
    return result;
  });
  await store.purge([item]);
  expect(storage.delete).not.toHaveBeenCalled();
});

it("keeps a photo that a draft starts to use while the entries are read", async () => {
  const item = binned("one", [photo]);
  const { store, storage, state } = fixture([item]);
  storage.head.mockImplementationOnce(async () => {
    state.drafts = new Set([photo]);
    return photoHead;
  });
  expect(await store.purge([item])).toMatchObject({ photosKept: 0, photosFailed: 0 });
  expect(storage.delete).not.toHaveBeenCalled();
});

it("reports photos the pod did not delete, and counts a missing one as deleted", async () => {
  const purge = async (arrange: (storage: Fixture["storage"]) => void) => {
    const item = binned("one", [photo]);
    const { store, storage } = fixture([item]);
    arrange(storage);
    return (await store.purge([item])).photosFailed;
  };
  const gone = Object.assign(new Error("gone"), { code: "not-found" });
  expect(await purge((storage) => storage.delete.mockRejectedValueOnce(new Error("no")))).toBe(1);
  expect(await purge((storage) => storage.delete.mockRejectedValueOnce("no"))).toBe(1);
  expect(await purge((storage) => storage.delete.mockRejectedValueOnce(null))).toBe(1);
  expect(await purge((storage) => storage.head.mockRejectedValueOnce(gone))).toBe(0);
  const seen = (etag: string | null, contentType: string | null) => (storage: Fixture["storage"]) =>
    storage.head.mockResolvedValueOnce({ ...photoHead, etag, contentType });
  expect(await purge(seen(null, "image/png"))).toBe(1);
  expect(await purge(seen('"p"', null))).toBe(1);
  expect(await purge(seen('"p"', "text/html"))).toBe(1);
});

it("finds the photos of every draft in this browser, or says that it can't", () => {
  const stored = new Map<string, string>();
  const storage = () => ({
    length: stored.size,
    key: (at: number) => [...stored.keys()][at] ?? null,
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: () => {},
    removeItem: () => {},
  });
  stored.set("other", "x");
  expect(draftPhotos(storage)).toEqual(new Set());
  const draft = {
    ...{ id: "1", created: NOW.toISOString(), title: "", text: "", tags: [], location: "" },
    ...{ weather: "", images: [photo], updated: 1 },
  };
  stored.set(
    'journal:draft:1:["https://a.example/#me","https://a.example/","1"]',
    JSON.stringify(draft),
  );
  expect(draftPhotos(storage)).toEqual(new Set([photo]));
  const id = "11111111-1111-4111-8111-111111111111";
  stored.set(
    'journal:draft:1:["https://a.example/#me","https://a.example/","2"]',
    JSON.stringify({
      ...draft,
      id: "2",
      images: [],
      text: `![My sketch](${id.replace("1", "%2531")}.jpg)`,
    }),
  );
  expect(draftPhotos(storage)).toEqual(new Set([photo, id]));
  stored.set("journal:draft:1:broken", "{");
  expect(draftPhotos(storage)).toBeUndefined();
  expect(
    draftPhotos(() => {
      throw new Error("blocked");
    }),
  ).toBeUndefined();
});

it("a later move refreshes the list without expiring an entry until the next visit", async () => {
  const old = binned("first", [photo], 29);
  const { store, state, bin, storage } = fixture([old]);
  await store.load();
  vi.setSystemTime(NOW.getTime() + 2 * DAY);
  state.items.push(binned("later"));
  await store.put({ url: `${folder}later.ttl`, etag: '"1"' });
  await vi.waitFor(() =>
    expect(store.getSnapshot().items.some(({ data }) => data.text === "later")).toBe(true),
  );
  expect(store.getSnapshot().items).toContain(old);
  expect(bin.remove).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
  await store.load();
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(old);
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith(photo, { ifMatch: '"p"' });
});
