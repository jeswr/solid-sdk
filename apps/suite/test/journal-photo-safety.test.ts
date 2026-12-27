// AUTHORED-BY GPT-6.3 Astra
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { entryEntity, type JournalEntry, serializeEntry } from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { Container, Resource } from "@solid/object";
import { DataFactory } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BinStore, type DeletedEntry, photosLeft } from "../src/apps/journal/state/bin-store";
import { JournalController } from "../src/apps/journal/state/journal-controller";
import { createBin } from "../src/lib/bin";
import { folder, photo, photoCleanup, photoLocks, root } from "./journal-photo-fixture";

const binFolder = `${folder}.trash/`;
const bookmarks = `${root}bookmarks/`;
const other = `${bookmarks}link.ttl`;
const secondPhoto = `${folder}10000000-0000-4000-a000-000000000000.jpg`;
const created = new Date("2026-10-05T12:00:00Z");
const day = 86_400_000;
const failure = (code: StorageError["code"]) =>
  new StorageError(code, { url: photo, method: "GET", status: code === "forbidden" ? 403 : 503 });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(images = [photo], transactional = true) {
  photoLocks();
  let time = created.getTime();
  const storage: StorageClient = createMemoryStorage({ root, clock: () => time });
  const write = (url: string, data: string, contentType = "text/turtle") =>
    storage.write(url, data, { ifMatch: "*", contentType });
  const originals = new Map<string, string | null>();
  const attach = async (url = photo) => {
    const upload = await write(url, "picture", url.endsWith(".jpg") ? "image/jpeg" : "image/png");
    if (!originals.has(url)) originals.set(url, upload.etag);
    return upload;
  };
  const cleanup = photoCleanup(storage, (url) => originals.get(url) ?? null);
  const link = async (url = "https://example.org/", notes = "") =>
    write(other, await serializeBookmark(other, { url, notes }));
  const journal = async (name: string, photos: string[], text = "Words") => {
    const url = `${folder + name}.ttl`;
    const body = await serializeEntry(url, { created, text, images: photos });
    return { url, etag: (await write(url, body)).etag as string };
  };
  const list = vi.fn(async (): Promise<JournalEntry[]> => {
    const entries: JournalEntry[] = [];
    for (const { url } of (await storage.list(folder)).items) {
      if (!url.endsWith(".ttl")) continue;
      const { dataset, etag } = await storage.readRdf(url);
      const data = entryEntity.parse(url, dataset);
      if (data) entries.push({ url, etag, ...data });
    }
    return entries;
  });
  for (const name of ["journal", "bookmarks", "inbox"])
    await storage.create(root, null, { kind: "container", name });
  await attach();
  await link();
  const open = () =>
    createBin<JournalEntry>({
      folder,
      storage,
      secure: async () => {},
      now: async () => time,
      parse: (url, dataset) => {
        const data = entryEntity.parse(url, dataset);
        return data && { url, etag: null, ...data };
      },
    });
  const bin = open();
  const inUse = vi.fn((): Set<string> | undefined => new Set());
  const readPhoto = vi.fn(async (url: string) => (await storage.read(url)).blob());
  const store = (active = bin) =>
    new BinStore({
      open: async () => ({ bin: active, storage }),
      inUse,
      store: {
        container: folder,
        list,
        photo: readPhoto,
        ...(transactional && { photoCleanup: cleanup }),
      },
      restored: async () => {},
    });
  const one = store();
  const move = async (name: string, photos: string[]) => {
    const file = await journal(name, photos);
    await bin.put(file);
    const item = (await bin.list()).items.find((item) => item.original === file.url);
    if (!item) throw new Error("Item was not moved");
    return item;
  };
  const item = await move("first", images);
  const erase = (...items: DeletedEntry[]) => one.purge(items.length ? items : [item]);
  const files = async () => (await storage.list(folder)).items.map(({ url }) => url);
  const advance = (days = 1) => {
    time += day * days;
  };
  return {
    storage,
    cleanup,
    originals,
    bin,
    item,
    move,
    list,
    readPhoto,
    link,
    journal,
    attach,
    write,
    files,
    erase,
    advance,
    inUse,
    one,
    two: store(open()),
  };
}

