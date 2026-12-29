// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { BinUnavailableError, createBin, daysLeft, isExpired } from "../src/lib/bin";

const ROOT = "https://pod.example/";
const FOLDER = `${ROOT}journal/`;
const BIN = `${FOLDER}.trash/`;
const ENTRY = `${FOLDER}one.ttl`;
const TITLE = "http://purl.org/dc/terms/title";
const PROV = "http://www.w3.org/ns/prov#";
const DAY = 24 * 60 * 60 * 1000;

const parse = (original: string, dataset: DatasetCore) =>
  [...dataset.match(DataFactory.namedNode(`${original}#it`), DataFactory.namedNode(TITLE))][0]
    ?.object.value;
const entry = (title: string) =>
  `<#it> <${TITLE}> "${title}"; <urn:x:knows> [ <urn:x:name> "Bo" ], <one.ttl>, <one.ttl.bak>. <urn:x:else> <urn:x:p> <#it>.`;
const failure = (code: StorageError["code"]) =>
  new StorageError(code, { url: ENTRY, method: "GET" });

async function setUp(protocol: "solid" | "lws" = "solid") {
  const storage: StorageClient = createMemoryStorage({ root: ROOT, protocol });
  const { url: folder } = await storage.create(ROOT, null, { name: "journal", kind: "container" });
  const secure = vi.fn(async (_folder: string, _created: boolean) => {});
  const bin = createBin({ storage, folder, secure, parse });
  const save = async (url = ENTRY, title = "First") => {
    const name = url.slice(folder.length);
    const { etag } = await storage.create(folder, entry(title), {
      name,
      contentType: "text/turtle",
    });
    return { url, etag: etag as string };
  };
  const names = async (container: string) => {
    const urls: string[] = [];
    for await (const { url } of storage.listAll(container)) urls.push(url);
    return urls;
  };
  /** A document in the bin that this code did not write. */
  const plant = async (name: string, body: string, contentType = "text/turtle") =>
    storage.write(`${BIN}${name}`, body, { contentType, ifMatch: "*" });
  const binned = async (title?: string) => {
    await bin.put(await save(ENTRY, title));
    const [item] = (await bin.list()).items;
    if (!item) throw new Error("Nothing in the bin");
    return item;
  };
  return { storage, secure, bin, save, names, plant, binned };
}
const record = (original: string, date = "2026-12-01T00:00:00Z") =>
  `<> a <${PROV}Entity>; <${PROV}wasDerivedFrom> <${original}>; <${PROV}invalidatedAtTime> "${date}"^^<http://www.w3.org/2001/XMLSchema#dateTime>. <${original}#it> <${TITLE}> "Planted".`;

