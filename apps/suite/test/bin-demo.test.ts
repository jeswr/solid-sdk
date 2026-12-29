// AUTHORED-BY GPT-6.3 Astra
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { parseBookmark } from "@jeswr/solid-bookmark";
import { createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import {
  entryEntity,
  fromStored,
  type JournalEntry,
  type JournalStore,
} from "@jeswr/solid-journal";
import { expect, it, vi } from "vitest";
import { createLibraryStore } from "../src/apps/bookmarks/state/library-store";
import { openJournalData } from "../src/apps/journal/lib/data/store";
import { BinStore } from "../src/apps/journal/state/bin-store";
import { JournalController } from "../src/apps/journal/state/journal-controller";
import { createBin, daysLeft, podTime } from "../src/lib/bin";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { ownerOnlyContainers } from "../src/lib/private-container";
import { openPodClient } from "../src/lib/session/pod-client";
import type { PodSession } from "../src/lib/session/pod-session";

async function pod({ fresh = false, writeVersions = true } = {}) {
  const files = await buildDemoSeed(Date.now(), { calendar: false });
  const instance = createDemoPod({
    root: DEMO_ROOT,
    seed: fresh
      ? files.filter(({ path }) =>
          ["profile/card", "settings/privateTypeIndex.ttl", ".acl"].includes(path),
        )
      : files,
  });
  const session: PodSession = {
    fetch: async (input, init) => {
      const response = await instance.fetch(input, init);
      if (!writeVersions && response.ok && (init?.method === "PUT" || init?.method === "POST"))
        response.headers.delete("etag");
      return response;
    },
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: "Journal writer",
    subscribe: instance.subscribe,
    reset: async () => {},
  };
  const { storage } = await openPodClient(session);
  const options = (name: string) => ({
    storage,
    folder: `${DEMO_ROOT + name}/`,
    secure: ownerOnlyContainers(session, name).require,
    now: () => podTime(session.fetch, `${DEMO_ROOT + name}/`),
  });
  return { storage, session, options };
}

function bookmarks({ storage, session }: Awaited<ReturnType<typeof pod>>) {
  return createBookmarkRepository({
    storage,
    profile: DEMO_WEBID,
    fetch: session.fetch,
    verifyOwnerOnly: (url) => verifyPrivateDemoAccess(session, url, DEMO_WEBID),
  });
}

it("the demo pod moves, lists, restores and removes a real journal entry", async () => {
  const { storage, session, options } = await pod();
  const journal = await openJournalData(session);
  await journal.initialize();
  const data = {
    text: "These are my own words.",
    title: "Pages",
    created: new Date(),
    tags: ["two", "one"],
  };
  const entry = await journal.save(data);
  const open = () =>
    createBin({ ...options("journal"), parse: (url, dataset) => entryEntity.parse(url, dataset) });
  const first = open();
  await first.put({ url: entry.url, etag: entry.etag as string });
  expect(await journal.list()).toHaveLength(0);
  const second = open();
  const [item] = (await second.list()).items;
  if (!item) throw new Error("Missing deleted journal entry");
  expect(daysLeft(item)).toBe(30);
  expect(item.data.text).toBe(data.text);
  expect(await second.restore(item)).toBe(entry.url);
  const fresh = await journal.read(entry.url);
  expect(fresh.text).toBe(data.text);
  await second.put({ url: entry.url, etag: fresh.etag as string });
  const [copy] = (await first.list()).items;
  if (!copy) throw new Error("Missing copy");
  await first.remove(copy);
  await expect(storage.head(copy.url)).rejects.toMatchObject({ code: "not-found" });
  expect((await second.list()).items).toHaveLength(0);
});

it("the demo pod gives a bookmark back with its notes and tags", async () => {
  const demo = await pod();
  const { options } = demo;
  const repository = bookmarks(demo);
  const saved = await repository.create({
    title: "Gardens",
    url: "https://example.org/roses",
    notes: "Remember the bluebells",
    tags: ["garden"],
  });
  const open = () => createBin({ ...options("bookmarks"), parse: parseBookmark });
  await open().put({ url: saved.url, etag: saved.etag as string });
  expect((await repository.list()).items).toEqual([]);
  const [copy] = (await open().list()).items;
  if (!copy) throw new Error("Missing bookmark");
  expect(daysLeft(copy)).toBe(30);
  expect(copy.data).toEqual(saved.data);
  expect(await open().restore(copy)).toBe(saved.url);
  const [restored] = (await repository.list()).items;
  expect(restored?.data).toEqual(saved.data);
  expect((await open().list()).items).toHaveLength(0);
});

async function moveEntry(
  { options }: Awaited<ReturnType<typeof pod>>,
  journal: JournalStore,
  images: string[],
) {
  const entry = await journal.save({ created: new Date(), text: "The garden", images });
  const bin = createBin<JournalEntry>({
    ...options("journal"),
    parse: (url, graph) => {
      const data = entryEntity.parse(url, graph);
      return data && { ...fromStored(data), url, etag: null };
    },
  });
  const view = new BinStore({
    open: async () => bin,
    restored: async () => {},
  });
  await view.put({ url: entry.url, etag: entry.etag as string });
  await view.load();
  const { items } = view.getSnapshot();
  const [copy] = items;
  if (!copy) throw new Error("Missing deleted journal entry");
  return { entry, view, items, copy };
}

it("deleting a journal entry keeps both a bookmarked photo and one without a bookmark", async () => {
  const demo = await pod({ fresh: true });
  const { storage, session } = demo;
  const journal = await openJournalData(session);
  await journal.initialize();
  const attach = () =>
    journal.attach(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
  const kept = await attach();
  const other = await attach();
  await bookmarks(demo).create({ title: "First flowers", url: kept });
  const { entry, view, items, copy } = await moveEntry(demo, journal, [kept, other]);
  expect(await view.purge(items)).toEqual({
    deleted: 1,
    failed: 0,
    hasPhotos: true,
  });
  for (const url of [entry.url, copy.url])
    await expect(storage.head(url)).rejects.toMatchObject({ code: "not-found" });
  expect((await journal.photo(kept)).size).toBe(4);
  expect((await journal.photo(other)).size).toBe(4);
});

it.each([
  "link",
  "note",
])("keeps a photo when Bookmarks saves a %s during a deletion", async (kind) => {
  const demo = await pod({ fresh: true });
  const { storage, session } = demo;
  const journal = await openJournalData(session);
  await journal.initialize();
  const photo = await journal.attach(new Blob(["garden"], { type: "image/png" }));
  const repository = bookmarks(demo);
  await repository.initialize();
  const failed = vi.fn();
  const library = createLibraryStore(repository, failed, vi.fn());
  const add = (url: string) =>
    library.add([{ id: "flowers", data: { title: "First flowers", url } }]);
  if (kind === "note") await add("https://example.org/");
  const { view, items } = await moveEntry(demo, journal, [photo]);
  const note = `My [picture](${photo})`;
  const head = vi.spyOn(storage, "head");
  const saving = kind === "link" ? add(photo) : library.edit(["flowers"], { notes: note });
  const result = await view.purge(items);
  expect(head.mock.calls.map(([url]) => url)).not.toContain(photo);
  expect(await saving).toBe(true);
  expect(failed).not.toHaveBeenCalled();
  const [saved] = (await repository.list()).items;
  expect(saved?.data).toMatchObject(kind === "link" ? { url: photo } : { notes: note });
  expect(result).toMatchObject({ deleted: 1, hasPhotos: true });
  expect((await journal.photo(photo)).size).toBe(6);
});

it("both apps can move and restore a new item on a pod that only sends versions on reads", async () => {
  const demo = await pod({ fresh: true, writeVersions: false });
  const { storage, session, options } = demo;
  const failed = vi.fn();
  const journal = await openJournalData(session);
  await journal.initialize();
  const words = "A walk in the forest.";
  const entry = await journal.save({ text: words, created: new Date(), tags: ["walks"] });
  expect(entry.etag).toBeNull();
  const bin = createBin({
    ...options("journal"),
    parse: (url, dataset) => entryEntity.parse(url, dataset),
  });
  const controller = new JournalController(journal, failed, bin);
  controller.remove(entry);
  await controller.settled();
  expect(failed).not.toHaveBeenCalled();
  expect(await journal.list()).toEqual([]);
  const [item] = (await bin.list()).items;
  if (!item) throw new Error("Missing journal entry");
  expect(await bin.restore(item)).toBe(entry.url);
  expect((await journal.read(entry.url)).text).toBe(words);

  const repository = bookmarks(demo);
  const deleted = createBin({ ...options("bookmarks"), parse: parseBookmark });
  const read = vi.fn(async (url: string) => {
    const { dataset, etag } = await storage.readRdf(url, { revalidate: true });
    const data = parseBookmark(url, dataset);
    return data && { data, url, etag };
  });
  const library = createLibraryStore(repository, failed, read, deleted);
  const data = { url: "https://example.org/forest", notes: words, tags: ["walks", "trails"] };
  expect(await library.add([{ id: "local", data }])).toBe(true);
  library.remove(["local"], () => {});
  library.dispose();
  await library.settled();
  expect(failed).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledOnce();
  expect((await repository.list()).items).toEqual([]);
  const [bookmark] = (await deleted.list()).items;
  if (!bookmark) throw new Error("Missing deleted bookmark");
  expect(await deleted.restore(bookmark)).toBe(bookmark.original);
  const [restored] = (await repository.list()).items;
  expect(restored?.data).toMatchObject({ url: data.url, notes: words });
  expect(restored?.data.tags?.toSorted()).toEqual(["trails", "walks"]);
});

it("on a normal demo pod deleting the entry keeps its photo in Drive", async () => {
  const demo = await pod({ fresh: true });
  const journal = await openJournalData(demo.session);
  await journal.initialize();
  const photo = await journal.attach(new Blob(["garden"], { type: "image/png" }));
  const { entry, view, items, copy } = await moveEntry(demo, journal, [photo]);
  expect(await view.purge(items)).toEqual({
    deleted: 1,
    failed: 0,
    hasPhotos: true,
  });
  for (const url of [entry.url, copy.url])
    await expect(demo.storage.head(url)).rejects.toMatchObject({ code: "not-found" });
  expect((await journal.photo(photo)).size).toBe(6);
});

it.each([
  "add",
  "edit",
  "tag",
])("keeps the photo when a bookmark %s queues behind a slow save", async (kind) => {
  const demo = await pod({ fresh: true });
  const journal = await openJournalData(demo.session);
  await journal.initialize();
  const photo = await journal.attach(new Blob(["garden"], { type: "image/png" }));
  const repository = bookmarks(demo);
  await repository.initialize();
  const failed = vi.fn();
  const library = createLibraryStore(repository, failed, vi.fn());
  const flowers = "https://example.org/flowers";
  if (kind !== "add") await library.add([{ id: "two", data: { url: flowers } }]);
  const { view, items } = await moveEntry(demo, journal, [photo]);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const create = repository.create;
  vi.spyOn(repository, "create").mockImplementationOnce(async (data) => {
    entered.resolve();
    await resume.promise;
    return create(data);
  });
  const slow = library.add([{ id: "one", data: { url: "https://example.org/wait" } }]);
  await entered.promise;
  const notes = `[Garden](${photo.replace("-", "\\-")})`;
  const queued =
    kind === "add"
      ? library.add([{ id: "two", data: { url: photo } }])
      : kind === "edit"
        ? library.edit(["two"], { notes })
        : library.tag(["two"], [photo]);
  const expected =
    kind === "add" ? { url: photo } : kind === "edit" ? { notes } : { tags: [photo] };
  expect(library.getSnapshot().items.find(({ id }) => id === "two")?.data).toMatchObject(expected);
  const result = await view.purge(items).finally(resume.resolve);
  expect(await slow).toBe(true);
  expect(await queued).toBe(true);
  expect(failed).not.toHaveBeenCalled();
  const saved = (await repository.list()).items.find(
    ({ data }) => data.url === (kind === "add" ? photo : flowers),
  );
  expect(saved?.data).toMatchObject(expected);
  expect(result).toMatchObject({ deleted: 1, hasPhotos: true });
  expect((await journal.photo(photo)).size).toBe(6);
});
