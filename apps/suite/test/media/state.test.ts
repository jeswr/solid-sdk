// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import type {
  MediaEntry,
  MediaList,
  MediaListing,
  MediaRecord,
  MediaRepository,
} from "@jeswr/solid-media-log";
import {
  mediaRepository,
  parseLetterboxdCsv,
  parseMediaLog,
  parseNetflixCsv,
} from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { ListStore } from "../../src/apps/media/state/list-store";
import { MediaStore } from "../../src/apps/media/state/media-store";
import { noLists } from "./kit";

const entry: MediaEntry = { title: "Paper Moons", kind: "film", status: "want", rating: 1 };
const original: MediaRecord = {
  id: "https://pod.example/media/1",
  url: "https://pod.example/media/1",
  etag: '"1"',
  data: entry,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
function repository(): MediaRepository {
  return {
    load: vi.fn(async () => ({ records: [original], incomplete: false })),
    save: vi.fn(async (data, record) => ({ ...(record ?? original), etag: '"next"', data })),
    remove: vi.fn(async () => {}),
    ...noLists,
  };
}
async function ready() {
  const repo = repository();
  const store = new MediaStore(async () => repo);
  await store.load();
  return { repo, store };
}
const tick = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
describe("media intent queue", () => {
  it("loads initial, empty, incomplete and error states", async () => {
    const repo = repository();
    const store = new MediaStore(async () => repo);
    expect(store.getSnapshot().loading).toBe(true);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({
      loading: false,
      error: false,
      records: [original],
    });
    vi.mocked(repo.load).mockResolvedValueOnce({ records: [], incomplete: true });
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ records: [], incomplete: true });
    vi.mocked(repo.load).mockRejectedValueOnce(new Error("Offline"));
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loading: false, error: true });
  });
  it("paints optimistically and settles with the returned version without blocking another action", async () => {
    const { repo, store } = await ready();
    const write = deferred<MediaRecord>();
    vi.mocked(repo.save).mockReturnValueOnce(write.promise);
    const task = store.save({ ...entry, rating: 4 }, original);
    expect(store.getSnapshot()).toMatchObject({ saving: 1, records: [{ data: { rating: 4 } }] });
    write.resolve({ ...original, etag: '"2"', data: { ...entry, rating: 4 } });
    await task;
    expect(store.getSnapshot()).toMatchObject({
      saving: 0,
      records: [{ etag: '"2"', data: { rating: 4 } }],
    });
  });
  it("removes a failed older edit while preserving a newer edit to another field", async () => {
    const { repo, store } = await ready();
    const write = deferred<MediaRecord>();
    vi.mocked(repo.save).mockReturnValueOnce(write.promise);
    const first = store.save({ ...entry, rating: 2 }, original).catch(() => {});
    const visible = store.getSnapshot().records[0] as MediaRecord;
    const second = store.save({ ...visible.data, review: "Loved the ending" }, visible);
    expect(repo.save).not.toHaveBeenCalled();
    await tick();
    expect(repo.save).toHaveBeenCalledTimes(1);
    write.reject(new Error("Offline"));
    await first;
    await second;
    expect(store.getSnapshot().records[0]?.data).toMatchObject({
      rating: 1,
      review: "Loved the ending",
    });
    expect(vi.mocked(repo.save).mock.calls[1]?.[0]).toMatchObject({
      rating: 1,
      review: "Loved the ending",
    });
  });
  it("restores the confirmed baseline if two successive edits to the same field both fail", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValue(new Error("Offline"));
    const first = store.save({ ...entry, rating: 2 }, original).catch(() => {});
    const visible = store.getSnapshot().records[0] as MediaRecord;
    const second = store.save({ ...visible.data, rating: 3 }, visible).catch(() => {});
    await Promise.all([first, second]);
    expect(store.getSnapshot().records[0]?.data.rating).toBe(1);
    expect(store.getSnapshot().saving).toBe(0);
  });
  it("uses the successful predecessor's ETag and keeps the latest same-field intent", async () => {
    const { repo, store } = await ready();
    const first = store.save({ ...entry, rating: 2 }, original);
    const visible = store.getSnapshot().records[0] as MediaRecord;
    const second = store.save({ ...visible.data, rating: 3 }, visible);
    await Promise.all([first, second]);
    expect(vi.mocked(repo.save).mock.calls[1]?.[1]?.etag).toBe('"next"');
    expect(store.getSnapshot().records[0]?.data.rating).toBe(3);
  });
  it("handles optimistic additions, following edits and failed creation", async () => {
    const { repo, store } = await ready();
    const creating = deferred<MediaRecord>();
    vi.mocked(repo.save).mockReturnValueOnce(creating.promise);
    const first = store.save({ ...entry, title: "New work" });
    const added = store
      .getSnapshot()
      .records.find((record) => record.id.startsWith("new:")) as MediaRecord;
    const second = store.save({ ...added.data, review: "A review" }, added);
    creating.resolve({ ...added, url: "https://pod.example/media/2", etag: '"2"' });
    await first;
    await second;
    expect(store.getSnapshot().records.find((record) => record.id === added.id)).toMatchObject({
      data: { review: "A review" },
      url: "https://pod.example/media/2",
    });
    vi.mocked(repo.save).mockRejectedValue(new Error("Offline"));
    const failed = store.save({ ...entry, title: "Failed work" }).catch(() => {});
    const failedRecord = store
      .getSnapshot()
      .records.find((record) => record.data.title === "Failed work") as MediaRecord;
    const later = store.save({ ...failedRecord.data, rating: 5 }, failedRecord).catch(() => {});
    await failed;
    await later;
    expect(store.getSnapshot().records.some((record) => record.id === failedRecord.id)).toBe(false);
  });
  it("does not save no-op patches and validates before touching state", async () => {
    const { repo, store } = await ready();
    await store.save(entry, original);
    expect(repo.save).not.toHaveBeenCalled();
    expect(() => store.save({ ...entry, rating: 3.2 }, original)).toThrow(TypeError);
    expect(store.getSnapshot().saving).toBe(0);
  });
  it("fences stale refreshes and ignores refresh while edits are pending", async () => {
    const { repo, store } = await ready();
    const stale = deferred<MediaListing>();
    vi.mocked(repo.load).mockReturnValueOnce(stale.promise);
    const load = store.load();
    await tick();
    const write = deferred<MediaRecord>();
    vi.mocked(repo.save).mockReturnValueOnce(write.promise);
    const save = store.save({ ...entry, rating: 5 }, original);
    const calls = vi.mocked(repo.load).mock.calls.length;
    await store.load();
    expect(repo.load).toHaveBeenCalledTimes(calls);
    stale.resolve({ records: [original], incomplete: false });
    await load;
    expect(store.getSnapshot().records[0]?.data.rating).toBe(5);
    write.resolve({ ...original, data: { ...entry, rating: 5 } });
    await save;
  });
  it("only accepts the newest refresh and retains loaded items on network failure", async () => {
    const { repo, store } = await ready();
    const first = deferred<MediaListing>();
    vi.mocked(repo.load).mockReturnValueOnce(first.promise);
    const stale = store.load();
    await tick();
    vi.mocked(repo.load).mockResolvedValueOnce({
      records: [{ ...original, data: { ...entry, title: "Fresh" } }],
      incomplete: false,
    });
    await store.load();
    first.reject(new Error("Offline"));
    await stale;
    expect(store.getSnapshot()).toMatchObject({
      error: false,
      records: [{ data: { title: "Fresh" } }],
    });
    vi.mocked(repo.load).mockRejectedValueOnce(new Error("Offline"));
    await store.load();
    expect(store.getSnapshot()).toMatchObject({
      error: true,
      records: [{ data: { title: "Fresh" } }],
    });
  });
  it("notifies subscribers, supports unsubscription and drops late reads on disposal", async () => {
    const { repo, store } = await ready();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    await store.load();
    expect(listener).toHaveBeenCalledOnce();
    off();
    await store.load();
    expect(listener).toHaveBeenCalledOnce();
    const read = deferred<MediaListing>();
    vi.mocked(repo.load).mockReturnValueOnce(read.promise);
    const task = store.load();
    store.dispose();
    read.resolve({ records: [], incomplete: false });
    await task;
    expect(store.getSnapshot().records).toHaveLength(1);
  });
});
it.each([
  "forbidden",
  "unauthenticated",
] as const)("clears loaded private records on %s", async (code) => {
  const { StorageError } = await import("@jeswr/storage-client");
  const { repo, store } = await ready();
  vi.mocked(repo.load).mockRejectedValueOnce(
    new StorageError(code, { url: "https://pod.example/media/", method: "GET" }),
  );
  await store.load();
  expect(store.getSnapshot()).toMatchObject({
    records: [],
    error: true,
    failure: code === "forbidden" ? "forbidden" : "reauth",
  });
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ records: [original], error: false });
  expect(store.getSnapshot().failure).toBeUndefined();
});
it("ignores a late successful write after its account store is disposed", async () => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValueOnce(write.promise);
  const task = store.save({ ...entry, rating: 5 }, original);
  await tick();
  const snapshot = store.getSnapshot();
  const listener = vi.fn();
  store.subscribe(listener);
  store.dispose();
  write.resolve({ ...original, data: { ...entry, rating: 5 }, etag: '"late"' });
  await task;
  expect(listener).not.toHaveBeenCalled();
  expect(store.getSnapshot()).toBe(snapshot);
});

