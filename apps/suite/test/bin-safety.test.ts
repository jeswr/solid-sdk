// AUTHORED-BY GPT-6.3 Astra
import { serialize } from "@jeswr/rdf-serialize";
import { entryEntity, serializeEntry } from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deletedWhen as bookmarkWhen } from "../src/apps/bookmarks/lib/deleted";
import { deletedWhen as journalWhen } from "../src/apps/journal/state/bin-store";
import { noteAccessChange, OWNER_ONLY_TRUST_MS } from "../src/lib/access-changes";
import { createBin, daysLeft, isExpired, podTime } from "../src/lib/bin";
import { TRASH_ENTITY, TrashRecord } from "../src/lib/trash-record";

const root = "https://pod.example/";
const folder = `${root}journal/`;
const url = `${folder}words.ttl`;
const binFolder = `${folder}.trash/`;
const created = new Date("2026-12-25T10:00:00Z");
const day = 86_400_000;
const turtle = "text/turtle";
const error = (code: StorageError["code"]) => new StorageError(code, { url, method: "DELETE" });
const words = (address: string, text: string) => serializeEntry(address, { text, created });

async function setup() {
  let time = created.getTime();
  const storage: StorageClient = createMemoryStorage({ root, clock: () => time });
  await storage.create(root, null, { name: "journal", kind: "container" });
  await storage.create(folder, null, { name: ".trash", kind: "container" });
  const write = async (to: string, text: string) =>
    storage.write(to, await words(to, text), { ifMatch: "*", contentType: turtle });
  const saved = { url, etag: (await write(url, "Original")).etag as string };
  const secure = vi.fn(async (_address: string, _created: boolean) => {});
  const now = vi.fn(async () => time as Awaited<ReturnType<typeof podTime>>);
  const open = (onCleanupDenied?: () => void) =>
    createBin({
      storage,
      folder,
      ...(onCleanupDenied && { onCleanupDenied }),
      parse: (address, graph) => entryEntity.parse(address, graph),
      secure,
      now,
    });
  const bin = open();
  const names = async (where = binFolder) => (await storage.list(where)).items.map((i) => i.url);
  const put = async () => {
    await bin.put(saved);
    const [item] = (await bin.list()).items;
    if (!item) throw new Error("No copy");
    return item;
  };
  const advance = (days: number) => {
    time += day * days;
  };
  return { storage, secure, now, bin, open, names, write, saved, put, advance };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("safe copies", () => {
  it("rechecks a folder after a sharing change and when the previous check expires", async () => {
    const { bin, secure, put } = await setup();
    vi.useFakeTimers({ toFake: ["Date"], now: created });
    await put();
    expect(secure).toHaveBeenCalledOnce();
    noteAccessChange("PUT", `${binFolder}.acl`);
    await bin.list();
    vi.setSystemTime(created.getTime() + OWNER_ONLY_TRUST_MS);
    await bin.list();
    expect(secure).toHaveBeenCalledTimes(3);
    expect(secure).toHaveBeenLastCalledWith(binFolder, false);
  });
  it("copies and restores in a browser without Web Locks", async () => {
    const { bin, put } = await setup();
    vi.stubGlobal("navigator", {});
    expect(await bin.restore(await put())).toBe(url);
  });
  it.each([
    "forbidden",
    "server",
    "network",
  ] as const)("does not delete a stranger's file after a %s making the copy", async (code) => {
    const { storage, bin, saved, write, names } = await setup();
    vi.spyOn(storage, "create").mockImplementationOnce(async (_folder, _body, options) => {
      await write(options?.exactUrl as string, "Another tab");
      throw error(code);
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code });
    expect(await names()).toHaveLength(1);
    expect(await names(folder)).toContain(url);
  });
  it("leaves a taken name alone, even if the two copies would be identical", async () => {
    const { storage, bin, saved, names } = await setup();
    const create = storage.create;
    vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
      await create(...args);
      throw error("conflict");
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "conflict" });
    expect(await names()).toHaveLength(1);
    expect(await names(folder)).toContain(url);
  });
  it("keeps both when a later change replaced the copy before the original delete failed", async () => {
    const { storage, bin, saved, write, names } = await setup();
    vi.spyOn(storage, "delete").mockImplementationOnce(async () => {
      await write((await names())[0] as string, "Another tab");
      throw error("forbidden");
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names()).toHaveLength(1);
    expect(await names(folder)).toContain(url);
  });
  it("keeps the only copy when a delete committed, its reply was lost and the name reused", async () => {
    const { storage, bin, saved, write } = await setup();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      await remove(...args);
      await write(url, "New words");
      throw error("network");
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
    expect((await bin.list()).items[0]?.data.text).toBe("Original");
    expect(entryEntity.parse(url, (await storage.readRdf(url)).dataset)?.text).toBe("New words");
  });
  it("verifies what was copied before deleting either the original or the bin item", async () => {
    const { storage, bin, saved, names, write } = await setup();
    const create = storage.create;
    const corrupt = () =>
      vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
        const result = await create(...args);
        await write(result.url, "Changed");
        return result;
      });
    corrupt();
    await expect(bin.put(saved)).rejects.toThrow();
    expect(await names(folder)).toContain(url);
    const [damaged] = await names();
    expect(damaged).toBeDefined();
    // A damaged backup must never be adopted or overwritten on retry.
    await expect(bin.put(saved)).rejects.toThrow();
    expect(await names()).toEqual([damaged]);
    expect(await names(folder)).toContain(url);
    // Repair the source independently. This is now a new version to move.
    const next = await write(url, "Original");
    await bin.put({ url, etag: next.etag as string });
    const [item] = (await bin.list()).items;
    if (!item) throw new Error("Missing new version");
    corrupt();
    await expect(bin.restore(item)).rejects.toThrow();
    expect(await names()).toContain(item.url);
  });
  it("rejects a document the app cannot restore before writing a copy", async () => {
    const { storage, bin, names } = await setup();
    const blank = await storage.write(url, "", { contentType: turtle, ifMatch: "*" });
    await expect(bin.put({ url, etag: blank.etag as string })).rejects.toThrow();
    expect(await names(folder)).toContain(url);
    expect(await names()).toEqual([]);
  });
  it("rechecks privacy before restoring to the original folder", async () => {
    const { bin, secure, put, names } = await setup();
    const item = await put();
    secure.mockImplementation(async (target) => {
      if (target === folder) throw error("forbidden");
    });
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names()).toEqual([item.url]);
    expect(await names(folder)).toEqual([binFolder]);
  });
});