describe("putting in the bin", () => {
  it("copies the whole document, secures the folder first, and then deletes the original", async () => {
    const { storage, bin, save, secure, names } = await setUp();
    const saved = await save();
    const before = (await storage.readRdf(ENTRY)).dataset;
    secure.mockImplementation(async () => {
      expect(await names(BIN)).toEqual([]);
      expect((await storage.head(ENTRY)).status).toBe(200);
    });
    await bin.put(saved);
    expect(bin.folder).toBe(BIN);
    expect(secure.mock.calls).toEqual([[BIN, true]]);
    await expect(storage.head(ENTRY)).rejects.toMatchObject({ code: "not-found" });
    const { items, unreadable } = await bin.list();
    expect(unreadable).toBe(0);
    expect(items).toMatchObject([{ original: ENTRY, data: "First" }]);
    expect(items[0]?.url).toMatch(/\/\.trash\/[0-9a-f-]{36}\.ttl$/);
    expect((await storage.readRdf(items[0]?.url as string)).dataset.size).toBe(before.size + 3);
  });
  it("refuses a version that changed elsewhere, and writes nothing", async () => {
    const { storage, bin, save, secure } = await setUp();
    await save();
    await expect(bin.put({ url: ENTRY, etag: '"old"' })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(secure).not.toHaveBeenCalled();
    await expect(storage.head(BIN)).rejects.toMatchObject({ code: "not-found" });
  });
  it("takes an original that is already gone as done, but not one it can't read", async () => {
    const { storage, bin, save, secure } = await setUp();
    await bin.put({ url: ENTRY, etag: '"1"' });
    const saved = await save();
    vi.spyOn(storage, "readRdf").mockRejectedValueOnce(failure("network"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
    expect(secure).not.toHaveBeenCalled();
  });
  it("shares one check between deletions made together, and remembers its success", async () => {
    const { bin, save, secure } = await setUp();
    const saved = await Promise.all(["a", "b", "c"].map((name) => save(`${FOLDER}${name}.ttl`)));
    await Promise.all(saved.slice(0, 2).map((item) => bin.put(item)));
    await bin.put(saved[2] as (typeof saved)[number]);
    expect(secure).toHaveBeenCalledTimes(1);
  });
  it("writes nothing when the check fails, and checks again next time as the folder's maker", async () => {
    const { storage, bin, save, secure, names } = await setUp();
    const saved = await save();
    secure.mockRejectedValueOnce(new Error("Shared"));
    await expect(bin.put(saved)).rejects.toThrow("Shared");
    expect(await names(BIN)).toEqual([]);
    expect((await storage.head(ENTRY)).status).toBe(200);
    await bin.put(saved);
    expect(secure.mock.calls).toEqual([
      [BIN, true],
      [BIN, true],
    ]);
  });
  it("uses a folder that is there, or that another tab makes meanwhile", async () => {
    const { storage, bin, save, secure } = await setUp();
    await storage.create(FOLDER, null, { name: ".trash", kind: "container" });
    vi.spyOn(storage, "head").mockRejectedValueOnce(failure("not-found"));
    await bin.put(await save());
    const other = createBin({ storage, folder: FOLDER, secure, parse });
    await other.put(await save());
    expect(secure.mock.calls).toEqual([
      [BIN, false],
      [BIN, false],
    ]);
  });
  it("deletes nothing when the bin folder can't be found out about or made", async () => {
    const { storage, bin, save } = await setUp();
    const saved = await save();
    vi.spyOn(storage, "head").mockRejectedValueOnce(failure("forbidden"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "forbidden" });
    vi.spyOn(storage, "create").mockRejectedValueOnce(failure("insufficient-storage"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "insufficient-storage" });
    expect((await storage.head(ENTRY)).status).toBe(200);
  });
  it("takes back a copy whose write arrived although its answer did not", async () => {
    const { storage, bin, save, names } = await setUp();
    const saved = await save();
    await storage.create(FOLDER, null, { name: ".trash", kind: "container" });
    const create = storage.create;
    vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
      await create(...args);
      throw failure("network");
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
    expect(await names(BIN)).toEqual([]);
    expect((await storage.head(ENTRY)).status).toBe(200);
  });
  it("takes the copy back when the original can't be deleted", async () => {
    const { storage, bin, save, names } = await setUp();
    const saved = await save();
    const remove = vi.spyOn(storage, "delete");
    remove.mockRejectedValueOnce(failure("forbidden"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names(BIN)).toEqual([]);
    // The first failure is reported even if the copy can't be taken back either.
    remove.mockRejectedValueOnce(failure("forbidden")).mockRejectedValueOnce(failure("server"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names(BIN)).toHaveLength(1);
  });
  it("leaves a copy it has no version of", async () => {
    const { storage, bin, save, names } = await setUp();
    const saved = await save();
    const remove = vi.spyOn(storage, "delete");
    const readRdf = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => ({
      ...(await readRdf(url, options)),
      ...(url === ENTRY ? {} : { etag: null }),
    }));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(remove).not.toHaveBeenCalled();
    expect((await storage.head(ENTRY)).etag).toBe(saved.etag);
    expect(await names(BIN)).toHaveLength(1);
  });
  // Taking the copy back here would lose the only one left.
  it("keeps the copy when the original was deleted although the answer was lost", async () => {
    const { storage, bin, save } = await setUp();
    const saved = await save();
    const remove = storage.delete;
    const spy = vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      await remove(...args);
      throw failure("network");
    });
    await bin.put(saved);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await bin.list()).items).toHaveLength(1);
  });
  it("keeps the copy, and says it failed, when it can't tell whether the original is there", async () => {
    const { storage, bin, save, names } = await setUp();
    const saved = await save();
    await storage.create(FOLDER, null, { name: ".trash", kind: "container" });
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      if (url === ENTRY) throw failure("network");
      return head(url, options);
    });
    vi.spyOn(storage, "delete").mockRejectedValue(failure("network"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
    expect(await names(BIN)).toHaveLength(1);
  });
  it("refuses, before touching anything, storage that chooses its own addresses", async () => {
    const { bin, secure } = await setUp("lws");
    const refused = bin.put({ url: ENTRY, etag: '"1"' });
    await expect(refused).rejects.toBeInstanceOf(BinUnavailableError);
    await expect(refused).rejects.toMatchObject({ name: "BinUnavailableError" });
    expect(secure).not.toHaveBeenCalled();
  });
  it.each([
    `${FOLDER}a/b.ttl`,
    `${ROOT}notes/a.ttl`,
    `${ENTRY}#it`,
    FOLDER,
  ])("refuses %s, which could not be put back", async (url) => {
    const { bin } = await setUp();
    await expect(bin.put({ url, etag: '"1"' })).rejects.toBeInstanceOf(TypeError);
  });
});