it("imports as one bounded job, checking every existing record and publishing once per batch", async () => {
  const { repo, store } = await ready();
  const existing = Array.from({ length: 1201 }, (_, i) => ({
    ...original,
    id: String(i),
    data: { ...entry, title: `Film ${i}` },
  }));
  vi.mocked(repo.load).mockResolvedValue({ records: existing, incomplete: false });
  let active = 0;
  let maximum = 0;
  vi.mocked(repo.save).mockImplementation(async (data) => {
    maximum = Math.max(maximum, ++active);
    await tick();
    --active;
    if (data.title === "New 7") throw new Error("Offline");
    return { ...original, id: data.title, data };
  });
  const listener = vi.fn();
  store.subscribe(listener);
  const entries = Array.from({ length: 13 }, (_, i) => ({ ...entry, title: `New ${i}` }));
  const job = await store.importEntries([...entries, { ...entry, title: "Film 1200" }], 2);
  expect(repo.load).toHaveBeenLastCalledWith({ complete: true, signal: expect.any(AbortSignal) });
  expect(maximum).toBe(6);
  expect(job).toMatchObject({ running: false, imported: 12, failed: 1, skipped: 3, processed: 14 });
  expect(listener).toHaveBeenCalledTimes(6); // start, optimistic additions, three batches, finish
  expect(store.getSnapshot().records).toHaveLength(13);
});
it("cancels between batches, retaining the completed batch and removing unstarted optimistic entries", async () => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValue(write.promise);
  const task = store.importEntries(
    Array.from({ length: 20 }, (_, i) => ({ ...entry, title: `Import ${i}` })),
  );
  await tick();
  expect(repo.save).toHaveBeenCalledTimes(6);
  store.cancelImport();
  write.resolve(original);
  const job = await task;
  expect(job).toMatchObject({ cancelled: true, imported: 6, processed: 6, running: false });
  expect(repo.save).toHaveBeenCalledTimes(6);
  expect(store.getSnapshot().records).toHaveLength(7);
});
it.each([
  "source-cap",
  "timeout-or-cancelled",
  "listing-failure",
  "type-index-unavailable",
])("refuses imports when sources remain unscanned: %s", async (reason) => {
  const { repo, store } = await ready();
  vi.mocked(repo.load).mockResolvedValue({
    records: [],
    incomplete: true,
    skipped: reason === "source-cap" ? [] : [{ url: "https://pod.example/source/", reason }],
  });
  expect(await store.importEntries([{ ...entry, title: "A" }])).toMatchObject({
    failed: 1,
    imported: 0,
    running: false,
    error: "incomplete-library",
  });
  expect(repo.save).not.toHaveBeenCalled();
});
it("fences refresh while importing, refuses a second job and keeps unconfirmed committed items", async () => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValueOnce(write.promise);
  const task = store.importEntries([{ ...entry, title: "A" }]);
  await tick();
  const calls = vi.mocked(repo.load).mock.calls.length;
  await store.load();
  expect(repo.load).toHaveBeenCalledTimes(calls);
  await expect(store.importEntries([entry])).rejects.toThrow(/already running/);
  write.resolve({ ...original, data: { ...entry, title: "A" }, etag: null, unconfirmed: true });
  await task;
  expect(store.getSnapshot().records.find((r) => r.data.title === "A")).toMatchObject({
    unconfirmed: true,
  });
});
it("cancels duplicate checking and drops late import updates after account disposal", async () => {
  const { repo, store } = await ready();
  const read = deferred<MediaListing>();
  vi.mocked(repo.load).mockReturnValueOnce(read.promise);
  const task = store.importEntries([entry]);
  await tick();
  const snapshot = store.getSnapshot();
  store.dispose();
  read.resolve({ records: [], incomplete: false });
  await task;
  expect(repo.save).not.toHaveBeenCalled();
  expect(store.getSnapshot()).toBe(snapshot);
});
it("reports rejected items without treating them as an unscanned library or blocking imports", async () => {
  const { repo, store } = await ready();
  const skipped = [{ url: "https://pod.example/media/bad", reason: "not-rdf" }];
  vi.mocked(repo.load).mockResolvedValue({ records: [original], incomplete: false, skipped });
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ incomplete: false, skipped });
  expect(await store.importEntries([{ ...entry, title: "A new film" }])).toMatchObject({
    imported: 1,
    failed: 0,
    skipped: 0,
  });
});
it("preserves an unconfirmed committed item when a background refresh cannot read it", async () => {
  const { repo, store } = await ready();
  vi.mocked(repo.save).mockResolvedValueOnce({
    ...original,
    data: { ...entry, rating: 5 },
    etag: null,
    unconfirmed: true,
  });
  await store.save({ ...entry, rating: 5 }, original);
  vi.mocked(repo.load).mockResolvedValueOnce({
    records: [],
    incomplete: false,
    skipped: [{ url: original.url as string, reason: "network" }],
  });
  await store.load();
  expect(store.getSnapshot().records[0]).toMatchObject({ unconfirmed: true, data: { rating: 5 } });
  expect(store.getSnapshot().incomplete).toBe(false);
  vi.mocked(repo.load).mockResolvedValueOnce({
    records: [{ ...original, data: { ...entry, rating: 5 } }],
    incomplete: false,
  });
  await store.load();
  expect(store.getSnapshot().records[0]?.unconfirmed).toBeUndefined();
});
it.each([
  "solid",
  "lws",
] as const)("imports a diary completion by updating the watchlist record conditionally (%s)", async (protocol) => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol });
  const repo = mediaRepository(
    storage,
    {
      find: async () => [],
      findAll: async () => new Map(),
      findRegistrations: async () => [],
      findAllRegistrations: async () => new Map(),
      register: async () => undefined,
      unregister: async () => {},
      listClasses: async () => [],
    },
    async () => true,
  );
  const store = new MediaStore(async () => repo);
  await store.load();
  const watchlist = parseLetterboxdCsv("Name,Year\nThe Copper Shore,2025", "want");
  if (protocol === "solid") {
    expect(await store.importEntries(watchlist.entries)).toMatchObject({ imported: 1, failed: 0 });
  } else {
    expect(await store.importEntries(watchlist.entries)).toMatchObject({ imported: 0, failed: 1 });
    const [item] = watchlist.entries;
    if (!item) throw new Error("Expected a watchlist entry");
    await repo.save(item);
    await store.load();
  }
  const record = store.getSnapshot().records[0] as MediaRecord;
  // Another client enriches the item after this store's watchlist snapshot.
  const current = await repo.save(
    {
      ...record.data,
      title: "The Copper SHORE",
      creator: "Aster Vale",
      source: "My cinema journal",
      origin: "https://example.org/films/copper-shore",
      repeatCount: 3,
      cover: "https://example.org/covers/copper-shore.jpg",
      started: "2026-11-01",
      progress: 1,
      progressUnit: "episode",
    },
    record,
  );
  const save = vi.spyOn(repo, "save");
  const write = vi.spyOn(storage, "write");
  const diary = parseLetterboxdCsv(
    "Name,Year,Watched Date,Rating,Review,Letterboxd URI\nThe Copper Shore,2025,2026-11-09,4.5,A favourite,https://letterboxd.com/film/the-copper-shore/",
  );
  expect(diary.entries[0]?.repeatCount).toBe(0);
  expect(await store.importEntries(diary.entries)).toMatchObject({
    imported: 1,
    skipped: 0,
    failed: 0,
  });
  expect(save.mock.calls[0]?.[1]).toMatchObject({ url: record.url, etag: current.etag });
  expect(write.mock.calls[0]?.[2]?.ifMatch).toBe(current.etag);
  expect(store.getSnapshot().records).toHaveLength(1);
  const updated = store.getSnapshot().records[0] as MediaRecord;
  expect(updated).toMatchObject({
    id: record.id,
    url: record.url,
    data: {
      status: "finished",
      finished: "2026-11-09",
      rating: 4.5,
      review: "A favourite",
    },
  });
  expect(updated.data).toEqual({
    ...current.data,
    status: "finished",
    finished: "2026-11-09",
    rating: 4.5,
    review: "A favourite",
    // It keeps its place by when it was last changed until now.
    added: expect.any(String),
  });
  expect(updated.etag).not.toBe(record.etag);
  expect(
    parseMediaLog(updated.url as string, (await storage.readRdf(updated.url as string)).dataset),
  ).toMatchObject(updated.data);
});
it("keeps an existing rating and review when a completion CSV omits them", async () => {
  const repo = repository();
  const existing = { ...original, data: { ...entry, review: "My earlier notes", repeatCount: 2 } };
  vi.mocked(repo.load).mockResolvedValue({ records: [existing], incomplete: false });
  const store = new MediaStore(async () => repo);
  await store.load();
  const diary = parseLetterboxdCsv("Name,Year,Watched Date\nPaper Moons,,2026-11-09");
  expect(await store.importEntries(diary.entries)).toMatchObject({ imported: 1, failed: 0 });
  expect(store.getSnapshot().records[0]?.data).toEqual({
    ...existing.data,
    status: "finished",
    finished: "2026-11-09",
  });
});
it("does not overwrite a review, private note or rating changed since the import preview", async () => {
  const { repo, store } = await ready();
  const newest = {
    ...original,
    etag: '"other"',
    data: { ...entry, rating: 4, review: "My new review", privateNote: "Keep this" },
  };
  vi.mocked(repo.load).mockResolvedValueOnce({ records: [newest], incomplete: false });
  const job = await store.importEntries([
    {
      ...entry,
      status: "finished",
      finished: "2026-01-01",
      rating: 2,
      review: "From the CSV",
      privateNote: "Old",
    },
  ]);
  expect(vi.mocked(repo.save).mock.lastCall?.[0]).toMatchObject({
    ...newest.data,
    status: "finished",
    finished: "2026-01-01",
  });
  expect(job).toMatchObject({ imported: 1, keptDetails: 1 });
});