describe("stale actions", () => {
  it("refuses old actions after switching to storage that chooses its own addresses", async () => {
    const { put, secure } = await setup();
    const storage = createMemoryStorage({ root, protocol: "lws" });
    const unavailable = createBin({
      storage,
      secure,
      folder,
      parse: (address, graph) => entryEntity.parse(address, graph),
    });
    expect(unavailable.available).toBe(false);
    await expect(unavailable.restore(await put())).rejects.toMatchObject({
      name: "BinUnavailableError",
    });
  });
  it("will not remove a different or unversioned item", async () => {
    const { bin, put, storage, names } = await setup();
    const item = await put();
    await expect(bin.remove({ ...item, original: `${folder}another.ttl` })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    await expect(bin.remove({ ...item, etag: "*" })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    vi.spyOn(storage, "readRdf").mockResolvedValueOnce({
      ...(await storage.readRdf(item.url)),
      etag: null,
    });
    await expect(bin.remove(item)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(await names()).toEqual([item.url]);
  });
  it("uses the verified document, never an action's claims about its contents", async () => {
    const { bin, put } = await setup();
    const item = await put();
    await expect(
      bin.remove({ ...item, data: { ...item.data, text: "Forged" } }),
    ).resolves.toMatchObject({ data: { text: "Original" } });
  });
  it("stops before DELETE if a later check shows a changed copy", async () => {
    const { bin, put, storage, names } = await setup();
    const item = await put();
    vi.spyOn(storage, "head").mockResolvedValueOnce({
      ...(await storage.head(item.url)),
      etag: '"other"',
    });
    const remove = vi.spyOn(storage, "delete");
    await expect(bin.remove(item)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(remove).not.toHaveBeenCalled();
    expect(await names()).toEqual([item.url]);
  });
  it("recognises a lost delete reply without authorising photo deletion", async () => {
    const { bin, storage, put } = await setup();
    const item = await put();
    const remove = storage.delete;
    const spy = vi.spyOn(storage, "delete");
    spy.mockRejectedValueOnce(error("server"));
    await expect(bin.remove(item)).rejects.toMatchObject({ code: "server" });
    spy.mockImplementationOnce(async (...args) => {
      await remove(...args);
      throw error("network");
    });
    expect(await bin.remove(item)).toBe("gone");
  });
  it("doesn't turn an access refusal into success on a later 404", async () => {
    const { bin, saved, storage, names } = await setup();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      await remove(...args);
      throw error("forbidden");
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names()).toHaveLength(1);
  });
  it.each([
    true,
    false,
  ])("keeps a successful restore when bin cleanup is refused, with a listener %s", async (listen) => {
    const { storage, put, names, open } = await setup();
    const item = await put();
    const denied = vi.fn();
    const bin = open(listen ? denied : undefined);
    vi.spyOn(storage, "delete").mockRejectedValueOnce(error("forbidden"));
    expect(await bin.restore(item)).toBe(url);
    expect(denied).toHaveBeenCalledTimes(listen ? 1 : 0);
    expect(await names(folder)).toContain(url);
    expect(await names()).toEqual([item.url]);
    expect(await bin.restore(item)).toBe(url);
    expect(await names()).toEqual([]);
  });
  it("checks the result of a lost restore reply but leaves the bin alone on a 403", async () => {
    const { bin, storage, put, names } = await setup();
    const item = await put();
    const create = storage.create;
    const spy = vi.spyOn(storage, "create");
    spy.mockRejectedValueOnce(error("forbidden"));
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names()).toEqual([item.url]);
    spy.mockImplementationOnce(async (...args) => {
      await create(...args);
      throw error("network");
    });
    expect(await bin.restore(item)).toBe(url);
    expect(await names()).toEqual([]);
  });
  it("won't replace a different document at either possible restore address", async () => {
    const { bin, put, write, names } = await setup();
    const item = await put();
    await write(url, "Newer");
    await write(folder + item.url.slice(binFolder.length), "Also newer");
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(await names()).toEqual([item.url]);
  });
  it("never lets a bin action read or delete a file outside the bin", async () => {
    const { bin, storage, write, put, names } = await setup();
    const item = await put();
    const { etag } = await write(url, "Still here");
    const read = vi.spyOn(storage, "readRdf");
    const remove = vi.spyOn(storage, "delete");
    for (const outside of [url, `${binFolder}inner/one.ttl`, `${binFolder}.acl`, `${item.url}?`]) {
      const forged = { ...item, etag: etag as string, url: outside };
      await expect(bin.remove(forged)).rejects.toThrow();
      await expect(bin.restore(forged)).rejects.toThrow();
    }
    expect(read).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(await names(folder)).toContain(url);
  });
  it("doesn't adopt a newer version on Restore, even when the graph still looks valid", async () => {
    const { bin, storage, put, names } = await setup();
    const item = await put();
    const { dataset } = await storage.readRdf(item.url);
    await storage.writeRdf(item.url, dataset, { ifMatch: item.etag });
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(await names()).toEqual([item.url]);
    expect(await names(folder)).toEqual([binFolder]);
  });
  it("reuses its second address after an interrupted restore with a name clash", async () => {
    const { bin, storage, put, names, write, open } = await setup();
    const item = await put();
    await write(url, "Newer");
    vi.spyOn(storage, "delete").mockRejectedValueOnce(error("server"));
    const first = await bin.restore(item);
    expect(first).not.toBe(url);
    expect(await open().restore(item)).toBe(first);
    expect(await names(folder)).toHaveLength(3);
    expect(await names()).toEqual([]);
  });
  it("one tab restoring while another finishes moving never loses both copies", async () => {
    const { bin, storage, saved, names, open } = await setup();
    const started = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      started.resolve();
      await proceed.promise;
      await remove(...args);
    });
    const putting = bin.put(saved);
    await started.promise;
    const second = open();
    const [item] = (await second.list()).items;
    if (!item) throw new Error("No copy");
    const restoring = second.restore(item);
    await new Promise<void>((resolve) => setImmediate(resolve));
    proceed.resolve();
    await Promise.all([putting, restoring]);
    expect(await names(folder)).toContain(url);
    expect(await names()).toEqual([]);
  });
  it("distinguishes a copy that vanished before a stale Delete for good", async () => {
    const { bin, put, open } = await setup();
    const item = await put();
    await open().restore(item);
    expect(await bin.remove(item)).toBe("gone");
  });
});

