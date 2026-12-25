// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import type { TypeIndex } from "@jeswr/pod-type-index";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  editMediaList,
  MAX_LIST_ITEMS,
  MediaListChangedError,
  type MediaListData,
  type MediaListEdit,
  type MediaListItem,
  mediaWorkIri,
  newListItem,
  parseMediaList,
  serializeMediaList,
  validateList,
} from "../src/lists.js";
import type { MediaEntry } from "../src/model.js";
import { MediaListGoneError, MediaPrivacyError, mediaRepository } from "../src/repository.js";

const root = "https://pod.example/";
const url = `${root}media/lists/with-sam`;
const item = (name: string): MediaListItem => ({
  id: `${url}#item-${name}`,
  item: `${root}media/${name}#work`,
  name,
});
const names = (list: MediaListData) => list.items.map(({ name }) => name);
const list = (...items: string[]): MediaListData => ({
  title: "To watch with Sam",
  purpose: "collection",
  items: items.map(item),
});
const read = async (body: string) =>
  parseMediaList(url, await parseRdf(body, "text/turtle", { baseIRI: url }));

describe("changes to a list", () => {
  const edited = (edit: MediaListEdit, data = list("a", "b", "c")) =>
    names(editMediaList(data, [edit]));
  it("adds at the end or in a place, and each work once", () => {
    expect(edited({ kind: "add", items: [item("d"), item("a")] })).toEqual(["a", "b", "c", "d"]);
    expect(edited({ kind: "add", at: 1, items: [item("d"), item("e")] })).toEqual([
      "a",
      "d",
      "e",
      "b",
      "c",
    ]);
  });
  it("removes, and puts back where it was", () => {
    expect(edited({ kind: "remove", ids: [item("b").id, "gone"] })).toEqual(["a", "c"]);
    const back: MediaListEdit = {
      kind: "restore",
      items: [
        { at: 2, item: item("y") },
        { at: 0, item: item("x") },
      ],
    };
    expect(edited(back)).toEqual(["x", "a", "y", "b", "c"]);
    expect(editMediaList(editMediaList(list("a"), [back]), [back]).items).toHaveLength(3);
  });
  it("moves after another item, to the front, and to a place when that item is gone", () => {
    const { id } = item("a");
    expect(edited({ kind: "move", id, after: item("b").id, to: 1 })).toEqual(["b", "a", "c"]);
    expect(edited({ kind: "move", id: item("c").id, after: null, to: 0 })).toEqual(["c", "a", "b"]);
    expect(edited({ kind: "move", id, after: "gone", to: 2 })).toEqual(["b", "c", "a"]);
    expect(edited({ kind: "move", id: "gone", after: null, to: 0 })).toEqual(["a", "b", "c"]);
    // By their works, for a list whose own identifiers aren't known yet.
    expect(edited({ kind: "move", id: item("a").item, after: item("b").item, to: 1 })).toEqual([
      "b",
      "a",
      "c",
    ]);
  });
  it("finds an item that another device added first, under its own identifier", () => {
    const theirs = { ...item("d"), id: `${url}#theirs` };
    const data = { ...list("a", "b"), items: [...list("a", "b").items, theirs] };
    const result = editMediaList(data, [
      { kind: "add", items: [item("d")] },
      { kind: "move", id: item("d").id, after: null, to: 0 },
    ]);
    expect(result.items.map(({ id }) => id)).toEqual([theirs.id, item("a").id, item("b").id]);
  });
  it("renames, describes and notes, and takes them away again", () => {
    const named = editMediaList(list("a"), [
      { kind: "details", title: " Sundays ", description: " Short ones. " },
      { kind: "note", id: item("a").id, note: " His idea " },
    ]);
    expect(named).toMatchObject({ title: "Sundays", description: "Short ones." });
    expect(named.items[0]?.note).toBe("His idea");
    const plain = editMediaList(named, [
      { kind: "details", description: "" },
      { kind: "note", id: item("a").id, note: " " },
    ]);
    expect(plain).toMatchObject({ title: "Sundays", description: undefined });
    expect(plain.items[0]?.note).toBeUndefined();
  });
  // Renaming on one device threw away the description that another had written.
  it("refuses to replace a text that another device changed since, and only then", () => {
    const now = { ...list("a"), title: "Sundays", description: "Theirs" };
    const before = { title: "Sundays", description: undefined };
    const details = (edit: { title?: string; description?: string }) => () =>
      editMediaList(now, [{ kind: "details", before, ...edit }]);
    expect(details({ title: "Rainy Sundays" })()).toMatchObject({
      title: "Rainy Sundays",
      description: "Theirs",
    });
    expect(details({ description: "Mine" })).toThrow(MediaListChangedError);
    expect(details({ description: "Theirs" })().description).toBe("Theirs");
    const id = now.items[0]?.id as string;
    const noted = editMediaList(now, [{ kind: "note", id, note: "Theirs" }]);
    const note = (text: string, was: string | undefined) => () =>
      editMediaList(noted, [{ kind: "note", id, note: text, before: { note: was } }]);
    expect(note("Mine", undefined)).toThrow("Save again");
    expect(note("Mine", "Theirs")().items[0]?.note).toBe("Mine");
  });
  it("refuses what could not be kept", () => {
    expect(() => validateList({ ...list(), title: " " })).toThrow("Enter a name");
    expect(() => validateList({ ...list(), title: "x".repeat(501) })).toThrow("Enter a name");
    expect(() => validateList({ ...list(), description: "x".repeat(20_001) })).toThrow("too long");
    expect(() =>
      validateList({ ...list(), items: Array(MAX_LIST_ITEMS + 1).fill(item("a")) }),
    ).toThrow("up to 2000");
    expect(() => validateList({ ...list(), items: [{ id: "x", item: "urn:x" }] })).toThrow(
      "can't be put on a list",
    );
  });
  it("names the work of an entry, and an imported original as it is", () => {
    expect(mediaWorkIri({ id: "x", url: `${root}media/a` })).toBe(`${root}media/a#work`);
    expect(mediaWorkIri({ id: `${root}netflix/1#it`, url: null })).toBe(`${root}netflix/1#it`);
    const made = newListItem(url, "https://a.example/#work", "x".repeat(600));
    expect(made.id).toMatch(/^https:\/\/pod\.example\/media\/lists\/with-sam#item-[\w-]{36}$/);
    expect(made.name).toHaveLength(500);
  });
});

describe("a list's file", () => {
  it("round-trips everything, in order", async () => {
    const data: MediaListData = {
      ...list("c", "a", "b"),
      description: "For rainy evenings.",
      purpose: "up-next",
    };
    data.items[1] = { ...(data.items[1] as MediaListItem), note: "He likes the first season." };
    expect(await read(await serializeMediaList(url, data))).toEqual({
      ...data,
      items: data.items.map((entry) => ({ note: undefined, ...entry })),
    });
  });
  const written = `@prefix medialog: <https://jeswr.org/ns/media-log#> .
@prefix sdo: <http://schema.org/> .
<${url}#it> a medialog:List ; <http://purl.org/dc/terms/title> "To watch with Sam" ;
  medialog:listPurpose "collection" ; <https://other.example/colour> "green" ;
  sdo:itemListElement <${url}#z>, <${url}#b>, <${url}#a>, <${url}#half> .
<${url}#z> a sdo:ListItem ; sdo:position 1 ; sdo:item <${root}media/z#work> .
<${url}#a> a sdo:ListItem ; sdo:position 2 ; sdo:item <${root}media/a#work> ; sdo:url "https://other.example/a" .
<${url}#b> a sdo:ListItem ; sdo:position 2 ; sdo:item <${root}media/b#work> .
<${url}#half> a sdo:ListItem ; sdo:position 9 .`;
  it("puts items that share a position in one steady order", async () => {
    expect((await read(written))?.items.map(({ id }) => id)).toEqual([
      `${url}#z`,
      `${url}#a`,
      `${url}#b`,
    ]);
  });
  it("keeps what other apps wrote beside it, and takes a removed item away whole", async () => {
    const before = await parseRdf(written, "text/turtle", { baseIRI: url });
    const data = parseMediaList(url, before) as MediaListData;
    const body = await serializeMediaList(
      url,
      editMediaList(data, [{ kind: "remove", ids: [`${url}#z`] }]),
      before,
    );
    expect(body).toContain("https://other.example/colour");
    expect(body).toContain("https://other.example/a");
    expect(body).toContain("#half");
    expect(body).not.toContain("media/z");
    expect((await read(body))?.items).toHaveLength(2);
  });
  it("needs a purpose and a list", async () => {
    expect(await read(written.replace('medialog:listPurpose "collection" ;', ""))).toBeUndefined();
    await expect(
      serializeMediaList(url, { ...list(), items: [{ id: "relative", item: `${root}a#work` }] }),
    ).rejects.toThrow();
  });
});

const index = {
  find: async () => [],
  findAll: async () => new Map(),
  register: async () => undefined,
};
function repository(verify = async () => true) {
  const storage = createMemoryStorage({ root, protocol: "solid" });
  return { storage, repo: mediaRepository(storage, index as unknown as TypeIndex, verify) };
}
const film: MediaEntry = { title: "The Copper Shore", kind: "film", status: "want" };
const make =
  (purpose: MediaListData["purpose"], ...items: string[]) =>
  (at: string) => ({
    ...list(...items),
    purpose,
    items: items.map((name) => newListItem(at, item(name).item, name)),
  });

describe("lists in the pod", () => {
  it("makes, reads, changes, deletes and puts back a list, beside the entries", async () => {
    const { repo, storage } = repository();
    await repo.save(film);
    expect((await repo.load()).lists).toEqual([]);
    const made = await repo.createList(make("collection", "a", "b"));
    expect(made.url).toMatch(/\/media\/lists\/[\w-]{36}$/);
    expect(made.etag).toBeTruthy();
    const listing = await repo.load();
    expect(listing.records).toHaveLength(1);
    expect(listing.lists).toEqual([made]);

    const changed = await repo.editList(made.url, [{ kind: "details", title: "Sundays" }]);
    expect(changed.data.title).toBe("Sundays");
    const deleted = await repo.removeList(made.url);
    await expect(storage.head(made.url)).rejects.toMatchObject({ code: "not-found" });
    await expect(repo.editList(made.url, [])).rejects.toThrow(MediaListGoneError);
    await expect(repo.removeList(made.url)).rejects.toThrow(MediaListGoneError);
    expect((await repo.restoreList(deleted)).data).toEqual(changed.data);
  });
  it("keeps both changes when another device saves first", async () => {
    const { repo, storage } = repository();
    const { url: at, data } = await repo.createList(make("collection", "a", "b"));
    const write = storage.write.bind(storage);
    let beaten = false;
    vi.spyOn(storage, "write").mockImplementation(async (...args) => {
      if (!beaten) {
        beaten = true;
        await repo.editList(at, [{ kind: "add", items: [newListItem(at, item("c").item, "c")] }]);
      }
      return write(...args);
    });
    const moved = await repo.editList(at, [
      { kind: "move", id: data.items[1]?.id as string, after: null, to: 0 },
    ]);
    expect(names(moved.data)).toEqual(["b", "a", "c"]);
    expect(names((await repo.load()).lists?.[0]?.data as MediaListData)).toEqual(["b", "a", "c"]);
  });
  it("gives up after a few times, and on any other refusal at once", async () => {
    const { repo, storage } = repository();
    const { url: at } = await repo.createList(make("collection"));
    const refuse = (code: "precondition-failed" | "forbidden") =>
      new StorageError(code, { url: at, method: "PUT", status: 412 });
    const write = vi.spyOn(storage, "write").mockRejectedValue(refuse("precondition-failed"));
    await expect(repo.editList(at, [])).rejects.toMatchObject({ code: "precondition-failed" });
    expect(write).toHaveBeenCalledTimes(4);
    write.mockClear().mockRejectedValue(refuse("forbidden"));
    await expect(repo.editList(at, [])).rejects.toMatchObject({ code: "forbidden" });
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("has one list for what is next, whichever device made it first", async () => {
    const { repo } = repository();
    const first = await repo.createList(make("up-next", "a"));
    expect(first.url).toBe(`${root}media/lists/up-next`);
    const second = await repo.createList(make("up-next", "a", "b"));
    expect(names(second.data)).toEqual(["a", "b"]);
    expect((await repo.load()).lists).toHaveLength(1);
  });
  it("shows the shelf without lists that can't be read, and names a file that is no list", async () => {
    const { repo, storage } = repository();
    await repo.save(film);
    await repo.createList(make("collection", "a"));
    await storage.create(`${root}media/lists/`, "<#x> a <#y> .", {
      contentType: "text/turtle",
      name: "other",
    });
    const listing = await repo.load();
    expect(listing.lists).toHaveLength(1);
    expect(listing.skipped).toEqual([
      { url: `${root}media/lists/other`, reason: "invalid-media-list" },
    ]);
    const readRdf = storage.readRdf.bind(storage);
    vi.spyOn(storage, "readRdf").mockImplementation(async (at, options) => {
      if (at.includes("/lists/")) throw new StorageError("network", { url: at, method: "GET" });
      return readRdf(at, options);
    });
    const without = await repo.load();
    expect(without.records).toHaveLength(1);
    expect(without).toMatchObject({ lists: [], listsIncomplete: true });
    const listAll = storage.listAll.bind(storage);
    vi.spyOn(storage, "listAll").mockImplementation((at, options) => {
      if (at.endsWith("/lists/")) throw new StorageError("network", { url: at, method: "GET" });
      return listAll(at, options);
    });
    expect(await repo.load()).not.toHaveProperty("lists");
  });
  // One bad file used to hide every list, for good.
  it("reads the other lists beside a file that can't be read", async () => {
    const { repo, storage } = repository();
    const made = await repo.createList(make("collection", "a"));
    const put = (name: string, body: string, contentType = "text/turtle") =>
      storage.create(`${root}media/lists/`, body, { contentType, name });
    await put("broken", "<#it> a ");
    await put("stray", "Milk, eggs", "text/plain");
    await put("long", `<#x> <#y> "${"a".repeat(2 * 1024 * 1024)}".`);
    await put("gone", "<#x> <#y> <#z>.");
    const readRdf = storage.readRdf.bind(storage);
    vi.spyOn(storage, "readRdf").mockImplementation(async (at, options) => {
      if (at.endsWith("/gone"))
        await storage.delete(at, { ifMatch: (await storage.head(at)).etag as string });
      return readRdf(at, options);
    });
    const listing = await repo.load();
    expect(listing.lists).toEqual([made]);
    expect(listing).not.toHaveProperty("listsIncomplete");
    expect(listing.skipped?.map(({ url: at }) => at.split("/").at(-1)).sort()).toEqual([
      "broken",
      "long",
      "stray",
    ]);
  });
  // It was saved, and could then never be opened again.
  it("refuses a list that would be too long to read", async () => {
    const { repo } = repository();
    const names = Array.from({ length: 110 }, (_, index) => `n${index}`);
    const { url: at, data } = await repo.createList(make("collection", ...names));
    const notes = data.items.map(({ id }) => ({
      kind: "note" as const,
      id,
      note: "a".repeat(20_000),
    }));
    await expect(repo.editList(at, notes)).rejects.toThrow("too long to save");
    expect((await repo.load()).lists).toHaveLength(1);
  });
  describe("when the answer is lost", () => {
    const lost = (method: string) => new StorageError("network", { url: root, method });
    it("makes one list, whether the pod says so then or at the next try", async () => {
      const { repo, storage } = repository();
      const create = storage.create.bind(storage);
      const readRdf = storage.readRdf.bind(storage);
      const losing = vi.spyOn(storage, "create").mockImplementation(async (...args) => {
        const made = await create(...args);
        if (!args[2]?.exactUrl) return made;
        throw lost("PUT");
      });
      expect((await repo.createList(make("collection", "a"))).data.items).toHaveLength(1);
      expect((await repo.load()).lists).toHaveLength(1);
      // Not even readable then: trying again finds it, with the name it has by now.
      vi.spyOn(storage, "readRdf").mockRejectedValue(lost("GET"));
      const attempt = {};
      await expect(repo.createList(make("collection", "b"), { attempt })).rejects.toThrow();
      vi.mocked(storage.readRdf).mockImplementation(readRdf);
      losing.mockImplementation(create);
      const again = (at: string) => ({ ...make("collection", "b")(at), title: "Renamed" });
      const made = await repo.createList(again, { attempt });
      expect(made.data).toMatchObject({ title: "Renamed", items: [{ name: "b" }] });
      expect((await repo.load()).lists).toHaveLength(2);
    });
    it("takes a list that was made for made when it can't be read back", async () => {
      const { repo, storage } = repository();
      vi.spyOn(storage, "readRdf").mockRejectedValue(lost("GET"));
      const made = await repo.createList(make("collection", "a"));
      expect(made).toMatchObject({ etag: null, data: { items: [{ name: "a" }] } });
    });
    it("counts a change and a deletion that went through, and no other", async () => {
      const { repo, storage } = repository();
      const { url: at } = await repo.createList(make("collection", "a"));
      const write = storage.write.bind(storage);
      const rename = [{ kind: "details" as const, title: "New" }];
      vi.spyOn(storage, "write").mockRejectedValueOnce(lost("PUT"));
      await expect(repo.editList(at, rename)).rejects.toThrow();
      vi.mocked(storage.write).mockImplementationOnce(async (...args) => {
        await write(...args);
        throw lost("PUT");
      });
      expect((await repo.editList(at, rename)).data.title).toBe("New");
      const remove = storage.delete.bind(storage);
      vi.spyOn(storage, "delete").mockRejectedValueOnce(lost("DELETE"));
      await expect(repo.removeList(at)).rejects.toThrow();
      vi.mocked(storage.delete).mockImplementationOnce(async (...args) => {
        await remove(...args);
        throw lost("DELETE");
      });
      const deleted = await repo.removeList(at);
      expect((await repo.restoreList(deleted)).data.title).toBe("New");
    });
  });
  it("moves within the order that another device made first", async () => {
    const { repo } = repository();
    await repo.createList(make("up-next", "a", "b"));
    const moved = await repo.createList(make("up-next", "b"), {
      edits: () => [{ kind: "move", id: item("b").item, after: null, to: 0 }],
    });
    expect(names(moved.data)).toEqual(["b", "a"]);
  });
  it("says where lists can't be kept", async () => {
    const storage = createMemoryStorage({ root, protocol: "lws" });
    const repo = mediaRepository(storage, index as unknown as TypeIndex, async () => true);
    expect(await repo.load()).toMatchObject({ listsUnsupported: true });
  });
  it("writes lists only to a folder of their own that is private", async () => {
    const { repo } = repository(async () => false);
    await expect(repo.createList(make("collection"))).rejects.toThrow(MediaPrivacyError);
    const open = repository();
    await open.repo.save(film);
    await expect(open.repo.editList(`${root}notes/a`, [])).rejects.toThrow("media folder");
    await expect(open.repo.removeList(`${root}media/lists/a.acl`)).rejects.toThrow("media folder");
  });
});