it.each([
  "edit",
  "delete",
  "unrelated",
])("does not lend another writer's version to a queued %s during the import scan", async (action) => {
  const { repo, store } = await ready();
  const read = deferred<MediaListing>();
  vi.mocked(repo.load).mockReturnValueOnce(read.promise);
  const importing = store.importEntries([{ ...entry, status: "finished", finished: "2026-01-01" }]);
  await tick();
  const change =
    action === "delete"
      ? store.remove(original)
      : store.change(
          original.id,
          action === "edit" ? { review: "Typing here" } : { creator: "A writer" },
        );
  const settled = Promise.allSettled([change]);
  const fresh = {
    ...original,
    etag: '"other"',
    data: { ...entry, review: "From another device" },
  };
  vi.mocked(repo.load).mockResolvedValue({ records: [fresh], incomplete: false });
  read.resolve({ records: [fresh], incomplete: false });
  expect(await importing).toMatchObject({ imported: 1, failed: 0 });
  const [result] = await settled;
  expect(repo.remove).not.toHaveBeenCalled();
  expect(repo.save).toHaveBeenCalledTimes(action === "unrelated" ? 2 : 1);
  expect(result.status).toBe(action === "unrelated" ? "fulfilled" : "rejected");
  expect(store.getSnapshot().records[0]?.data).toMatchObject({
    review: "From another device",
    ...(action === "unrelated" ? { creator: "A writer" } : {}),
  });
});