describe("listing and expiry", () => {
  it("will not expire a replacement on the strength of a stale listing", async () => {
    const { storage, bin, put, advance } = await setup();
    const item = await put();
    const old = await storage.list(binFolder);
    advance(31);
    const { dataset } = await storage.readRdf(item.url);
    await storage.writeRdf(item.url, dataset, { ifMatch: item.etag });
    const all = storage.listAll;
    vi.spyOn(storage, "listAll").mockImplementation(async function* (address, options) {
      if (address === binFolder) yield* old.items;
      else yield* all(address, options);
    });
    expect((await bin.list()).items[0]?.ageMs).toBe(0);
    vi.spyOn(storage, "head").mockResolvedValueOnce({
      ...(await storage.head(item.url)),
      etag: null,
    });
    expect((await bin.list()).items[0]?.ageMs).toBeNull();
  });
  it("asks the pod for the date, falling back to a lower bound when Date is hidden", async () => {
    const date = created.toUTCString();
    const fetch = vi.fn<typeof globalThis.fetch>();
    fetch.mockResolvedValueOnce(new Response(null, { headers: { date } }));
    expect(await podTime(fetch, folder)).toBe(created.getTime());
    expect(fetch).toHaveBeenCalledWith(
      folder,
      expect.objectContaining({ method: "HEAD", cache: "no-store", redirect: "error" }),
    );
    fetch.mockResolvedValueOnce(new Response(null, { headers: { "last-modified": date } }));
    expect(await podTime(fetch, folder)).toEqual({ lowerBound: created.getTime() });
    fetch.mockResolvedValueOnce(new Response(null));
    expect(await podTime(fetch, folder)).toBeUndefined();
    fetch.mockResolvedValueOnce(new Response(null, { status: 403, headers: { date } }));
    expect(await podTime(fetch, folder)).toBeUndefined();
    fetch.mockRejectedValueOnce(error("network"));
    expect(await podTime(fetch, folder)).toBeUndefined();
  });
  it("keeps additional metadata on the copy safe", async () => {
    const { storage, bin, put } = await setup();
    const item = await put();
    const { dataset } = await storage.readRdf(item.url);
    new TrashRecord(item.url, dataset, DataFactory).deletedBy = `${root}profile/card#me`;
    await storage.writeRdf(item.url, dataset, { ifMatch: item.etag });
    expect(await bin.list()).toEqual({ items: [], unreadable: 1 });
  });
  it("doesn't turn a 404 half way through a listing into an empty bin", async () => {
    const { storage, bin, put } = await setup();
    await put();
    const page = await storage.list(binFolder);
    vi.spyOn(storage, "listAll").mockImplementationOnce(async function* () {
      yield* page.items;
      throw error("not-found");
    });
    await expect(bin.list()).rejects.toMatchObject({ code: "not-found" });
  });
  it("reports a partial result when an item goes missing or another folder is present", async () => {
    const { storage, bin, put } = await setup();
    await put();
    vi.spyOn(storage, "readRdf").mockRejectedValueOnce(error("not-found"));
    expect(await bin.list()).toMatchObject({ incomplete: true, items: [] });
    await storage.create(binFolder, null, { name: "nested", kind: "container" });
    expect(await bin.list()).toMatchObject({ incomplete: true });
  });
  it("refuses unsafe names from the pod without following them", async () => {
    const { storage, bin, put } = await setup();
    await put();
    const [member] = (await storage.list(binFolder)).items;
    const spy = vi.spyOn(storage, "readRdf");
    vi.spyOn(storage, "listAll").mockImplementationOnce(async function* () {
      if (!member) throw new Error();
      for (const name of ["../words.ttl", "%2eacl", "nested/a.ttl", "%252Foutside.ttl"])
        yield { ...member, url: binFolder + name };
    });
    expect(await bin.list()).toMatchObject({ items: [], unreadable: 4 });
    expect(spy).not.toHaveBeenCalled();
  });
  it("refuses ambiguous provenance", async () => {
    const { storage, bin, put } = await setup();
    const item = await put();
    const graph = new Store();
    const extra = new TrashRecord(item.url, graph, DataFactory);
    extra.types.add(TRASH_ENTITY);
    extra.originalDocument = `${folder}someone-else.ttl`;
    extra.deletedAt = new Date(0);
    const { dataset } = await storage.readRdf(item.url);
    for (const statement of graph) dataset.add(statement);
    await storage.write(item.url, await serialize([...dataset]), {
      contentType: turtle,
      ifMatch: item.etag,
    });
    expect(await bin.list()).toEqual({ items: [], unreadable: 1 });
    await expect(bin.restore(item)).rejects.toThrow();
  });
  it("doesn't trust the clock of either device to delete for good", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: created.getTime() - 60 * day });
    const { bin, put, advance, now } = await setup();
    const item = await put();
    vi.setSystemTime(created.getTime() + 60 * day);
    expect(isExpired(item)).toBe(false);
    expect(daysLeft(item)).toBe(30);
    advance(29);
    const first = async () => {
      const [listed] = (await bin.list()).items;
      if (!listed) throw new Error("Missing entry");
      return listed;
    };
    expect(daysLeft(await first())).toBe(1);
    advance(2);
    expect(isExpired(await first())).toBe(true);
    now.mockResolvedValueOnce(undefined);
    expect(isExpired(await first())).toBe(false);
    expect(daysLeft({ deletedAt: new Date(Date.now() + 80 * day) })).toBe(30);
  });
});

