// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { JournalEntry } from "@jeswr/solid-journal";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BinStore, type DeletedEntry, deletedWhen } from "../src/apps/journal/state/bin-store";
import type { Bin } from "../src/lib/bin";

const folder = "https://pod.example/journal/";
const photo = `${folder}00000000-0000-4000-8000-000000000000.png`;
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
  data: entry(name, images),
});
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});
function fixture(items: DeletedEntry[] = []) {
  const state = { items, unreadable: 0 };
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
      state.items = state.items.filter(({ url }) => url !== item.url);
      return item;
    }),
  } satisfies Bin<JournalEntry>;
  const open = vi.fn(async () => bin);
  const restored = vi.fn(async () => {});
  const store = new BinStore({ open, restored });
  return { store, state, bin, open, restored };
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
  const old = binned("old", [photo], 30);
  const { store, bin } = fixture([binned("new"), old]);
  await store.load();
  expect(store.getSnapshot().items.map(({ data }) => data.text)).toEqual(["new"]);
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(old);
  expect(store.getSnapshot().expiry).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
});
it("reports a refused expiry, keeps the photo and tries the same copy again on refresh", async () => {
  const old = binned("old", [photo], 30);
  const { store, bin } = fixture([old]);
  bin.remove.mockRejectedValueOnce({ status: 403 });
  await store.load();
  expect(store.getSnapshot().expiry).toMatchObject({ denied: true, failed: 1 });
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(old);
  await store.load();
  expect(store.getSnapshot().expiry).toMatchObject({ deleted: 1, failed: 0 });
  expect(bin.remove).toHaveBeenCalledTimes(2);
  expect(store.getSnapshot().expiry).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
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

it("deletes just the selected copies and reports photos only on a confirmed delete", async () => {
  const item = binned("one", [photo, photo]);
  const other = binned("two");
  const { store, bin } = fixture([item, other]);
  await store.load();
  expect(await store.purge([item])).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(item);
  expect(store.getSnapshot().items).toEqual([other]);
  expect(await store.purge([other])).toEqual({ deleted: 1, failed: 0 });
  expect(store.getSnapshot().items).toEqual([]);
  expect(bin.list).toHaveBeenCalledOnce();
});

it("doesn't expire any entries while a bin document is unreadable", async () => {
  const old = binned("old", [photo], 31);
  const { store, bin, state } = fixture([old]);
  state.unreadable = 1;
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ items: [old], unreadable: 1 });
  expect(bin.remove).not.toHaveBeenCalled();
});

it("leaves everything of an entry that couldn't be deleted", async () => {
  const one = binned("one", [photo]);
  const two = binned("two", [photo]);
  const { store, bin } = fixture([one, two]);
  await store.load();
  bin.remove.mockRejectedValueOnce(new Error("offline"));
  // The first still uses the photo they share.
  expect(await store.purge([one, two])).toMatchObject({ deleted: 1, failed: 1, hasPhotos: true });
  expect(store.getSnapshot().items).toEqual([one]);
});

it("a later move refreshes the list without expiring an entry until the next visit", async () => {
  const old = binned("first", [photo], 29);
  const { store, state, bin } = fixture([old]);
  await store.load();
  vi.setSystemTime(NOW.getTime() + 2 * DAY);
  state.items.push(binned("later"));
  await store.put({ url: `${folder}later.ttl`, etag: '"1"' });
  await vi.waitFor(() =>
    expect(store.getSnapshot().items.some(({ data }) => data.text === "later")).toBe(true),
  );
  expect(store.getSnapshot().items).toContain(old);
  expect(bin.remove).not.toHaveBeenCalled();
  await store.load();
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(old);
  expect(store.getSnapshot().expiry).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
});