it("protects an imported item with no address of its own during a scan and on Undo", async () => {
  const { repo, store } = await ready();
  const projected = { ...original, id: "https://pod.example/history#1", url: null };
  vi.mocked(repo.load).mockResolvedValueOnce({ records: [projected], incomplete: false });
  await store.load();
  const newer = { ...projected, data: { ...entry, review: "A newer review" } };
  vi.mocked(repo.load).mockResolvedValue({ records: [newer], incomplete: false });
  const importing = store.importEntries([{ ...entry, status: "finished", finished: "2026-01-01" }]);
  const write = store.change(projected.id, { review: "My review" });
  const rejected = expect(write).rejects.toMatchObject({ code: "precondition-failed" });
  expect(await importing).toMatchObject({ imported: 1 });
  await rejected;
  await expect(
    store.change(projected.id, { review: undefined }, { review: "My review" }),
  ).rejects.toMatchObject({ code: "precondition-failed" });
  expect(repo.save).toHaveBeenCalledOnce();
});

it("queues typing and deletion of a new item until the batch has given it a version", async () => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValueOnce(write.promise);
  const newData = { ...entry, title: "Other" };
  const job = store.importEntries([newData]);
  await tick();
  const added = store.getSnapshot().records.find(({ data }) => data.title === "Other");
  if (!added) throw new Error("Expected pending import");
  const edit = store.change(added.id, { review: "What I typed" });
  const removed = store.remove(added);
  const settled = Promise.allSettled([edit, removed]);
  await tick();
  const before = vi.mocked(repo.remove).mock.calls.length;
  const url = "https://pod.example/media/imported";
  write.resolve({ url, id: url, etag: '"import"', data: newData });
  expect(await job).toMatchObject({ imported: 1 });
  expect((await settled).map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
  expect(before).toBe(0);
  expect(vi.mocked(repo.save).mock.lastCall?.[1]).toMatchObject({ url, etag: '"import"' });
  expect(repo.remove).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      url,
      etag: '"next"',
      data: expect.objectContaining({ review: "What I typed" }),
    }),
  );
  expect(store.getSnapshot().records).toEqual([original]);
});