describe("independent devices and interrupted moves", () => {
  it("cannot restore or purge the backup while the source delete is in flight", async () => {
    const { storage, bin, saved, open, names } = await setup();
    const second = open();
    const remove = storage.delete;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      vi.stubGlobal("navigator", {});
      const [copy] = (await second.list()).items;
      if (!copy) throw new Error("Missing backup");
      expect(copy.data.text).toBe("Original");
      await expect(second.restore(copy)).rejects.toMatchObject({ name: "BinMovePendingError" });
      await expect(second.remove(copy)).rejects.toMatchObject({ name: "BinMovePendingError" });
      expect(await names()).toEqual([copy.url]);
      return remove(...args);
    });
    await bin.put(saved);
    const [copy] = (await second.list()).items;
    if (!copy) throw new Error("Lost both copies");
    expect(await second.restore(copy)).toBe(url);
    expect(entryEntity.parse(url, (await storage.readRdf(url)).dataset)?.text).toBe("Original");
    expect(await names()).toEqual([]);
  });
  it.each([
    "network",
    "server",
  ] as const)("a late DELETE after a %s error still leaves the backup", async (code) => {
    const { storage, bin, saved, names } = await setup();
    const remove = storage.delete;
    let finish!: () => Promise<void>;
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      finish = () => remove(...args);
      throw error(code);
    });
    await expect(bin.put(saved)).rejects.toMatchObject({ code });
    expect(await names(folder)).toContain(url);
    await finish();
    expect(await names(folder)).not.toContain(url);
    const [copy] = (await bin.list()).items;
    if (!copy) throw new Error("Backup rolled back");
    expect(copy.data.text).toBe("Original");
    expect(await bin.restore(copy)).toBe(url);
  });
  it("two devices moving one version reuse one verified copy", async () => {
    const { storage, bin, saved, open, names } = await setup();
    const remove = storage.delete;
    const second = open();
    vi.useFakeTimers({ toFake: ["Date"], now: created });
    vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
      vi.stubGlobal("navigator", {});
      const before = await names();
      await second.put(saved);
      expect(await names()).toEqual(before);
      return remove(...args);
    });
    await bin.put(saved);
    expect(await names(folder)).not.toContain(url);
    const { items } = await second.list();
    expect(items).toMatchObject([{ original: url, data: { text: "Original" } }]);
    if (!items[0]) throw new Error("Missing copy");
    await second.remove(items[0]);
    expect(await names()).toEqual([]);
  });
  it("a refused retry cannot discard the copy protecting a late delete", async () => {
    const { storage, bin, saved, names, open } = await setup();
    const remove = storage.delete;
    let finish!: () => Promise<void>;
    vi.spyOn(storage, "delete")
      .mockImplementationOnce(async (...args) => {
        finish = () => remove(...args);
        throw error("network");
      })
      .mockRejectedValueOnce(error("forbidden"));
    await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
    const copies = await names();
    expect(copies).toHaveLength(1);
    await expect(open().put(saved)).rejects.toMatchObject({ code: "forbidden" });
    expect(await names()).toEqual(copies);
    await finish();
    expect((await bin.list()).items).toMatchObject([{ data: { text: "Original" } }]);
  });
  it("an interrupted restore reuses its fallback even if the old address is now free", async () => {
    const { storage, bin, put, names, write, open } = await setup();
    const item = await put();
    const occupied = await write(url, "Other words");
    vi.spyOn(storage, "delete").mockRejectedValueOnce(error("network"));
    const first = await bin.restore(item);
    expect(first).not.toBe(url);
    expect(await names()).toEqual([item.url]);
    await storage.delete(url, { ifMatch: occupied.etag as string });
    expect(await open().restore(item)).toBe(first);
    expect(await names(folder)).toEqual([binFolder, first]);
    expect(await names()).toEqual([]);
  });
  it("refuses different words when the current read has lost its validator", async () => {
    const { storage, bin, put, names } = await setup();
    const item = await put();
    const graph = entryEntity.build(url, { created, text: "Someone else's words" });
    const record = new TrashRecord(item.url, graph, DataFactory);
    record.types.add(TRASH_ENTITY);
    record.originalDocument = url;
    record.deletedAt = item.deletedAt;
    await storage.writeRdf(item.url, graph, { ifMatch: item.etag });
    const read = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (id, opts) => {
      const result = await read(id, opts);
      return id === item.url ? { ...result, etag: null } : result;
    });
    await expect(bin.restore(item)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(await names()).toEqual([item.url]);
    expect(await names(folder)).toEqual([binFolder]);
  });
  it("does not show a countdown from a folder's last change but expires on a proven lower bound", async () => {
    const { bin, put, now } = await setup();
    await put();
    const clock = async (days: number) =>
      podTime(
        async () =>
          new Response(null, {
            headers: { "last-modified": new Date(created.getTime() + days * day).toUTCString() },
          }),
        folder,
      );
    now.mockResolvedValueOnce(await clock(0));
    const [first] = (await bin.list()).items;
    if (!first) throw new Error("No copy");
    const later = created.getTime() + 31 * day;
    expect(isExpired(first, later)).toBe(false);
    for (const when of [journalWhen, bookmarkWhen])
      expect(when(first, later)).toBe("We couldn't check when this was deleted");
    now.mockResolvedValueOnce(await clock(31));
    const [expired] = (await bin.list()).items;
    if (!expired) throw new Error("No copy");
    expect(isExpired(expired, created.getTime())).toBe(true);
    expect(expired.ageMs).toBeNull();
  });
});