describe("irreversible photo deletion", () => {
  it("removes the last privately held copy and only its own photos, once per file", async () => {
    const { storage, files, erase, attach, item } = await setup([photo, photo]);
    await attach(secondPhoto);
    const remove = vi.spyOn(storage, "delete");
    expect(await erase()).toEqual({ deleted: 1, failed: 0, photosKept: 0, photosFailed: 0 });
    expect(remove.mock.calls.map(([url]) => url)).toEqual([item.url, photo]);
    expect(await files()).toEqual([binFolder, secondPhoto]);
    expect((await storage.list(binFolder)).items).toHaveLength(0);
  });
  it("does not trust a picture invented by a stale tab, an unknown filename or another folder", async () => {
    const { erase, item, files, attach } = await setup([
      `${folder}other-app.png`,
      `${bookmarks}cover.png`,
      `${folder}.acl`,
      `${photo}?`,
      `${photo}#`,
    ]);
    await attach(`${folder}other-app.png`);
    await attach(`${bookmarks}cover.png`);
    expect((await erase({ ...item, data: { ...item.data, images: [photo] } })).deleted).toBe(1);
    expect(await files()).toEqual(expect.arrayContaining([photo, `${folder}other-app.png`]));
  });
  it("keeps a photo used by an active entry, including fragments and Markdown", async () => {
    const { journal, erase, files, attach } = await setup([photo, secondPhoto]);
    await attach(secondPhoto);
    await journal("second", [`${photo}#xywh=0,0,1,1`], `[picture](${secondPhoto})`);
    expect((await erase()).deleted).toBe(1);
    expect(await files()).toContain(photo);
    expect(await files()).toContain(secondPhoto);
  });
  it("sees a second tab waiting to save a link while a photo is being checked", async () => {
    const { readPhoto, storage, list, erase, journal, files } = await setup();
    const failed = vi.fn();
    const tab = new JournalController(
      {
        container: folder,
        list,
        photo: readPhoto,
        save: async (data) => ({ ...data, ...(await journal("new", [], data.text)) }),
        initialize: vi.fn(),
        register: vi.fn(),
        makePrivate: vi.fn(),
        read: vi.fn(),
        remove: vi.fn(),
        attach: vi.fn(),
      },
      failed,
    );
    const text = `[A view of the water](${photo}#xywh=5,10,30,50)`;
    readPhoto.mockImplementationOnce(async (url) => {
      tab.save({ created, text });
      return (await storage.read(url)).blob();
    });
    const result = await erase();
    await tab.settled();
    expect(failed).not.toHaveBeenCalled();
    expect((await list())[0]?.text).toBe(text);
    expect(result).toMatchObject({ deleted: 1, photosKept: 1 });
    expect(await files()).toContain(photo);
  });
  it("keeps photos if a browser can't say which changes are waiting", async () => {
    const { erase, files } = await setup();
    vi.spyOn(navigator.locks, "query").mockResolvedValueOnce({});
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps a photo also used in another bin record, then deletes it with the last one", async () => {
    const { move, erase, files } = await setup();
    const last = await move("second", [photo]);
    await erase();
    expect(await files()).toContain(photo);
    await erase(last);
    expect(await files()).not.toContain(photo);
  });
  it.each([
    "bookmark",
    "escaped",
    "text",
  ] as const)("finds another app's reference in %s", async (kind) => {
    const { erase, files, link } = await setup();
    if (kind === "text") await link(undefined, `![picture](${photo})`);
    else await link(kind === "escaped" ? photo.replace("0000", "%30000") : photo);
    expect(await erase()).toMatchObject({ deleted: 1, photosKept: 0, photosFailed: 0 });
    expect(await files()).toContain(photo);
  });
  it("doesn't remove the other app's newer picture at a reused address", async () => {
    const { erase, files, advance, attach } = await setup();
    advance();
    await attach();
    await erase();
    expect(await files()).toContain(photo);
  });
  it("checks the copy's real date before trusting a later date from a tab", async () => {
    const { erase, files, advance, attach, item } = await setup();
    advance();
    await attach();
    const future = new Date(created.getTime() + 2 * day);
    expect((await erase({ ...item, storedAt: future })).deleted).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("retains a photo if its copy has no Last-Modified date", async () => {
    const { storage, erase, item, files } = await setup();
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      const result = await head(url, options);
      return url === item.url ? { ...result, lastModified: null } : result;
    });
    expect(await erase()).toMatchObject({ deleted: 1, photosKept: 1 });
    expect(await files()).toContain(photo);
  });
  it("waits through a concurrent restore and never deletes its photo from a second tab", async () => {
    const { item, two, erase, files } = await setup();
    const [_, stale] = await Promise.all([two.restore(item), erase()]);
    expect(stale).toMatchObject({ deleted: 0, missing: 1 });
    expect(await files()).toEqual(expect.arrayContaining([photo, item.original]));
  });
  it("doesn't purge shared photos after another requested deletion failed", async () => {
    const { item, storage, move, files, erase } = await setup();
    const next = await move("two", []);
    vi.spyOn(storage, "delete").mockRejectedValueOnce(failure("forbidden"));
    expect(await erase(next, item)).toMatchObject({
      failed: 1,
      deleted: 1,
      photosKept: 1,
      denied: true,
    });
    expect(await files()).toContain(photo);
  });
  it("doesn't act on a deleted record when its DELETE answer was lost", async () => {
    const { storage, erase, files } = await setup();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      await remove(...args);
      throw failure("network");
    });
    expect(await erase()).toMatchObject({ deleted: 0, missing: 1 });
    expect(await files()).toContain(photo);
  });
  it("recognises a completed photo DELETE with a lost answer, without retrying", async () => {
    const { storage, erase, files } = await setup();
    const remove = storage.delete;
    const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      await remove(url, options);
      if (url === photo) throw failure("network");
    });
    expect(await erase()).toMatchObject({ deleted: 1, photosKept: 0, photosFailed: 0 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await files()).not.toContain(photo);
  });
  it("never retries a conditional delete after the picture changed", async () => {
    const { storage, erase, files, attach } = await setup();
    const remove = storage.delete;
    const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      if (url === photo) await attach();
      await remove(url, options);
    });
    expect(await erase()).toMatchObject({ deleted: 1, photosFailed: 1 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await files()).toContain(photo);
  });
  it("refuses a changed photo even when the last modified time is the same", async () => {
    const { storage, erase, files, attach } = await setup();
    const head = storage.head;
    let visits = 0;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      if (url === photo && ++visits === 2) await attach();
      return head(url, options);
    });
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
});