it("counts only confirmed work in a complete scan, excluding a deleted copy and a failing optimistic save", async () => {
  const { repo, store } = await ready();
  const read = deferred<MediaListing>();
  vi.mocked(repo.load).mockReturnValueOnce(read.promise);
  const added = { ...entry, title: "Brand new" };
  const importing = store.importEntries([entry, added]);
  await tick();
  const write = deferred<MediaRecord>();
  const saved = vi
    .mocked(repo.save)
    .mockImplementation(async (data, _existing, options) =>
      options?.importEntry
        ? { ...original, data, url: `${original.url}-${data.title}` }
        : write.promise,
    );
  const optimistic = store.save(added);
  const failed = optimistic.catch(() => {});
  read.resolve({ records: [], incomplete: false });
  const job = await importing;
  write.reject(new Error("not saved"));
  await failed;
  expect(job).toMatchObject({ imported: 2, skipped: 0 });
  expect(saved.mock.calls.filter(([, , opts]) => opts?.importEntry)).toHaveLength(2);
});
// Netflix doesn't say whether a series was seen to its end.
it.each([
  "want",
  "in-progress",
] as const)("doesn't finish an item that is %s because of a guess", async (status) => {
  const repo = repository();
  const mine = { ...original, data: { title: "Slow Tide", kind: "tv", status } as const };
  vi.mocked(repo.load).mockResolvedValue({ records: [mine], incomplete: false });
  const store = new MediaStore(async () => repo);
  await store.load();
  const { entries } = parseNetflixCsv(
    "Title,Date\nOther,12/20/26\nSlow Tide: Season 1: Three,11/10/26",
  );
  expect(await store.importEntries(entries)).toMatchObject({ imported: 1, skipped: 1 });
  expect(store.getSnapshot().records[0]?.data).toEqual(mine.data);
});
it("rolls back a failed optimistic completion import and retains the watchlist item", async () => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValueOnce(write.promise);
  const task = store.importEntries([
    { ...entry, status: "finished", finished: "2026-11-09", rating: 4 },
  ]);
  await tick();
  expect(store.getSnapshot().records).toHaveLength(1);
  expect(store.getSnapshot().records[0]?.data.status).toBe("finished");
  write.reject(new Error("Precondition failed"));
  expect(await task).toMatchObject({ failed: 1, imported: 0 });
  expect(store.getSnapshot().records).toEqual([original]);
});

it("claims one CSV occurrence across tabs that both scanned an empty library", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  const first = mediaRepository(storage, undefined, async () => true);
  const second = mediaRepository(storage, undefined, async () => true);
  const bothScanned = deferred<void>();
  let scans = 0;
  for (const repo of [first, second]) {
    const load = repo.load;
    vi.spyOn(repo, "load").mockImplementation(async (options) => {
      const listing = await load(options);
      if (++scans === 2) bothScanned.resolve();
      await bothScanned.promise;
      return listing;
    });
  }
  const stores = [first, second].map((repo) => new MediaStore(async () => repo));
  const [item] = parseLetterboxdCsv("Name,Year,Watched Date\nPaper Moons,2025,2026-01-02").entries;
  if (!item) throw new Error("Expected a diary row");
  const jobs = await Promise.all(stores.map((store) => store.importEntries([item])));
  expect(jobs.map((job) => job.imported).sort()).toEqual([0, 1]);
  expect(jobs.map((job) => job.skipped).sort()).toEqual([0, 1]);
  expect(jobs.map((job) => job.failed)).toEqual([0, 0]);
  const listing = await first.load();
  expect(listing.records).toHaveLength(1);
  expect(listing.records[0]?.data).toMatchObject({
    title: item.title,
    finished: item.finished,
    status: item.status,
  });
  expect(stores[0]?.getSnapshot().connectorDiscoveryUnavailable).toBe(true);
});

it("reports import destinations whose owner-only access cannot be verified", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  await storage.create(storage.root, null, { kind: "container", name: "media" });
  const repo = mediaRepository(storage, undefined, async () => false);
  const store = new MediaStore(async () => repo);
  const create = vi.spyOn(storage, "create");
  expect(await store.importEntries([entry])).toMatchObject({
    error: "owner-only",
    imported: 0,
    failed: 1,
  });
  expect(create).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])("counts a settled import item without publishing into a disposed store (already imported: %s)", async (alreadyImported) => {
  const { repo, store } = await ready();
  const write = deferred<MediaRecord>();
  vi.mocked(repo.save).mockReturnValueOnce(write.promise);
  const importing = store.importEntries([{ ...entry, title: "Claimed" }]);
  await tick();
  store.dispose();
  write.resolve({ ...original, alreadyImported });
  expect(await importing).toMatchObject({
    skipped: alreadyImported ? 1 : 0,
    imported: alreadyImported ? 0 : 1,
    cancelled: true,
  });
});

it("preserves a draft's record ID across a refresh that supplies the saved URL", async () => {
  const { repo, store } = await ready();
  const saved = {
    ...original,
    id: "https://pod.example/media/new",
    url: "https://pod.example/media/new",
  };
  vi.mocked(repo.save).mockResolvedValueOnce(saved);
  await store.save({ ...entry, title: "New work" });
  const draft = store.getSnapshot().records.find((record) => record.url === saved.url);
  if (!draft) throw new Error("Expected a saved item");
  vi.mocked(repo.load).mockResolvedValueOnce({
    records: [original, { ...saved, etag: '"fresh"' }],
    incomplete: false,
  });
  await store.load();
  await store.save({ ...draft.data, review: "A draft" }, draft);
  expect(vi.mocked(repo.save).mock.lastCall?.[1]).toMatchObject({ id: draft.id, etag: '"fresh"' });
});

it("refreshes connector records that are identified by their projected ID", async () => {
  const { repo, store } = await ready();
  const connector = { ...original, id: "connector#book", url: null, etag: null };
  vi.mocked(repo.load).mockResolvedValue({ records: [connector], incomplete: false });
  await store.load();
  await store.load();
  expect(store.getSnapshot().records).toEqual([connector]);
  const recentlyDiscovered = {
    ...connector,
    id: "connector#new",
    data: { ...entry, title: "New" },
  };
  vi.mocked(repo.load).mockResolvedValueOnce({
    records: [connector, recentlyDiscovered],
    incomplete: false,
  });
  expect(await store.importEntries([connector.data, recentlyDiscovered.data])).toMatchObject({
    skipped: 2,
    imported: 0,
    failed: 0,
  });
  expect(repo.save).not.toHaveBeenCalled();
});

it("reports an invalid row while importing the rest of the batch", async () => {
  const { repo, store } = await ready();
  const valid = { ...entry, title: "Another film", added: "2026-01-01T12:00:00.000Z" };
  expect(await store.importEntries([{ ...entry, rating: 3.2 }, valid])).toMatchObject({
    processed: 2,
    imported: 1,
    failed: 1,
  });
  expect(repo.save).toHaveBeenCalledExactlyOnceWith(valid, undefined, { importEntry: valid });
});
it("retains the projected identifier of an existing log without a local URL", async () => {
  const { repo, store } = await ready();
  const data = { ...entry, title: "Already there" };
  const projected = { id: "connector#item", data, url: null, etag: null, alreadyImported: true };
  vi.mocked(repo.save).mockResolvedValueOnce(projected);
  expect(await store.importEntries([data])).toMatchObject({ skipped: 1, imported: 0 });
  expect(store.getSnapshot().records).toContainEqual(projected);
});