it("a timed out copy request cannot roll back a second device's backup with the same timestamp", async () => {
  const { bin, storage, saved, open, names } = await setup();
  vi.useFakeTimers({ toFake: ["Date"], now: created });
  vi.stubGlobal("navigator", {});
  const other = open();
  const deleting = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const remove = storage.delete;
  vi.spyOn(storage, "delete").mockImplementation(async (address, options) => {
    if (address === url) {
      deleting.resolve();
      await finish.promise;
    }
    await remove(address, options);
  });
  let moving!: Promise<void>;
  vi.spyOn(storage, "create").mockImplementationOnce(async () => {
    moving = other.put(saved);
    await deleting.promise;
    throw error("network");
  });
  await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
  finish.resolve();
  await moving;
  expect(await names(folder)).toEqual([binFolder]);
  expect((await bin.list()).items).toMatchObject([{ original: url, data: { text: "Original" } }]);
});

it.each([
  "forbidden",
  "network",
] as const)("preserves the backup when the previous fallback can't be checked (%s)", async (code) => {
  const { bin, storage, put, names } = await setup();
  const item = await put();
  const fallback = folder + item.url.slice(binFolder.length);
  const read = storage.readRdf;
  vi.spyOn(storage, "readRdf").mockImplementation(async (address, options) => {
    if (address === fallback) throw error(code);
    return read(address, options);
  });
  await expect(bin.restore(item)).rejects.toMatchObject({ code });
  expect(await names(folder)).toEqual([binFolder]);
  expect(await names()).toEqual([item.url]);
});

