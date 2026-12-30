// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { addIriTriple, addLiteralTriple, objectTerms } from "@jeswr/rdf-serialize/wrapper";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { DatasetCore } from "@rdfjs/types";
import { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { BookmarkPrivacyError, createBookmarkRepository } from "../src/pod.js";
import { BOOKMARK_CLASS, DCT_TITLE, RDF_TYPE, SCHEMA_URL } from "../src/vocab.js";

const root = "https://pod.example/alice/";
const profile = `${root}profile/card#me`;
const file = `${root}profile/bookmarks.ttl`;
const fixture = readFileSync(new URL("./fixtures/solid-os.ttl", import.meta.url), "utf8");
const book = "http://www.w3.org/2002/01/bookmark#";
const references = "http://purl.org/dc/terms/references";
const maker = "http://xmlns.com/foaf/0.1/maker";
const rdf = { contentType: "text/turtle" };
const node = (dataset: DatasetCore, url: string) => new TermWrapper(url, dataset, DataFactory);
const values = (dataset: DatasetCore, url: string, predicate: string) =>
  [...objectTerms(node(dataset, url), predicate)].map((term) => term.value);

async function setup() {
  const storage = createMemoryStorage({ protocol: "solid", root });
  const profileFolder = (await storage.create(root, null, { kind: "container", name: "profile" }))
    .url;
  await storage.create(profileFolder, "", { name: "card", ...rdf });
  await storage.create(profileFolder, fixture, { name: "bookmarks.ttl", ...rdf });
  const verifyOwnerOnly = vi.fn(async (_url: string) => true);
  const index = createTypeIndex({ storage, profile, features: storage.features });
  await index.register(`${book}Bookmark`, { instance: file }, { index: "private" });
  const repo = createBookmarkRepository({ storage, profile, verifyOwnerOnly });
  return { repo, storage, index, verifyOwnerOnly };
}

it("finds the two local subjects in SolidOS's registered file and changes just one title", async () => {
  const { repo, storage, verifyOwnerOnly } = await setup();
  const before = await storage.readRdf(file);
  const { items, skipped } = await repo.list();
  expect(skipped).toEqual([]);
  expect(items).toMatchObject([
    {
      url: `${file}#idA`,
      data: { title: "Herons at the lake", created: new Date("2026-12-30T23:16:06Z") },
    },
    { url: `${file}#idB`, data: { url: "https://example.org/boats#deck", title: "Boats" } },
  ]);
  const [first, other] = items;
  if (!first || !other) throw new Error("Missing bookmark");
  const changed = await repo.update(first, { title: "Marsh birds" });
  expect(verifyOwnerOnly).toHaveBeenCalledWith(file);
  expect(changed.url).toBe(first.url);
  expect(changed.data.title).toBe("Marsh birds");
  const after = await storage.readRdf(file);
  const removed = [...before.dataset].filter((q) => !after.dataset.has(q));
  expect(removed.map((q) => [q.subject.value, q.predicate.value])).toEqual([
    [first.url, DCT_TITLE],
  ]);
  expect(values(after.dataset, first.url, DCT_TITLE)).toEqual(["Marsh birds"]);
  await expect(repo.update(other, { notes: "Stale" })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  await expect(repo.remove(other)).rejects.toMatchObject({ code: "precondition-failed" });
  const sibling = (await repo.list()).items.find((item) => item.url === other.url);
  if (!sibling) throw new Error("Missing second bookmark");
  await repo.remove(sibling);
  const { dataset: remaining, etag } = await storage.readRdf(file);
  expect(etag).not.toBe(changed.etag);
  expect(values(remaining, file, references)).toEqual([first.url]);
  expect(values(remaining, other.url, "https://example.org/extra")).toEqual([
    "Leave this unchanged",
  ]);
  expect((await repo.list()).items).toEqual([{ ...changed, etag }]);
});

it("writes both forms on the same subject, with private registrations and no public entry", async () => {
  const { repo, storage, index } = await setup();
  const entry = await repo.create({
    url: "https://example.org/read",
    title: "Read",
    tags: ["books"],
  });
  const subject = `${entry.url}#it`;
  const graph = (await storage.readRdf(entry.url)).dataset;
  expect(values(graph, subject, RDF_TYPE)).toEqual(
    expect.arrayContaining([BOOKMARK_CLASS, `${book}Bookmark`]),
  );
  expect(values(graph, subject, `${book}recalls`)).toEqual([entry.data.url]);
  expect(values(graph, subject, maker)).toEqual([profile]);
  expect(values(graph, entry.url, references)).toEqual([subject]);
  for (const type of [BOOKMARK_CLASS, `${book}Bookmark`]) {
    expect(await index.find(type, { sources: ["private"] })).toContain(`${root}bookmarks/`);
    expect(await index.find(type, { sources: ["public"] })).toEqual([]);
  }
  const updated = await repo.update(entry, { url: "https://new.example/", tags: ["changed"] });
  const { dataset } = await storage.readRdf(entry.url);
  expect(values(dataset, subject, `${book}recalls`)).toEqual([updated.data.url]);
  expect(values(dataset, subject, SCHEMA_URL)).toEqual([updated.data.url]);
  expect(values(dataset, subject, `${book}hasTopic`)).toEqual(["changed"]);
  expect((await repo.list()).items.filter((record) => record.data.title === "Read")).toEqual([
    updated,
  ]);
});

it("keeps topic IRIs, language tags and descriptions and refuses edits to a shared document", async () => {
  const { repo, storage, verifyOwnerOnly } = await setup();
  const { dataset, etag } = await storage.readRdf(file);
  const subject = node(dataset, `${file}#idA`);
  addIriTriple(subject, `${book}hasTopic`, "https://example.org/nature");
  addLiteralTriple(subject, `${book}hasTopic`, "bird");
  objectTerms(subject, DCT_TITLE).add(
    new TermWrapper(DataFactory.literal("Hérons", "fr"), dataset, DataFactory),
  );
  await storage.writeRdf(file, dataset, { ifMatch: etag as string });
  const entry = (await repo.list()).items[0];
  expect(entry?.data.tags).toEqual(["bird"]);
  if (!entry) throw new Error("Missing bookmark");
  verifyOwnerOnly.mockImplementation(async (url) => url !== file);
  await expect(repo.update(entry, { notes: "Mine" })).rejects.toBeInstanceOf(BookmarkPrivacyError);
  verifyOwnerOnly.mockResolvedValue(true);
  const next = await repo.update(entry, { notes: "Mine", tags: ["water"] });
  const after = (await storage.readRdf(file)).dataset;
  expect([...dataset].filter((q) => !after.has(q)).map((q) => q.object.value)).toEqual(["bird"]);
  expect((await repo.list()).items[0]).toEqual(next);
  expect(next.data).toMatchObject({ notes: "Mine", tags: ["water"] });
});

it("finds a public index's other folder and ignores foreign subjects and unsafe or ambiguous targets", async () => {
  const { storage, index, repo } = await setup();
  const { url: folder } = await storage.create(root, null, { kind: "container", name: "reading" });
  const url = `${folder}links.ttl`;
  await storage.create(folder, fixture.replaceAll(file, url), { name: "links.ttl", ...rdf });
  await index.register(`${book}Bookmark`, { container: folder }, { index: "public" });
  await index.register(`${book}Bookmark`, { instance: `${url}#idA` }, { index: "private" });
  const { dataset, etag } = await storage.readRdf(url);
  for (const [id, target] of [
    ["https://other.example/#entry", "https://example.org/"],
    [`${url}#idB`, "https://example.org/second"],
    [`${url}#unsafe`, "javascript:alert(1)"],
  ] as const) {
    const subject = node(dataset, id);
    addIriTriple(subject, RDF_TYPE, `${book}Bookmark`);
    addIriTriple(subject, `${book}recalls`, target);
  }
  await storage.writeRdf(url, dataset, { ifMatch: etag as string });
  const read = vi.spyOn(storage, "readRdf");
  const { items } = await repo.list();
  expect(items.map((item) => item.url).sort()).toEqual([
    `${file}#idA`,
    `${file}#idB`,
    `${url}#idA`,
  ]);
  expect(read.mock.calls.filter(([address]) => address === url)).toHaveLength(1);
  const item = items.find((record) => record.url === `${url}#idA`);
  if (!item) throw new Error("Missing linked entry");
  const changed = await repo.update(item, { url: "https://example.org/new" });
  expect(changed.data.url).toBe("https://example.org/new");
  const after = (await storage.readRdf(url)).dataset;
  expect(values(after, item.url, SCHEMA_URL)).toEqual([]);
  expect(values(after, item.url, `${book}recalls`)).toEqual([changed.data.url]);
});

it("keeps translated titles and the language of the changed text", async () => {
  const { storage, repo, index } = await setup();
  await index.unregister(`${book}Bookmark`, { instance: file }, { index: "private" });
  const { dataset, etag } = await storage.readRdf(file);
  const subject = node(dataset, `${file}#idA`);
  const titles = objectTerms(subject, DCT_TITLE);
  titles.clear();
  for (const [text, lang] of [
    ["Herons", "en"],
    ["Hérons", "fr"],
  ] as const)
    titles.add(new TermWrapper(DataFactory.literal(text, lang), dataset, DataFactory));
  await storage.writeRdf(file, dataset, { ifMatch: etag as string });
  const [entry] = (await repo.list()).items;
  if (!entry) throw new Error("Missing default file");
  await repo.update(entry, { title: "Egrets" });
  const after = (await storage.readRdf(file)).dataset;
  expect(
    [...objectTerms(node(after, subject.value), DCT_TITLE)].map((term) => [
      term.value,
      term.language,
    ]),
  ).toEqual([
    ["Egrets", "en"],
    ["Hérons", "fr"],
  ]);
});

it("treats a dual-format bookmark in another app's document as a row even when it is alone", async () => {
  const { storage, repo, index } = await setup();
  const own = await repo.create({ title: "Maps", url: "https://example.org/map" });
  const url = `${root}profile/maps.ttl`;
  const body = await (await storage.read(own.url)).text();
  await storage.create(`${root}profile/`, body.replaceAll(own.url, url), {
    name: "maps.ttl",
    ...rdf,
  });
  await index.register(`${book}Bookmark`, { instance: url }, { index: "private" });
  await storage.delete(own.url, { ifMatch: own.etag as string });
  const external = (await repo.list()).items.find((item) => item.data.title === "Maps");
  expect(external?.url).toBe(`${url}#it`);
  if (!external) throw new Error("Missing shared document");
  const updated = await repo.update(external, { notes: "Keep the document" });
  expect(updated.url).toBe(external.url);
  await repo.remove(updated);
  expect((await storage.readRdf(url)).dataset.size).toBe(0);
});

it("uses a single index read to find both existing private registrations on reopening", async () => {
  const { repo, storage, index } = await setup();
  await repo.initialize();
  const read = vi.spyOn(storage, "readRdf");
  const register = vi.spyOn(index, "register");
  const next = createBookmarkRepository({
    storage,
    profile,
    index,
    verifyOwnerOnly: async () => true,
  });
  expect((await next.list()).items).toHaveLength(2);
  await next.registrationSettled;
  expect(next.registration).toBe("registered");
  expect(read.mock.calls.filter(([url]) => url === `${root}profile/card`)).toHaveLength(1);
  expect(register).not.toHaveBeenCalled();
});