it("does not count a rejected, cancelled duplicate scan as an import failure", async () => {
  const { repo, store } = await ready();
  const read = deferred<MediaListing>();
  vi.mocked(repo.load).mockReturnValueOnce(read.promise);
  const importing = store.importEntries([entry]);
  await tick();
  store.cancelImport();
  read.reject(new DOMException("Cancelled", "AbortError"));
  expect(await importing).toMatchObject({ cancelled: true, failed: 0, processed: 0, imported: 0 });
  expect(repo.save).not.toHaveBeenCalled();
});

const stale = () =>
  new StorageError("precondition-failed", { url: original.id, method: "PUT", status: 412 });
describe("changing single fields", () => {
  it("applies a change to the newest version when another device saved the item first", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValueOnce(stale());
    const latest = { ...original, etag: '"2"', data: { ...entry, creator: "Mira Ash" } };
    vi.mocked(repo.load).mockResolvedValueOnce({ records: [latest], incomplete: false });
    await store.change(original.id, { rating: 5 });
    expect(vi.mocked(repo.save).mock.lastCall).toEqual([
      { ...entry, creator: "Mira Ash", rating: 5 },
      latest,
    ]);
  });
  it("does not overwrite the same field changed elsewhere, or bring back a deleted item", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValueOnce(stale());
    vi.mocked(repo.load).mockResolvedValueOnce({
      records: [{ ...original, data: { ...entry, rating: 2 } }],
      incomplete: false,
    });
    await expect(store.change(original.id, { rating: 5 })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(store.getSnapshot().records[0]?.data.rating).toBe(2);
    vi.mocked(repo.save).mockRejectedValueOnce(stale());
    vi.mocked(repo.load).mockResolvedValueOnce({ records: [], incomplete: false });
    await expect(store.change(original.id, { rating: 5 })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(repo.save).toHaveBeenCalledTimes(2);
    await expect(store.change(original.id, { rating: 5 })).rejects.toThrow("no longer");
  });
  it("passes on other failures without trying again", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValue(new Error("Offline"));
    await expect(store.change(original.id, { rating: 5 })).rejects.toThrow("Offline");
    expect(repo.save).toHaveBeenCalledOnce();
    vi.mocked(repo.save).mockRejectedValue(
      new StorageError("forbidden", { url: original.id, method: "PUT", status: 403 }),
    );
    await expect(store.change(original.id, { rating: 5 })).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(repo.save).toHaveBeenCalledTimes(2);
  });
});
describe("deleting", () => {
  it("keeps the attempt of a save that is retried", async () => {
    const { repo, store } = await ready();
    const attempt = {};
    await store.save({ ...entry, title: "New" }, undefined, attempt);
    expect(vi.mocked(repo.save).mock.lastCall?.[2]).toEqual({ attempt });
  });
  it("hides the item at once, deletes the version last saved and puts it back where it was", async () => {
    const { repo, store } = await ready();
    const change = store.change(original.id, { rating: 5 });
    const removing = store.remove(original);
    expect(store.getSnapshot()).toMatchObject({ records: [], saving: 2 });
    await change;
    const deleted = await removing;
    expect(deleted).toMatchObject({ etag: '"next"', data: { rating: 5 } });
    expect(repo.remove).toHaveBeenCalledExactlyOnceWith(deleted);
    expect(store.getSnapshot()).toMatchObject({ records: [], saving: 0 });
    const restoring = store.restore(deleted);
    expect(store.getSnapshot().records).toMatchObject([{ id: original.id, data: { rating: 5 } }]);
    await restoring;
    expect(vi.mocked(repo.save).mock.lastCall).toEqual([
      deleted.data,
      undefined,
      { restoreUrl: original.url },
    ]);
    expect(store.getSnapshot().records).toMatchObject([{ id: original.id, url: original.url }]);
  });
  it("shows the item again when it could not be deleted", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.remove).mockRejectedValue(new Error("Offline"));
    await expect(store.remove(original)).rejects.toThrow("Offline");
    expect(store.getSnapshot().records).toEqual([original]);
  });
  it("copes with an item that is no longer loaded or never had an address", async () => {
    const { repo, store } = await ready();
    const gone = { ...original, id: "new:gone", url: null };
    expect(await store.remove(gone)).toBe(gone);
    await store.restore(gone);
    expect(vi.mocked(repo.save).mock.lastCall).toEqual([entry, undefined, {}]);
  });
});
describe("while something else is saving", () => {
  // The latest version used not to be read then, so the retry failed on the old one.
  it("settles a conflict with another edit waiting", async () => {
    const { repo, store } = await ready();
    const second = { ...original, id: `${original.id}2`, url: `${original.id}2` };
    vi.mocked(repo.load).mockResolvedValue({ records: [original, second], incomplete: false });
    await store.load();
    const latest = { ...original, etag: '"2"', data: { ...entry, creator: "Mira Ash" } };
    const waiting = deferred<MediaRecord>();
    vi.mocked(repo.save).mockRejectedValueOnce(stale()).mockReturnValueOnce(waiting.promise);
    vi.mocked(repo.load).mockResolvedValue({ records: [latest, second], incomplete: false });
    const first = store.change(original.id, { rating: 5 });
    const other = store.change(second.id, { rating: 3 });
    await tick();
    waiting.resolve({ ...second, etag: '"3"', data: { ...entry, rating: 3 } });
    await Promise.all([first, other]);
    expect(vi.mocked(repo.save).mock.lastCall).toEqual([
      { ...entry, creator: "Mira Ash", rating: 5 },
      latest,
    ]);
    expect(store.getSnapshot().records.map(({ data }) => data.rating)).toEqual([5, 3]);
  });
  it("does not take an item for deleted when it could not be read", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValue(stale());
    for (const listing of [
      { records: [], incomplete: true },
      {
        records: [],
        incomplete: false,
        skipped: [{ url: original.id, reason: "network" as const }],
      },
    ]) {
      vi.mocked(repo.load).mockResolvedValueOnce(listing);
      await expect(store.change(original.id, { rating: 5 })).rejects.toThrow("could not be read");
      expect(store.getSnapshot().records).toEqual([original]);
    }
  });
  it("reads an imported item again by its identifier, having no address of its own", async () => {
    const { repo, store } = await ready();
    const projected = { ...original, id: "https://pod.example/history#1", url: null };
    vi.mocked(repo.load).mockResolvedValue({ records: [projected], incomplete: false });
    await store.load();
    vi.mocked(repo.save).mockRejectedValueOnce(stale());
    await store.change(projected.id, { rating: 5 });
    expect(vi.mocked(repo.save).mock.lastCall).toEqual([{ ...entry, rating: 5 }, projected]);
  });
  it("stops at a disposed store, and at an item deleted in the meantime", async () => {
    const { repo, store } = await ready();
    vi.mocked(repo.save).mockRejectedValueOnce(stale());
    const change = store.change(original.id, { rating: 5 });
    const removing = store.remove(original);
    await expect(change).rejects.toMatchObject({ code: "precondition-failed" });
    await removing;
    const other = await ready();
    vi.mocked(other.repo.save).mockRejectedValue(stale());
    vi.mocked(other.repo.load).mockImplementationOnce(async () => {
      other.store.dispose();
      return { records: [], incomplete: false };
    });
    await expect(other.store.change(original.id, { rating: 5 })).rejects.toMatchObject({
      code: "precondition-failed",
    });
  });
});
it("keeps a cover that another item, an unread one or an undo may still need", async () => {
  const { repo, store } = await ready();
  const cover = "https://pod.example/media/covers/a.webp";
  const second = { ...original, id: "2", url: "https://pod.example/media/2" };
  const load = async (listing: Partial<MediaListing>, data = entry) => {
    vi.mocked(repo.load).mockResolvedValueOnce({
      records: [original, { ...second, data }],
      incomplete: false,
      ...listing,
    });
    await store.load();
  };
  await load({});
  expect(store.coverNeeded(cover, original.id)).toBe(false);
  await load({ skipped: [{ url: "https://pod.example/media/3", reason: "network" }] });
  expect(store.coverNeeded(cover, original.id)).toBe(true);
  await load({ incomplete: true });
  expect(store.coverNeeded(cover, original.id)).toBe(true);
  await load({}, { ...entry, cover });
  expect(store.coverNeeded(cover, original.id)).toBe(true);
  expect(store.coverNeeded(cover, "2")).toBe(false);
  await store.remove({ ...second, data: { ...entry, cover } });
  expect(store.coverNeeded(cover, original.id)).toBe(true);
});
it("adds each log of Media's own export that isn't there already, without a claim on its date", async () => {
  const { repo, store } = await ready();
  const again = { ...entry, status: "in-progress" as const };
  const done = { ...entry, status: "finished" as const };
  const entries = [{ ...entry }, again, done];
  await expect(store.importEntries(entries, 0, new Set(entries))).resolves.toMatchObject({
    imported: 2,
    skipped: 1,
  });
  expect(vi.mocked(repo.save).mock.calls).toEqual([
    [{ ...again, added: expect.any(String) }, undefined, undefined],
    [{ ...done, added: expect.any(String) }, undefined, undefined],
  ]);
});
it("dates what is new on the shelf, and leaves the date of the rest alone", async () => {
  const { repo, store } = await ready();
  await store.save({ ...entry, title: "New" });
  const [added] = vi.mocked(repo.save).mock.lastCall ?? [];
  expect(Math.abs(Date.now() - Date.parse(added?.added ?? ""))).toBeLessThan(60_000);
  await store.change(original.id, { rating: 4 });
  expect(vi.mocked(repo.save).mock.lastCall?.[0].added).toBeUndefined();
});
it("refuses progress past the total only when that is what is changed", async () => {
  const { repo, store } = await ready();
  const past: MediaRecord = {
    ...original,
    data: { ...entry, kind: "book", progress: 90, progressTotal: 80, progressUnit: "page" },
  };
  vi.mocked(repo.load).mockResolvedValue({ records: [past], incomplete: false });
  await store.load();
  await expect(store.change(past.id, { progress: 100 })).rejects.toThrow("past the last one");
  await store.change(past.id, { rating: 5 });
  expect(repo.save).toHaveBeenCalledTimes(1);
});
it("reads the lists with the shelf", async () => {
  const repo = repository();
  const read = vi.fn();
  const store = new MediaStore(async () => repo, { reading: () => read });
  vi.mocked(repo.load).mockResolvedValue({ records: [], incomplete: false, lists: [] });
  await store.load();
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ lists: [] }));
});