it("never overwrites an unversioned reservation, and can retry once versions return", async () => {
  const { storage, bin, saved, names } = await setup();
  const create = storage.create;
  vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => ({
    ...(await create(...args)),
    etag: null,
    etagSource: "follow-up",
  }));
  const read = storage.readRdf;
  const unknown = vi.spyOn(storage, "readRdf").mockImplementation(async (address, options) => {
    const value = await read(address, options);
    return address.startsWith(binFolder) ? { ...value, etag: null } : value;
  });
  const write = vi.spyOn(storage, "writeRdf");
  const remove = vi.spyOn(storage, "delete");
  await expect(bin.put(saved)).rejects.toMatchObject({ code: "precondition-failed" });
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(await names(folder)).toContain(url);
  const addresses = await names();
  expect(addresses).toHaveLength(1);
  unknown.mockRestore();
  await bin.put(saved);
  expect(await names()).toEqual(addresses);
  expect((await bin.list()).items).toMatchObject([{ data: { text: "Original" } }]);
});

it("reuses the verified backup when a conditional write commits without its reply", async () => {
  const { storage, bin, saved, names } = await setup();
  const write = storage.writeRdf;
  vi.spyOn(storage, "writeRdf").mockImplementationOnce(async (...args) => {
    await write(...args);
    throw error("network");
  });
  await expect(bin.put(saved)).rejects.toMatchObject({ code: "network" });
  expect(await names(folder)).toContain(url);
  const [copy] = (await bin.list()).items;
  if (!copy) throw new Error("Missing backup");
  expect(copy.data.text).toBe("Original");
  await bin.put(saved);
  expect(await names()).toEqual([copy.url]);
  expect(await names(folder)).not.toContain(url);
});