describe("uncertain reads keep photos", () => {
  it.each([
    "forbidden",
    "server",
    "not-found",
  ] as const)("keeps on a %s reading the picture despite a successful HEAD", async (code) => {
    const { readPhoto, erase, files } = await setup();
    readPhoto.mockRejectedValueOnce(failure(code));
    expect((await erase()).photosKept).toBe(1);
    expect(readPhoto).toHaveBeenCalledExactlyOnceWith(photo);
    expect(await files()).toContain(photo);
  });
  it("checks sibling files even when their names look like photos", async () => {
    const { write, erase, files } = await setup();
    await write(secondPhoto, await serializeBookmark(secondPhoto, { url: photo }));
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("requires a server time for a copy before deleting its photos", async () => {
    const { erase, item, files } = await setup();
    const { storedAt: _time, ...unknown } = item;
    expect((await erase(unknown)).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("clears the entries and reports access denied when the bin becomes unreadable", async () => {
    const { bin, one } = await setup();
    await one.load();
    expect(one.getSnapshot().items).toHaveLength(1);
    vi.spyOn(bin, "list").mockRejectedValueOnce({ status: 403 });
    await one.load();
    expect(one.getSnapshot()).toMatchObject({ status: "forbidden", items: [] });
    await one.load();
    expect(one.getSnapshot().items).toHaveLength(1);
  });
  it.each([
    "read",
    "delete",
    "check",
    "offline",
  ] as const)("reports the failure during the %s of the photo", async (step) => {
    const { storage, erase, files } = await setup();
    const head = storage.head;
    const remove = storage.delete;
    let deleted = false;
    vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      if (url !== photo) return remove(url, options);
      deleted = true;
      throw failure(step === "delete" ? "forbidden" : "network");
    });
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      if (url === photo && (step === "read" || (deleted && step === "check")))
        throw failure("forbidden");
      if (url === photo && deleted && step === "offline") throw failure("network");
      return head(url, options);
    });
    const result = await erase();
    expect(result.denied).toBe(step === "offline" ? undefined : true);
    expect(result.photosFailed).toBe(step === "read" ? 0 : 1);
    expect(await files()).toContain(photo);
  });
  it("accepts a 404 deleting an attachment already removed elsewhere", async () => {
    const { storage, erase, files } = await setup();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      await remove(url, options);
      if (url === photo) throw failure("not-found");
    });
    expect(await erase()).toMatchObject({ photosFailed: 0, photosKept: 0 });
    expect(await files()).not.toContain(photo);
  });
  it.each([photo, binFolder])("keeps on a raw list that omits %s", async (id) => {
    const { storage, erase, files } = await setup();
    const read = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      const value = await read(url, options);
      if (url === folder)
        new Container(url, value.dataset, DataFactory).contains.delete(
          new Resource(id, value.dataset, DataFactory),
        );
      return value;
    });
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it.each([
    "forbidden",
    "server",
    "network",
    "not-found",
  ] as const)("keeps on %s reading another app", async (code) => {
    const { storage, erase, files } = await setup();
    const read = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      if (url === other) throw failure(code);
      return read(url, options);
    });
    const result = await erase();
    expect(result).toMatchObject({ deleted: 1, photosKept: 1 });
    expect(result.denied).toBe(code === "forbidden" ? true : undefined);
    expect(await files()).toContain(photo);
  });
  it.each([
    "truncated",
    "repeated",
    "wrong kind",
    "not found",
    "503",
    "omitted",
  ] as const)("keeps on a %s listing", async (problem) => {
    const { storage, erase, files } = await setup();
    const all = storage.listAll;
    vi.spyOn(storage, "listAll").mockImplementation(async function* (url, options) {
      if (url !== folder) return yield* all(url, options);
      expect(options).toMatchObject({ revalidate: true, maxBytes: 4_000_000 });
      for await (const entry of all(url, options)) {
        if (problem === "omitted" && entry.url === photo) continue;
        yield problem === "wrong kind" ? { ...entry, kind: "resource" as const } : entry;
        if (problem === "truncated") return;
        if (problem === "repeated") yield entry;
        if (problem === "not found") throw failure("not-found");
        if (problem === "503") throw failure("server");
      }
    });
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps on a partial listing of deleted items, even before the journal is read", async () => {
    const { erase, files, bin } = await setup();
    vi.spyOn(bin, "list").mockResolvedValueOnce({ items: [], unreadable: 0, incomplete: true });
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps on a partial listing during automatic expiry without hiding the entry", async () => {
    const { one, files, storage, advance } = await setup();
    await storage.create(binFolder, null, { kind: "container", name: "new" });
    advance(31);
    await one.load();
    expect(one.getSnapshot()).toMatchObject({
      incomplete: true,
      items: [{ data: { text: "Words" } }],
    });
    expect(await files()).toContain(photo);
  });
  it("keeps when an app changes another document during the check", async () => {
    const { storage, link, erase, files } = await setup();
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      if (url === other) await link(photo);
      return head(url, options);
    });
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps on an empty or missed .ttl, even when the SDK listing succeeds", async () => {
    const { write, erase, files } = await setup();
    await write(`${folder}empty.ttl`, "");
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps when the journal listing names a file missing from the pod", async () => {
    const { list, erase, files } = await setup();
    list.mockResolvedValueOnce([{ url: `${folder}gone.ttl`, etag: '"a"', created, text: "Other" }]);
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("does not assume files from another app are safe to ignore", async () => {
    const { write, erase, files } = await setup();
    await write(`${root}scratch`, "See the photo", "text/plain");
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("accepts neither a changed entry nor one with no validator", async () => {
    const { list, journal, erase, files } = await setup();
    const active = await journal("elsewhere", []);
    list.mockResolvedValueOnce([{ url: active.url, etag: null, created, text: "Other" }]);
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it.each([
    `${folder}nested/`,
    `${root}%252Ehidden/`,
    "https://elsewhere.example/",
    `${root}.acl`,
  ])("never visits a suspect child %s", async (id) => {
    const { storage, erase, files } = await setup();
    const read = storage.readRdf;
    const spy = vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      const value = await read(url, options);
      if (url === (id.startsWith(folder) ? folder : root))
        new Container(url, value.dataset, DataFactory).contains.add(
          new Resource(id, value.dataset, DataFactory),
        );
      return value;
    });
    expect((await erase()).photosKept).toBe(1);
    expect(spy.mock.calls.map(([url]) => url)).not.toContain(id);
    expect(await files()).toContain(photo);
  });
  it("bounds the number of requests even on a very large pod", async () => {
    const { storage, erase, files } = await setup();
    const read = storage.readRdf;
    const spy = vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      const value = await read(url, options);
      if (url === root) {
        const container = new Container(url, value.dataset, DataFactory);
        for (let n = 0; n < 300; n++)
          container.contains.add(new Resource(`${root + n}.ttl`, value.dataset, DataFactory));
      }
      return value;
    });
    expect((await erase()).photosKept).toBe(1);
    expect(spy.mock.calls.length).toBeLessThan(10);
    expect(await files()).toContain(photo);
  });
  it("keeps when the device cannot coordinate its tabs or read drafts", async () => {
    const { erase, files } = await setup();
    vi.stubGlobal("navigator", {});
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("keeps when drafts become unreadable between checks", async () => {
    const { erase, files, inUse } = await setup();
    inUse.mockReturnValueOnce(new Set()).mockReturnValueOnce(undefined);
    expect((await erase()).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
});

describe("the pod must be able to prove that a photo can be released", () => {
  it("keeps the photo without reading other apps on ordinary Solid storage", async () => {
    const { storage, item, erase, files, readPhoto } = await setup([photo], false);
    const read = vi.spyOn(storage, "readRdf");
    const remove = vi.spyOn(storage, "delete");
    expect(await erase()).toEqual({ deleted: 1, failed: 0, photosKept: 1, photosFailed: 0 });
    expect(read.mock.calls.map(([url]) => url)).toEqual([item.url]);
    expect(readPhoto).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([url]) => url)).toEqual([item.url]);
    expect(await files()).toContain(photo);
  });
  it.each([
    null,
    'W/"1"',
  ])("keeps a photo without a strong upload receipt (%s)", async (version) => {
    const { originals, files, erase, cleanup } = await setup();
    originals.set(photo, version);
    expect((await erase()).photosKept).toBe(1);
    expect(cleanup.deleteIfUnused).not.toHaveBeenCalled();
    expect(await files()).toContain(photo);
  });
  it("keeps a replacement uploaded 300 ms after the move, within the same HTTP second", async () => {
    const { storage, erase, files, write, advance, originals, cleanup } = await setup();
    advance(300 / day);
    const replacement = await write(photo, "New picture", "image/png");
    expect(replacement.etag).not.toBe(originals.get(photo));
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      const result = await head(url, options);
      return {
        ...result,
        lastModified: result.lastModified && new Date(result.lastModified.toUTCString()),
      };
    });
    expect((await erase()).photosKept).toBe(1);
    expect(cleanup.deleteIfUnused).not.toHaveBeenCalled();
    expect(await files()).toContain(photo);
  });
  it("does not adopt a replacement made before the move either", async () => {
    const { storage, write, advance, move, erase, files, item } = await setup();
    await storage.delete(item.url, { ifMatch: item.etag });
    advance();
    await write(photo, "Replacement", "image/png");
    advance();
    const next = await move("other", [photo]);
    expect((await erase(next)).photosKept).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("honours a server refusal when another device adds a link after the last version check", async () => {
    const { storage, link, cleanup, originals, files, erase } = await setup();
    const all = storage.listAll;
    const head = vi.spyOn(storage, "head");
    let added = false;
    vi.spyOn(storage, "listAll").mockImplementation(async function* (url, options) {
      if (url === bookmarks && head.mock.calls.some(([name]) => name === other)) {
        await link(photo);
        added = true;
      }
      yield* all(url, options);
    });
    cleanup.deleteIfUnused.mockImplementationOnce(async () => !added);
    expect((await erase()).deleted).toBe(1);
    expect(added).toBe(true);
    expect(cleanup.deleteIfUnused).toHaveBeenCalledExactlyOnceWith(photo, originals.get(photo));
    expect(await files()).toContain(photo);
  });
  it("keeps a photo for another device's restore between reading and writing", async () => {
    const { storage, item, erase, files, bin } = await setup([photo], false);
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const create = storage.create;
    vi.spyOn(storage, "create").mockImplementation(async (parent, body, options) => {
      if (options?.exactUrl === item.original) {
        writing.resolve();
        await resume.promise;
      }
      return create(parent, body, options);
    });
    vi.stubGlobal("navigator", {});
    const restoring = bin.restore(item);
    await writing.promise;
    vi.unstubAllGlobals();
    const result = await erase();
    resume.resolve();
    expect(await restoring).toBe(item.original);
    expect(result).toMatchObject({ deleted: 1, photosKept: 1 });
    expect(
      entryEntity.parse(item.original, (await storage.readRdf(item.original)).dataset)?.images,
    ).toEqual([photo]);
    expect(await files()).toContain(photo);
  });
  it.each([
    "\\-",
    "&#45;",
    "&#x2D;",
  ])("finds %s in the destination of an active Markdown link", async (escaped) => {
    const { journal, erase, files } = await setup();
    await journal("second", [], `[The coast](${photo.replace("-", escaped)})`);
    expect((await erase()).deleted).toBe(1);
    expect(await files()).toContain(photo);
  });
  it("reports an unknown result after losing the reply and the confirmation", async () => {
    const { storage, erase, files, cleanup } = await setup();
    cleanup.deleteIfUnused.mockImplementationOnce(async (url, ifMatch) => {
      await storage.delete(url, { ifMatch });
      vi.spyOn(storage, "head").mockRejectedValueOnce(failure("network"));
      throw failure("network");
    });
    const result = await erase();
    expect(result.photosFailed).toBe(1);
    expect(photosLeft(result)).toBe("We couldn't confirm whether 1 photo was deleted.");
    expect(cleanup.deleteIfUnused).toHaveBeenCalledOnce();
    expect(await files()).not.toContain(photo);
  });
  it("counts a large bin before reading any of its other entries", async () => {
    const { storage, erase, journal, bin, files, item, list } = await setup();
    for (let at = 0; at < 257; at++) await bin.put(await journal(`extra-${at}`, []));
    const read = vi.spyOn(storage, "readRdf");
    expect((await erase()).photosKept).toBe(1);
    const documents = read.mock.calls.map(([url]) => url).filter((url) => url.endsWith(".ttl"));
    expect(documents).toEqual([item.url]);
    expect(list).not.toHaveBeenCalled();
    expect(await files()).toContain(photo);
  }, 30_000);
});