describe("one import of the shelf and its lists", () => {
  const root = "https://pod.example/media/lists/";
  const files = ["Saturday", "Sunday", "Monday"].map((title) => ({ title, items: [entry] }));
  const first: MediaList = {
    url: `${root}1`,
    etag: '"1"',
    data: { title: "SATURDAY", purpose: "collection", items: [] },
  };
  function importing() {
    const repo = repository();
    const create = vi.fn<MediaRepository["createList"]>(async (make) => {
      const url = `${root}${crypto.randomUUID()}`;
      return { url, etag: '"1"', data: make(url) };
    });
    repo.createList = create;
    const store = new MediaStore(async () => repo);
    const lists = new ListStore(async () => repo);
    const run = (entries: MediaEntry[] = []) =>
      store.importEntries(entries, 0, undefined, { files, store: lists });
    vi.mocked(repo.load).mockResolvedValue({
      records: [original],
      lists: [first],
      incomplete: false,
    });
    return { repo, store, lists, create, run };
  }
  it("checks names again and links to works first found in the full scan", async () => {
    const { lists, create, run } = importing();
    create.mockRejectedValueOnce(new Error("busy"));
    expect(await run()).toMatchObject({
      lists: { total: 3, added: 1, skipped: 1, failed: ["Sunday"] },
    });
    expect(lists.getSnapshot().lists.map(({ data }) => data.title)).toEqual(["SATURDAY", "Monday"]);
    expect(lists.getSnapshot().lists[1]?.data.items[0]?.item).toBe(`${original.url}#work`);
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("links lists to the actual work in the complete scan when its old shelf entry has changed title", async () => {
    const { repo, store, lists, run } = importing();
    await store.load();
    const actual = {
      ...original,
      id: "https://pod.example/media/actual",
      url: "https://pod.example/media/actual",
    };
    vi.mocked(repo.load).mockResolvedValueOnce({
      records: [{ ...original, data: { ...entry, title: "Private diary" } }, actual],
      lists: [first],
      incomplete: false,
    });
    expect(await run()).toMatchObject({ lists: { added: 2, skipped: 1 } });
    expect(lists.getSnapshot().lists[1]?.data.items[0]?.item).toBe(`${actual.url}#work`);
  });
  it.each([
    {},
    { lists: [], listsIncomplete: true },
    { lists: [], listsUnsupported: true },
  ])("requires the complete list of names before writing anything (%j)", async (partial) => {
    const { repo, run, create } = importing();
    vi.mocked(repo.load).mockResolvedValue({ records: [], incomplete: false, ...partial });
    expect(await run([entry])).toMatchObject({ error: "incomplete-library", failed: 1 });
    expect(repo.save).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it("reports a failed scan for just lists, and leaves no placeholders after a failed shelf write", async () => {
    const { repo, run, create } = importing();
    vi.mocked(repo.load).mockRejectedValueOnce(new Error("down"));
    expect(await run()).toMatchObject({ error: "incomplete-library", imported: 0 });
    vi.mocked(repo.save).mockRejectedValueOnce(new Error("down"));
    expect(await run([{ ...entry, title: "New" }])).toMatchObject({ failed: 1 });
    expect(create).not.toHaveBeenCalled();
  });
  it("cancels between lists and refuses overlapping jobs while a list is being saved", async () => {
    const { store, create, run } = importing();
    const saved = deferred<MediaList>();
    create.mockReturnValueOnce(saved.promise);
    const task = run();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    await expect(run()).rejects.toThrow("already running");
    expect(store.getSnapshot().importJob?.running).toBe(true);
    store.cancelImport();
    saved.resolve(first);
    expect(await task).toMatchObject({ cancelled: true, lists: { added: 1, skipped: 1 } });
    expect(create).toHaveBeenCalledOnce();
  });
});

// Entries from before the day of adding was kept jumped to the front after any change.
it("keeps when an older entry was added, as far as that is known, through a change and an undo", async () => {
  const { repo, store } = await ready();
  const modified = "2025-03-01T10:00:00.000Z";
  const old: MediaRecord = { ...original, modified };
  vi.mocked(repo.load).mockResolvedValue({ records: [old], incomplete: false });
  await store.load();
  await store.change(old.id, { rating: 5 });
  expect(vi.mocked(repo.save).mock.lastCall?.[0]).toMatchObject({ rating: 5, added: modified });
  await store.load();
  await store.restore(await store.remove(old));
  expect(vi.mocked(repo.save).mock.lastCall?.[0]).toMatchObject({ added: modified });
});
it("takes the private note and length from an import that finishes an item", async () => {
  const { repo, store } = await ready();
  const wanted: MediaRecord = {
    ...original,
    data: { title: "Tide", kind: "book", status: "want" },
  };
  vi.mocked(repo.load).mockResolvedValue({ records: [wanted], incomplete: false });
  await store.load();
  await store.importEntries([
    {
      title: "Tide",
      kind: "book",
      status: "finished",
      finished: "2026-01-02",
      privateNote: "From Sam",
      progressTotal: 200,
      progressUnit: "page",
    },
  ]);
  expect(vi.mocked(repo.save).mock.lastCall?.[0]).toMatchObject({
    status: "finished",
    privateNote: "From Sam",
    progressTotal: 200,
  });
});

it("answers with the item as it is when nothing about it was changed", async () => {
  const { repo, store } = await ready();
  expect(await store.save({ ...entry }, original)).toBe(original);
  expect(repo.save).not.toHaveBeenCalled();
});

it("saves a change to another title while a long import runs", async () => {
  // Every change used to wait for the whole import, with its dialog locked meanwhile.
  const own = { id: "https://p.example/1", url: "https://p.example/1", etag: '"1"' };
  const film = (title: string): MediaEntry => ({ title, kind: "film", status: "want" });
  let count = 0;
  const saved: string[] = [];
  const rest = deferred<void>();
  const store = new MediaStore(async () => ({
    load: async () => ({ records: [{ ...own, data: film("Mine") }], incomplete: false }),
    save: async (data: MediaEntry, record?: MediaRecord) => {
      if (data.title === "Film 59") await rest.promise;
      saved.push(data.review ? `${data.title}: ${data.review}` : data.title);
      const url = record?.url ?? `https://p.example/new${++count}`;
      return { id: url, url, etag: '"2"', data };
    },
    remove: async () => {},
    ...noLists,
  }));
  await store.load();
  const job = store.importEntries(Array.from({ length: 60 }, (_, i) => film(`Film ${i}`)));
  await vi.waitFor(() => expect(store.getSnapshot().records.length).toBeGreaterThan(60));
  const last = store.getSnapshot().records.find(({ data }) => data.title === "Film 59");
  const waiting = store.change(last?.id as string, { review: "Mine too" });
  await store.change(own.id, { review: "Good" });
  expect(store.getSnapshot().importJob?.processed).toBeLessThan(60);
  rest.resolve();
  await Promise.all([job, waiting]);
  // A title of the import itself is still saved first, and changed after.
  expect(saved.indexOf("Film 59")).toBeLessThan(saved.indexOf("Film 59: Mine too"));
  expect(count).toBe(60);
});
