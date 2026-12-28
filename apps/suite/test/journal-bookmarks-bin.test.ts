// AUTHORED-BY GPT-6.3 Astra
import { parseBookmark, serializeBookmark } from "@jeswr/solid-bookmark";
import { entryEntity, serializeEntry } from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import { createBin } from "../src/lib/bin";
import { TRASH_ENTITY, TrashRecord } from "../src/lib/trash-record";

const root = "https://pod.example/";
const created = new Date("2026-12-25T08:30:00Z");
const photo = `${root}journal/sea.png`;
const words = "Swallows above the water";

/** Give identical bytes the same strong ETag, even after deleting and recreating a file. */
function contentVersions(): StorageClient {
  const pod = createMemoryStorage({ root });
  const versions = new Map<string, string>();
  const tag = async <T extends { url: string }>(result: T) => {
    const text = await (await pod.read(result.url)).text();
    const etag = versions.get(text) ?? `"content-${versions.size}"`;
    versions.set(text, etag);
    return { ...result, etag };
  };
  const match = async (url: string, ifMatch: string | undefined, method: "DELETE" | "PUT") => {
    const current = await pod.head(url);
    if ((await tag(current)).etag !== ifMatch)
      throw new StorageError("precondition-failed", { method, url, status: 412 });
    return current.etag as string;
  };
  return {
    ...pod,
    head: async (...args) => tag(await pod.head(...args)),
    readRdf: async (...args) => tag(await pod.readRdf(...args)),
    create: async (...args) => tag(await pod.create(...args)),
    writeRdf: async (url, graph, options) =>
      tag(await pod.writeRdf(url, graph, { ifMatch: await match(url, options.ifMatch, "PUT") })),
    delete: async (url, options) =>
      pod.delete(url, { ifMatch: await match(url, options?.ifMatch, "DELETE") }),
  };
}

async function setup(app: "journal" | "bookmarks") {
  const storage = contentVersions();
  const folder = `${root}${app}/`;
  const url = `${folder}one.ttl`;
  await storage.create(root, null, { name: app, kind: "container" });
  const body =
    app === "journal"
      ? await serializeEntry(url, { text: words, images: [photo], created })
      : await serializeBookmark(url, { url: photo, notes: words, tags: ["sea"], created });
  await storage.create(folder, body, { exactUrl: url, contentType: "text/turtle" });
  const open = () =>
    createBin({
      storage,
      folder,
      secure: async () => {},
      parse: (address, graph) =>
        app === "journal" ? entryEntity.parse(address, graph) : parseBookmark(address, graph),
    });
  const copy = async () => {
    const { items, unreadable } = await open().list();
    expect(unreadable).toBe(0);
    expect(items).toHaveLength(1);
    if (!items[0]) throw new Error("Missing backup");
    return items[0];
  };
  const move = async () => open().put({ url, etag: (await storage.head(url)).etag as string });
  // The restored serialisation is the one a later restore will reproduce byte for byte.
  await move();
  expect(await open().restore(await copy())).toBe(url);
  const delayDelete = (target: string) => {
    const remove = storage.delete;
    let finish!: () => Promise<void>;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (address, options) => {
      expect(address).toBe(target);
      finish = () => remove(address, options);
      throw new StorageError("server", { url: target, method: "DELETE", status: 504 });
    });
    return async () => {
      try {
        await finish();
      } catch (error) {
        expect(error).toMatchObject({
          code: expect.stringMatching(/^(not-found|precondition-failed)$/),
        });
      }
    };
  };
  return { storage, url, open, copy, move, delayDelete };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  "journal",
  "bookmarks",
] as const)("%s survives the first DELETE arriving after a retry and restore in other tabs", async (app) => {
  const { storage, url, open, copy, move, delayDelete } = await setup(app);
  const finish = delayDelete(url);
  await expect(move()).rejects.toMatchObject({ status: 504 });
  const first = await copy();
  await move();
  const next = await copy();
  expect(next.url).toBe(first.url);
  const create = vi.spyOn(storage, "create");
  const restored = await open().restore(next);
  await finish();
  const { dataset } = await storage.readRdf(restored);
  if (app === "journal")
    expect(entryEntity.parse(restored, dataset)).toMatchObject({ text: words, images: [photo] });
  else
    expect(parseBookmark(restored, dataset)).toMatchObject({
      url: photo,
      notes: words,
      tags: ["sea"],
    });
  expect(create.mock.calls.map(([, , options]) => options?.exactUrl)).toEqual([restored]);
  expect(restored).not.toBe(url);
  expect((await open().list()).items).toEqual([]);
});