it("two devices racing to claim a fresh version finish with one restore point", async () => {
  const { bin, open, saved, names } = await setup();
  vi.stubGlobal("navigator", {});
  const moves = await Promise.allSettled([bin.put(saved), open().put(saved)]);
  expect(await names(folder)).toEqual([binFolder]);
  expect((await bin.list()).items).toMatchObject([{ original: url, data: { text: "Original" } }]);
  expect(moves.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
});

it("keeps a move in progress safe even if HEAD reports a different version from the actual words", async () => {
  const { storage, bin, saved, open, names } = await setup();
  const head = storage.head;
  vi.spyOn(storage, "head").mockImplementation(async (address, options) => {
    const result = await head(address, options);
    return address === url ? { ...result, etag: '"another-representation"' } : result;
  });
  const remove = storage.delete;
  vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
    vi.stubGlobal("navigator", {});
    const other = open();
    const [copy] = (await other.list()).items;
    if (!copy) throw new Error("Missing backup");
    await expect(other.restore(copy)).rejects.toMatchObject({ name: "BinMovePendingError" });
    await expect(other.remove(copy)).rejects.toMatchObject({ name: "BinMovePendingError" });
    expect(await names()).toEqual([copy.url]);
    return remove(...args);
  });
  await bin.put(saved);
  expect(await names(folder)).toEqual([binFolder]);
  expect((await bin.list()).items).toMatchObject([{ original: url, data: { text: "Original" } }]);
});

