// AUTHORED-BY GPT-6.3 Astra
import { entryEntity, type JournalEntry, serializeEntry } from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BinStore, type DeletedEntry } from "../src/apps/journal/state/bin-store";
import { createBin } from "../src/lib/bin";

const root = "https://pod.example/";
const folder = `${root}journal/`;
const photo = `${folder}00000000-0000-4000-8000-000000000000.png`;
const binFolder = `${folder}.trash/`;
const bookmarks = `${root}bookmarks/`;
const secondPhoto = `${folder}10000000-0000-4000-a000-000000000000.jpg`;
const created = new Date("2026-10-05T12:00:00Z");
const day = 86_400_000;
const failure = (code: StorageError["code"]) =>
  new StorageError(code, { url: photo, method: "GET", status: code === "forbidden" ? 403 : 503 });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(images = [photo]) {
  let time = created.getTime();
  const storage: StorageClient = createMemoryStorage({ root, clock: () => time });
  const write = (url: string, data: string, contentType = "text/turtle") =>
    storage.write(url, data, { ifMatch: "*", contentType });
  const attach = (url = photo) =>
    write(url, "picture", url.endsWith(".jpg") ? "image/jpeg" : "image/png");
  const journal = async (name: string, photos: string[], text = "Words") => {
    const url = `${folder + name}.ttl`;
    const body = await serializeEntry(url, { created, text, images: photos });
    return { url, etag: (await write(url, body)).etag as string };
  };
  for (const name of ["journal", "bookmarks"])
    await storage.create(root, null, { kind: "container", name });
  await attach();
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
  const store = (active = bin) =>
    new BinStore({ open: async () => active, restored: async () => {} });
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
    bin,
    item,
    move,
    journal,
    attach,
    files,
    erase,
    advance,
    one,
    two: store(open()),
  };
}

describe("deleting journal entries leaves photos in Drive", () => {
  it("removes only the last bin copy and leaves all picture files unchanged", async () => {
    const { storage, files, erase, attach, item } = await setup([photo, photo]);
    await attach(secondPhoto);
    const remove = vi.spyOn(storage, "delete");
    expect(await erase()).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
    expect(remove).toHaveBeenCalledExactlyOnceWith(item.url, { ifMatch: item.etag });
    expect(await files()).toEqual(expect.arrayContaining([binFolder, photo, secondPhoto]));
    expect((await storage.list(binFolder)).items).toHaveLength(0);
    expect(await (await storage.read(photo)).text()).toBe("picture");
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
  it("keeps a shared photo even after deleting the last entry", async () => {
    const { move, erase, files, bin } = await setup();
    const last = await move("second", [photo]);
    expect((await erase()).deleted).toBe(1);
    expect(await files()).toContain(photo);
    expect((await erase(last)).deleted).toBe(1);
    expect((await bin.list()).items).toHaveLength(0);
    expect(await files()).toContain(photo);
  });
  it("retains a photo if its copy has no Last-Modified date", async () => {
    const { storage, erase, item, files } = await setup();
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      const result = await head(url, options);
      return url === item.url ? { ...result, lastModified: null } : result;
    });
    expect(await erase()).toMatchObject({ deleted: 1, hasPhotos: true });
    expect(await files()).toContain(photo);
  });
  it("waits through a concurrent restore and never deletes its photo from a second tab", async () => {
    const { item, two, erase, files } = await setup();
    const [_, stale] = await Promise.all([two.restore(item), erase()]);
    expect(stale).toMatchObject({ deleted: 0, missing: 1 });
    expect(await files()).toEqual(expect.arrayContaining([photo, item.original]));
  });
  it("leaves the refused entry in the bin after a partial delete", async () => {
    const { item, storage, move, files, erase } = await setup();
    const next = await move("two", []);
    vi.spyOn(storage, "delete").mockRejectedValueOnce(failure("forbidden"));
    expect(await erase(next, item)).toMatchObject({
      failed: 1,
      deleted: 1,
      hasPhotos: true,
      denied: true,
    });
    expect((await storage.list(binFolder)).items.map(({ url }) => url)).toEqual([next.url]);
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
  it("refuses to delete a stale or unversioned bin copy", async () => {
    const { item, erase, storage, files } = await setup();
    const remove = vi.spyOn(storage, "delete");
    for (const etag of ['"another-version"', "*"]) {
      expect(await erase({ ...item, etag })).toEqual({ deleted: 0, failed: 1 });
    }
    expect(remove).not.toHaveBeenCalled();
    expect((await storage.list(binFolder)).items.map(({ url }) => url)).toEqual([item.url]);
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
  it("expires only the entry after 30 days and leaves its photo intact", async () => {
    const { one, storage, item, advance } = await setup();
    advance(30);
    const remove = vi.spyOn(storage, "delete");
    await one.load();
    expect(one.getSnapshot()).toMatchObject({
      items: [],
      expiry: { deleted: 1, failed: 0, hasPhotos: true },
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith(item.url, { ifMatch: item.etag });
    expect(await (await storage.read(photo)).text()).toBe("picture");
  });
  it("keeps the photo without reading other apps on ordinary Solid storage", async () => {
    const { storage, item, erase, files } = await setup();
    const list = vi.spyOn(storage, "listAll");
    const readPhoto = vi.spyOn(storage, "read");
    const read = vi.spyOn(storage, "readRdf");
    const remove = vi.spyOn(storage, "delete");
    expect(await erase()).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
    expect(read.mock.calls.map(([url]) => url)).toEqual([item.url]);
    expect(readPhoto.mock.calls.map(([url]) => url)).not.toContain(photo);
    expect(list).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([url]) => url)).toEqual([item.url]);
    expect(await files()).toContain(photo);
  });
  it("keeps a photo for another device's restore between reading and writing", async () => {
    const { storage, item, erase, files, bin } = await setup();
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
    expect(result).toMatchObject({ deleted: 1, hasPhotos: true });
    expect(
      entryEntity.parse(item.original, (await storage.readRdf(item.original)).dataset)?.images,
    ).toEqual([photo]);
    expect(await files()).toContain(photo);
  });
  it("does not list or read the other entries in a large bin", async () => {
    const { storage, erase, journal, bin, files, item } = await setup();
    const list = vi.spyOn(bin, "list");
    for (let at = 0; at < 257; at++) await bin.put(await journal(`extra-${at}`, []));
    const read = vi.spyOn(storage, "readRdf");
    expect(await erase()).toEqual({ deleted: 1, failed: 0, hasPhotos: true });
    const documents = read.mock.calls.map(([url]) => url).filter((url) => url.endsWith(".ttl"));
    expect(documents).toEqual([item.url]);
    expect(list).not.toHaveBeenCalled();
    expect(await files()).toContain(photo);
  }, 30_000);
});