it("a delayed bin DELETE cannot remove the next backup made at the same time", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: created });
  const { open, copy, move, delayDelete } = await setup("journal");
  await move();
  const item = await copy();
  const finish = delayDelete(item.url);
  await expect(open().remove(item)).rejects.toMatchObject({ status: 504 });
  await open().restore(item);
  await move();
  await finish();
  expect((await copy()).data).toMatchObject({ text: words });
});

it("an interrupted restore after a retry reuses the verified new address", async () => {
  const { storage, url, open, copy, move, delayDelete } = await setup("journal");
  const finish = delayDelete(url);
  await expect(move()).rejects.toMatchObject({ status: 504 });
  await move();
  const item = await copy();
  vi.mocked(storage.delete).mockRejectedValueOnce(
    new StorageError("forbidden", { url: item.url, method: "DELETE", status: 403 }),
  );
  const restored = await open().restore(item);
  await finish();
  const create = vi.spyOn(storage, "create");
  expect(await open().restore(await copy())).toBe(restored);
  expect(create).not.toHaveBeenCalled();
  expect(entryEntity.parse(restored, (await storage.readRdf(restored)).dataset)?.text).toBe(words);
  expect((await open().list()).items).toEqual([]);
});

it.each([false, true])("protects a legacy backup with extra metadata set to %s", async (extra) => {
  const { storage, url, open, copy, move, delayDelete } = await setup("journal");
  const finish = delayDelete(url);
  await expect(move()).rejects.toMatchObject({ status: 504 });
  await move();
  const item = await copy();
  const graph = entryEntity.build(url, { text: words, images: [photo], created });
  const legacy = new TrashRecord(item.url, graph, DataFactory);
  legacy.types.add(TRASH_ENTITY);
  legacy.originalDocument = url;
  legacy.deletedAt = created;
  if (extra) legacy.deletedBy = `${root}profile/card#me`;
  await storage.writeRdf(item.url, graph, { ifMatch: item.etag });
  if (extra) {
    expect(await open().list()).toEqual({ items: [], unreadable: 1 });
    await finish();
    expect(entryEntity.parse(url, (await storage.readRdf(item.url)).dataset)?.text).toBe(words);
    return;
  }
  const restored = await open().restore(await copy());
  await finish();
  expect(restored).not.toBe(url);
  expect(entryEntity.parse(restored, (await storage.readRdf(restored)).dataset)?.images).toEqual([
    photo,
  ]);
});

it("keeps the original when the copy would contain ambiguous provenance", async () => {
  const { storage, url, open, copy, move } = await setup("journal");
  await move();
  const item = await copy();
  await open().restore(item);
  // A valid entry may itself carry statements about the address chosen for its copy.
  const original = await storage.readRdf(url);
  new TrashRecord(item.url, original.dataset, DataFactory).deletedBy = `${root}profile/card#me`;
  vi.spyOn(storage, "readRdf").mockResolvedValueOnce(original);
  await expect(move()).rejects.toThrow();
  expect(entryEntity.parse(url, (await storage.readRdf(url)).dataset)?.text).toBe(words);
});

it("a restore begun before another device retries cannot put the first version back", async () => {
  vi.stubGlobal("navigator", {});
  const { storage, url, open, copy, move, delayDelete } = await setup("journal");
  const finish = delayDelete(url);
  await expect(move()).rejects.toMatchObject({ status: 504 });
  const first = await copy();
  const head = storage.head;
  const create = vi.spyOn(storage, "create");
  vi.spyOn(storage, "head").mockImplementationOnce(async (...args) => {
    expect(args[0]).toBe(url);
    await move();
    return head(...args);
  });
  await expect(open().restore(first)).rejects.toMatchObject({ code: "precondition-failed" });
  expect(create.mock.calls.some(([, , options]) => options?.exactUrl === url)).toBe(false);
  const restored = await open().restore(await copy());
  await finish();
  expect(entryEntity.parse(restored, (await storage.readRdf(restored)).dataset)?.text).toBe(words);
});