describe("listing", () => {
  it("takes a missing bin as empty, but not one it may not see", async () => {
    const { storage, bin } = await setUp();
    expect(await bin.list()).toEqual({ items: [], unreadable: 0 });
    vi.spyOn(storage, "listAll").mockImplementationOnce(() => {
      throw failure("forbidden");
    });
    await expect(bin.list()).rejects.toMatchObject({ code: "forbidden" });
  });
  it("puts the newest first, and counts what is damaged or not its own", async () => {
    const { storage, bin, plant } = await setUp();
    await plant("old.ttl", record(ENTRY, "2026-11-01T00:00:00Z"));
    await plant("new.ttl", record(`${FOLDER}two.ttl`, "2026-12-02T00:00:00Z"));
    await plant("mid.ttl", record(ENTRY));
    await storage.create(BIN, null, { name: "folder", kind: "container" });
    await plant("photo.png", "x", "image/png");
    await plant("broken.ttl", "<a> <b>");
    await plant("foreign.ttl", `<> <${TITLE}> "Hello".`);
    await plant("date.ttl", record(ENTRY, "yesterday"));
    await plant("literal.ttl", `<> a <${PROV}Entity>; <${PROV}wasDerivedFrom> "here".`);
    await plant("undated.ttl", `<> a <${PROV}Entity>; <${PROV}wasDerivedFrom> <${ENTRY}>.`);
    await plant("not-an-item.ttl", record(ENTRY).replace("#it", "#other"));
    const { items, unreadable } = await bin.list();
    expect(items.map(({ url }) => url.slice(BIN.length))).toEqual([
      "new.ttl",
      "mid.ttl",
      "old.ttl",
    ]);
    expect(unreadable).toBe(7);
  });
  it.each([
    `${FOLDER}a/b.ttl`,
    `${ENTRY}?x`,
    `${ENTRY}#x`,
    `${ROOT}settings/a.ttl`,
    "https://other.example/a.ttl",
    FOLDER,
    `${FOLDER}.acl`,
    `${ENTRY}.acl`,
    `${FOLDER}a%2Fb.ttl`,
    `${FOLDER}../settings/a.ttl`,
    "relative",
  ])("does not trust a record of %s", async (original) => {
    const { storage, bin, plant, names } = await setUp();
    await plant("a.ttl", record(ENTRY));
    const [item] = (await bin.list()).items;
    const graph = new Store([...(await storage.readRdf(`${BIN}a.ttl`)).dataset]);
    const from = DataFactory.namedNode(`${PROV}wasDerivedFrom`);
    graph.removeQuads([...graph.match(null, from)]);
    graph.addQuad(DataFactory.namedNode(`${BIN}a.ttl`), from, DataFactory.namedNode(original));
    vi.spyOn(storage, "readRdf").mockImplementation(async (url) => ({
      url,
      etag: '"1"',
      contentType: "text/turtle",
      dataset: graph,
    }));
    expect(await bin.list()).toEqual({ items: [], unreadable: 1 });
    await expect(bin.restore(item as NonNullable<typeof item>)).rejects.toBeInstanceOf(TypeError);
    expect(await names(FOLDER)).toEqual([BIN]);
  });
  it("counts an item that its app can't read, or that has no version", async () => {
    const { storage, plant, bin } = await setUp();
    await plant("a.ttl", record(ENTRY));
    const strict = createBin({
      storage,
      folder: FOLDER,
      secure: async () => {},
      parse: () => {
        throw new Error("Damaged");
      },
    });
    expect(await strict.list()).toEqual({ items: [], unreadable: 1 });
    const readRdf = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => ({
      ...(await readRdf(url, options)),
      etag: null,
    }));
    expect(await bin.list()).toEqual({ items: [], unreadable: 1 });
  });
  it("reads six at once, skips one deleted meanwhile, and stops at a real failure", async () => {
    const { storage, bin, plant } = await setUp();
    for (let index = 0; index < 20; index++) await plant(`${index}.ttl`, record(ENTRY));
    const readRdf = storage.readRdf;
    let active = 0;
    let most = 0;
    const spy = vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      if (url.endsWith("/7.ttl")) throw failure("not-found");
      return readRdf(url, options);
    });
    const { items, unreadable } = await bin.list();
    expect([items.length, unreadable, most]).toEqual([19, 0, 6]);
    spy.mockClear();
    spy.mockRejectedValue(failure("unauthenticated"));
    await expect(bin.list()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(spy).toHaveBeenCalledTimes(6);
  });
});

