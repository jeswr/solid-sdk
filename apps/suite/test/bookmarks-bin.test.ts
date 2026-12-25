// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { deletedWhen } from "../src/apps/bookmarks/lib/deleted";
import { createBinStore, type DeletedBookmark } from "../src/apps/bookmarks/state/bin-store";
import type { Bin } from "../src/lib/bin";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const item = (name: string, days: number): DeletedBookmark => ({
  url: `https://pod.example/bookmarks/.trash/${name}.ttl`,
  etag: '"1"',
  original: `https://pod.example/bookmarks/${name}.ttl`,
  deletedAt: ago(days),
  data: { url: `https://${name}.example/` },
});
function setup(items: DeletedBookmark[]) {
  const bin = {
    folder: "https://pod.example/bookmarks/.trash/",
    available: true,
    put: vi.fn(async () => {}),
    list: vi.fn<Bin<DeletedBookmark["data"]>["list"]>(async () => ({ items, unreadable: 0 })),
    restore: vi.fn(async (one: DeletedBookmark) => one.original),
    remove: vi.fn(async (one: DeletedBookmark) => one),
  };
  const store = createBinStore(bin);
  return { bin, store, urls: () => store.getSnapshot().items.map(({ url }) => url) };
}

it("says when an item was deleted and when it goes for good", () => {
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * DAY);
  expect(deletedWhen({ deletedAt: ago(3) }, now)).toMatch(/, deleted for good in 27 days$/);
  expect(deletedWhen({ deletedAt: ago(29) }, now)).toMatch(/, deleted for good in 1 day$/);
  expect(deletedWhen({ deletedAt: ago(30) }, now)).toMatch(/, deleted for good within a day$/);
});
it("lists the newest first and quietly removes what has expired, even if that fails", async () => {
  const [a, b, old] = [item("a", 1), item("b", 5), item("old", 31)];
  const { bin, store, urls } = setup([b, old, a]);
  bin.remove.mockRejectedValueOnce(new Error("offline"));
  const heard = vi.fn();
  const stop = store.subscribe(heard);
  await store.load();
  expect(store.getSnapshot().status).toBe("ready");
  expect(urls()).toEqual([a.url, b.url]);
  await vi.waitFor(() => expect(bin.remove).toHaveBeenCalledExactlyOnceWith(old));
  expect(urls()).toEqual([a.url, b.url]);
  expect(heard).toHaveBeenCalled();
  stop();
  heard.mockClear();
  await store.load();
  expect(heard).not.toHaveBeenCalled();
});
it("restores one at once in the list, once, and brings it back when that fails", async () => {
  const [a, b] = [item("a", 1), item("b", 2)];
  const { bin, store, urls } = setup([a, b]);
  await store.load();
  const first = store.restore(a);
  await store.restore(a);
  expect(urls()).toEqual([b.url]);
  await first;
  expect(bin.restore).toHaveBeenCalledOnce();
  bin.restore.mockRejectedValueOnce(new Error("offline"));
  await expect(store.restore(b)).rejects.toThrow("offline");
  expect(urls()).toEqual([b.url]);
});
it("deletes many for good, six at a time, and counts those left", async () => {
  const items = Array.from({ length: 20 }, (_, index) => item(`n${index}`, index));
  const { bin, store, urls } = setup(items);
  await store.load();
  let running = 0;
  let most = 0;
  bin.remove.mockImplementation(async (one) => {
    most = Math.max(most, ++running);
    await Promise.resolve();
    running--;
    if (one === items[7]) throw new Error("offline");
    return one;
  });
  expect(await store.purge(items)).toBe(1);
  expect(most).toBe(6);
  expect(urls()).toEqual([items[7]?.url]);
});
it("shows a failed listing, tries again, and ignores an older answer", async () => {
  const { bin, store, urls } = setup([item("a", 1)]);
  bin.list.mockRejectedValueOnce(new Error("offline"));
  await store.load();
  expect(store.getSnapshot().status).toBe("error");
  const again = store.load();
  expect(store.getSnapshot().status).toBe("loading");
  await again;
  expect(store.getSnapshot().status).toBe("ready");
  bin.list.mockResolvedValueOnce({ items: [], unreadable: 0 });
  bin.list.mockRejectedValueOnce(new Error("late"));
  await Promise.all([store.load(), store.load(), store.load()]);
  expect(urls()).toHaveLength(1);
});
it("reads the list again when an item left while it was being read", async () => {
  const [a, b] = [item("a", 1), item("b", 2)];
  const { bin, store, urls } = setup([a, b]);
  await store.load();
  let answer = () => {};
  bin.list.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return { items: [a, b], unreadable: 0 };
  });
  bin.list.mockResolvedValueOnce({ items: [b], unreadable: 2 });
  const loading = store.load();
  await store.restore(a);
  answer();
  await loading;
  expect(urls()).toEqual([b.url]);
  expect(store.getSnapshot().unreadable).toBe(2);
});

it("does not expire bookmarks on a partial listing or when the pod time is unknown", async () => {
  const old = item("old", 40);
  const { store, bin, urls } = setup([{ ...old, ageMs: null }]);
  bin.list.mockResolvedValueOnce({ items: [old], unreadable: 0, incomplete: true });
  await store.load();
  expect(store.getSnapshot().incomplete).toBe(true);
  await store.load();
  expect(urls()).toEqual([old.url]);
  expect(bin.remove).not.toHaveBeenCalled();
  expect(deletedWhen({ ...old, ageMs: null })).toBe("We couldn't check when this was deleted");
  expect(deletedWhen({ ...old, ageMs: DAY })).toContain("deleted for good in 29 days");
});
it("preserves the access refusal even if another member fails for a different reason", async () => {
  const items = [item("one", 1), item("two", 2)];
  const { store, bin, urls } = setup(items);
  await store.load();
  bin.remove.mockRejectedValueOnce({ status: 403 }).mockRejectedValueOnce(new Error("offline"));
  await expect(store.purge(items)).rejects.toMatchObject({ status: 403 });
  expect(urls()).toHaveLength(2);
  bin.list.mockRejectedValueOnce({ code: "forbidden" });
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ status: "forbidden", items: [] });
});
