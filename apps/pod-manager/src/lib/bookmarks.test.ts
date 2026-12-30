// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { readResource, writeResource } from "./pod-data.js";
import { describe, it, expect } from "vitest";
import {
  parseBookmark,
  buildBookmark,
  bookmarksStore,
  normaliseTags,
  parseTagsInput,
  bookmarkHost,
  BOOKMARK_CLASS,
  type Bookmark,
} from "./bookmarks.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "./integrations/core/testing.js";

const url = `${TEST_POD_ROOT}bookmarks/b.ttl`;

describe("tag helpers", () => {
  it("trims, dedupes (case-insensitive) and drops blanks, order-preserving", () => {
    expect(normaliseTags([" Work ", "work", "", "Reading"])).toEqual(["Work", "Reading"]);
  });
  it("parses a comma/newline-separated input string", () => {
    expect(parseTagsInput("a, b\nc, a")).toEqual(["a", "b", "c"]);
    expect(parseTagsInput("   ")).toEqual([]);
  });
});

describe("bookmarkHost", () => {
  it("extracts the host, undefined for non-URLs", () => {
    expect(bookmarkHost("https://example.com/x")).toBe("example.com");
    expect(bookmarkHost("not a url")).toBeUndefined();
    expect(bookmarkHost(undefined)).toBeUndefined();
  });
});

describe("buildBookmark / parseBookmark round-trip", () => {
  it("preserves title, url, description and tags", () => {
    const ds = buildBookmark(url, {
      title: "Solid Project",
      url: "https://solidproject.org/",
      description: "The spec home",
      tags: ["solid", "spec"],
    });
    const b = parseBookmark(url, ds);
    expect(b?.title).toBe("Solid Project");
    expect(b?.url).toBe("https://solidproject.org/");
    expect(b?.description).toBe("The spec home");
    expect(b?.tags).toEqual(["solid", "spec"]);
  });

  it("stamps bookmark:Bookmark and writes recalls as an IRI", () => {
    const ds = buildBookmark(url, { title: "X", url: "https://x.test/", tags: [] });
    expect([...ds].some((q) => q.object.value === BOOKMARK_CLASS)).toBe(true);
    expect(
      [...ds].some(
        (q) => q.predicate.value.endsWith("recalls") && q.object.termType === "NamedNode",
      ),
    ).toBe(true);
  });

  it("handles a bookmark with no tags or description", () => {
    const ds = buildBookmark(url, { title: "", url: "https://min.test/", tags: [] });
    const b = parseBookmark(url, ds);
    expect(b?.url).toBe("https://min.test/");
    expect(b?.tags).toEqual([]);
    expect(b?.description).toBeUndefined();
  });

  it("returns undefined for a non-bookmark document", () => {
    const ds = buildBookmark(url, { title: "X", url: "https://x.test/", tags: [] });
    expect(parseBookmark(`${TEST_POD_ROOT}bookmarks/other.ttl`, ds)).toBeUndefined();
  });
});

describe("bookmarksStore (I/O)", () => {
  it("creates, updates and deletes a bookmark", async () => {
    const pod = createMemoryPod();
    const store = bookmarksStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: pod.fetch });
    const bm: Bookmark = { title: "Example", url: "https://example.com/", tags: ["test"] };
    const { url: created, etag } = await store.create(bm, "Example");
    let items = await store.list();
    expect(items).toHaveLength(1);
    expect(items[0].data.tags).toEqual(["test"]);

    await store.update(created, { ...bm, title: "Example Updated" }, etag);
    const reread = await store.read(created);
    expect(reread?.data.title).toBe("Example Updated");

    await store.remove(created);
    items = await store.list();
    expect(items).toHaveLength(0);
  });
});

it("edits the SolidOS fields in place and keeps Suite links, notes, other subjects and topic IRIs", async () => {
  const pod = createMemoryPod();
  const store = bookmarksStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: pod.fetch });
  const bookmark = { title: "Terns", url: "https://example.org/birds", tags: ["sea"] };
  const dataset = buildBookmark(url, bookmark);
  const subject = new TermWrapper(`${url}#it`, dataset, DataFactory);
  const values = (node: TermWrapper, predicate: string) =>
    SetFrom.subjectPredicate(node, predicate, TermAs.term, TermFrom.itself);
  const { literal, namedNode } = DataFactory;
  const schema = "http://schema.org/";
  const topics = "http://www.w3.org/2002/01/bookmark#hasTopic";
  values(subject, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type").add(namedNode("https://jeswr.org/ns/bookmark#Bookmark"));
  values(subject, `${schema}url`).add(namedNode(bookmark.url));
  values(subject, `${schema}keywords`).add(literal("sea"));
  values(subject, "https://jeswr.org/ns/bookmark#notes").add(literal("Original notes"));
  values(subject, topics).add(namedNode("https://example.org/birds"));
  values(subject, "http://xmlns.com/foaf/0.1/maker").add(namedNode(TEST_WEBID));
  values(new TermWrapper(`${url}#else`, dataset, DataFactory), "urn:extra").add(literal("Unrelated"));
  await writeResource(url, dataset, { createOnly: true, fetchImpl: pod.fetch });
  const first = await store.read(url);
  expect(first?.data.tags).toEqual(["sea"]);
  const patch = { ...bookmark, title: "Arctic terns" };
  await store.update(url, patch, first?.etag);
  const reread = await readResource(url, pod.fetch);
  expect([...dataset].filter((quad) => !reread.dataset.has(quad)).map((quad) => quad.object.value)).toEqual(["Terns"]);
  const next = { ...patch, url: "https://example.org/terns", tags: ["coast"] };
  await store.update(url, next, reread.etag);
  const after = await readResource(url, pod.fetch);
  const updated = new TermWrapper(subject.value, after.dataset, DataFactory);
  expect([...values(updated, `${schema}url`)].map((term) => term.equals(namedNode(next.url)))).toEqual([true]);
  expect([...values(updated, `${schema}keywords`)].map((term) => term.equals(literal("coast")))).toEqual([true]);
  expect([...values(updated, topics)].map((term) => term.value).sort()).toEqual(["coast", "https://example.org/birds"]);
  expect((await store.read(url))?.data).toMatchObject(next);
  await expect(store.update(url, bookmark, first?.etag)).rejects.toThrow();
});

it("keeps the language of a title and refuses to replace ambiguous addresses", async () => {
  const pod = createMemoryPod();
  const store = bookmarksStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: pod.fetch });
  const bookmark = { title: "", url: "https://example.org/birds", tags: [] };
  const dataset = buildBookmark(url, bookmark);
  const subject = new TermWrapper(`${url}#it`, dataset, DataFactory);
  const values = (predicate: string) =>
    SetFrom.subjectPredicate(subject, predicate, TermAs.term, TermFrom.itself);
  values("http://purl.org/dc/terms/title").add(DataFactory.literal("Hérons", "fr"));
  values("http://www.w3.org/2002/01/bookmark#recalls").add(DataFactory.namedNode("https://example.org/another"));
  await writeResource(url, dataset, { createOnly: true, fetchImpl: pod.fetch });
  const first = (await store.read(url))!;
  await store.update(url, { ...first.data, title: "Aigrettes" }, first.etag);
  const before = await readResource(url, pod.fetch);
  expect([...before.dataset].some((q) => q.object.equals(DataFactory.literal("Aigrettes", "fr")))).toBe(true);
  await expect(store.update(url, { ...first.data, url: "https://example.org/new" }, before.etag)).rejects.toThrow("more than one address");
  expect((await readResource(url, pod.fetch)).etag).toEqual(before.etag);
});