describe("restoring", () => {
  it("puts back exactly what was deleted, where it was", async () => {
    const { storage, bin, save, names } = await setUp();
    const saved = await save();
    const before = [...(await storage.readRdf(ENTRY)).dataset];
    await bin.put(saved);
    const [item] = (await bin.list()).items;
    expect(await bin.restore(item as NonNullable<typeof item>)).toBe(ENTRY);
    const after = [...(await storage.readRdf(ENTRY)).dataset];
    expect(after).toHaveLength(before.length);
    expect(parse(ENTRY, new Store(after))).toBe("First");
    expect(await names(BIN)).toEqual([]);
  });
  it("uses a new address, and moves the item's own IRIs, when the old one is taken", async () => {
    const { storage, bin, binned, save } = await setUp();
    const item = await binned();
    await save(ENTRY, "Another");
    const restored = await bin.restore(item);
    expect(restored).toMatch(/\/journal\/[0-9a-f-]{36}\.ttl$/);
    const { dataset } = await storage.readRdf(restored);
    expect(parse(restored, dataset)).toBe("First");
    const objects = [...dataset].map(({ object }) => object.value);
    expect(objects).toEqual(
      expect.arrayContaining([restored, `${restored}#it`, `${ENTRY}.bak`, "Bo"]),
    );
    expect(objects).not.toContain(ENTRY);
    expect(parse(ENTRY, (await storage.readRdf(ENTRY)).dataset)).toBe("Another");
    expect((await bin.list()).items).toEqual([]);
  });
  it("does not fail over a copy it can't clear away, nor restore twice because of it", async () => {
    const { storage, bin, binned, names } = await setUp();
    const item = await binned();
    vi.spyOn(storage, "delete").mockRejectedValueOnce(failure("server"));
    expect(await bin.restore(item)).toBe(ENTRY);
    expect(await names(BIN)).toHaveLength(1);
    expect(await bin.restore(item)).toBe(ENTRY);
    expect(await names(BIN)).toEqual([]);
    expect(await names(FOLDER)).toEqual([BIN, ENTRY]);
  });
  it("leaves a copy it has no version of in the bin", async () => {
    const { storage, bin, binned, names } = await setUp();
    const item = await binned();
    const result = await storage.readRdf(item.url);
    vi.spyOn(storage, "readRdf").mockResolvedValueOnce({ ...result, etag: null });
    expect(await bin.restore(item)).toBe(ENTRY);
    expect(await names(BIN)).toEqual([item.url]);
  });
  it.each([
    "not-found",
    "not-rdf",
    "forbidden",
  ] as const)("uses a new address when what is at the old one is %s", async (code) => {
    const { storage, bin, binned, save } = await setUp();
    const item = await binned();
    await save();
    const readRdf = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      if (url === ENTRY) throw failure(code);
      return readRdf(url, options);
    });
    expect(await bin.restore(item)).not.toBe(ENTRY);
  });
  it("keeps the item in the bin when it can't be written, or compared", async () => {
    const { storage, bin, binned, save, names } = await setUp();
    const item = await binned();
    vi.spyOn(storage, "create").mockRejectedValueOnce(failure("network"));
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "network" });
    await save();
    const readRdf = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
      if (url === ENTRY) throw failure("network");
      return readRdf(url, options);
    });
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "network" });
    expect(await names(BIN)).toEqual([item.url]);
  });
});

it("deletes for good, once, and only the version that was listed", async () => {
  const { bin, binned, names } = await setUp();
  const item = await binned();
  await expect(bin.remove({ ...item, etag: '"old"' })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  await bin.remove(item);
  await bin.remove(item);
  expect(await names(BIN)).toEqual([]);
});

it("counts the days left", () => {
  const deletedAt = new Date("2026-12-01T00:00:00Z");
  const at = (days: number) => deletedAt.getTime() + days * DAY;
  expect([0, 0.5, 29, 29.5, 30, 40].map((days) => daysLeft({ deletedAt }, at(days)))).toEqual([
    30, 30, 1, 1, 0, 0,
  ]);
  expect([0, 29.9, 30].map((days) => isExpired({ deletedAt }, at(days)))).toEqual([
    false,
    false,
    true,
  ]);
  expect(isExpired({ deletedAt: new Date() })).toBe(false);
  expect(daysLeft({ deletedAt: new Date() })).toBe(30);
});