it("can purge a completed move without touching a newer entry at the original address", async () => {
  const { bin, storage, put, write, names } = await setup();
  const item = await put();
  const newer = await write(url, "Newer words");
  await expect(bin.remove(item)).resolves.toMatchObject({ data: { text: "Original" } });
  expect(await names()).toEqual([]);
  const active = await storage.readRdf(url);
  expect(active.etag).toBe(newer.etag);
  expect(entryEntity.parse(url, active.dataset)?.text).toBe("Newer words");
});

it("recognises the restored fallback even when its first write reply is lost", async () => {
  const { bin, storage, put, write, names } = await setup();
  const item = await put();
  await write(url, "New occupant");
  const fallback = folder + item.url.slice(binFolder.length);
  const create = storage.create;
  vi.spyOn(storage, "create").mockImplementation(async (parent, content, options) => {
    const response = await create(parent, content, options);
    if (options?.exactUrl === fallback) throw error("network");
    return response;
  });
  expect(await bin.restore(item)).toBe(fallback);
  expect(entryEntity.parse(fallback, (await storage.readRdf(fallback)).dataset)?.text).toBe(
    "Original",
  );
  expect(entryEntity.parse(url, (await storage.readRdf(url)).dataset)?.text).toBe("New occupant");
  expect(await names()).toEqual([]);
});

it("recognises a second device finishing the same move between reservation and write", async () => {
  const { bin, storage, saved, names, open } = await setup();
  vi.stubGlobal("navigator", {});
  const write = storage.writeRdf;
  const second = open();
  vi.spyOn(storage, "writeRdf").mockImplementationOnce(async (...args) => {
    await second.put(saved);
    return write(...args);
  });
  await bin.put(saved);
  expect(await names(folder)).toEqual([binFolder]);
  expect((await bin.list()).items).toMatchObject([{ original: url, data: { text: "Original" } }]);
});

it.each([
  "unversioned",
  "changed",
])("rejects a competing move with an %s backup", async (problem) => {
  const { bin, storage, saved, open, write } = await setup();
  vi.stubGlobal("navigator", {});
  const publish = storage.writeRdf;
  vi.spyOn(storage, "writeRdf").mockImplementationOnce(async (...args) => {
    await open().put(saved);
    if (problem === "changed") await write(args[0], "Other words");
    else
      vi.spyOn(storage, "readRdf").mockResolvedValueOnce({
        ...(await storage.readRdf(args[0])),
        etag: null,
      });
    return publish(...args);
  });
  await expect(bin.put(saved)).rejects.toMatchObject({ code: "precondition-failed" });
});
