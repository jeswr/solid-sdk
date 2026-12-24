// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { FileImportContext } from "./file-import.js";
import { MAX_PAGES, pagedContext, pageSlug } from "./paged.js";
import type { NormalisedDoc } from "./types.js";
import { CLASSES, Message } from "./vocab.js";

const SLUG = "social/list.ttl";
const ROOT = "https://alice.example/integrations/test/";
const url = (page: number) => `${ROOT}${pageSlug(SLUG, page)}`;

/** Documents by slug, with the runner's rules for merge and replace and nothing else. */
function pod() {
  const documents = new Map<string, Store>();
  const writes: NormalisedDoc[] = [];
  const ctx = {
    progress: vi.fn((_: { done: number; total?: number }) => {}),
    resolve: (slug: string) => `${ROOT}${slug}`,
    read: vi.fn(async (slug: string) => {
      const stored = documents.get(slug);
      return stored && new Store([...stored]);
    }),
    releaseRead: vi.fn(),
    remove: vi.fn(async (slug: string) => void documents.delete(slug)),
    write: vi.fn(async (doc: NormalisedDoc) => {
      writes.push(doc);
      const subjects = new Set([...doc.dataset].map(({ subject }) => subject.value));
      const kept =
        doc.writeMode === "merge"
          ? [...(documents.get(doc.slug) ?? [])].filter((q) => !subjects.has(q.subject.value))
          : [];
      documents.set(doc.slug, new Store([...kept, ...doc.dataset] as never));
      return { url: `${ROOT}${doc.slug}`, category: doc.category, forClass: doc.forClass };
    }),
  };
  return { ctx: ctx as unknown as FileImportContext, mocks: ctx, documents, writes };
}
const named = (id: string) => `${url(1)}#msg-${id}`;
function list(messages: Record<string, { text: string; reply?: string }>): Store {
  const store = new Store();
  for (const [id, { text, reply }] of Object.entries(messages)) {
    const message = new Message(named(id), store, DataFactory).mark();
    message.text = text;
    if (reply) message.inReplyTo = named(reply);
  }
  return store;
}
const doc = (dataset: Store, rest: Partial<NormalisedDoc> = {}): NormalisedDoc => ({
  slug: SLUG,
  category: "social",
  forClass: CLASSES.Message,
  writeMode: "merge",
  dataset,
  ...rest,
});
const text = (dataset: DatasetCore | undefined, iri: string) =>
  new Message(iri, dataset as DatasetCore, DataFactory).text;
const ids = (documents: Map<string, Store>) =>
  Object.fromEntries(
    [...documents].map(([slug, store]) => [
      slug,
      [...new Set([...store].map(({ subject }) => subject.value.split("#msg-")[1]))],
    ]),
  );
const long = "x".repeat(300);
const messages = (from: number, to: number, body = long) =>
  Object.fromEntries(
    Array.from({ length: to - from }, (_, i) => [`${from + i}`, { text: `${from + i} ${body}` }]),
  );
/** Room for two of the long messages above. */
const SMALL = 2600;

describe("a list that outgrows one document", () => {
  it("fills pages in order, and reads as the one list it is", async () => {
    const { ctx, documents, mocks } = pod();
    const paged = pagedContext(ctx, SMALL);
    const result = await paged.write(doc(list(messages(0, 5))));
    expect(result.url).toBe(url(1));
    // Each page takes a moment, so say how far it is.
    expect(mocks.progress.mock.calls.map(([{ done, total }]) => [done, total])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
    expect(ids(documents)).toEqual({
      "social/list.ttl": ["0", "1"],
      "social/list-page-2.ttl": ["2", "3"],
      "social/list-page-3.ttl": ["4"],
    });
    const whole = await pagedContext(ctx, SMALL).read(SLUG);
    expect([...new Set([...(whole as Store)].map(({ subject }) => subject.value))].sort()).toEqual(
      [0, 1, 2, 3, 4].map((id) => named(`${id}`)),
    );
    expect(text(whole, named("3"))).toBe(`3 ${long}`);
  });

  it("leaves a stored record on its page, and adds new ones after the last", async () => {
    const { ctx, documents, writes } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 5))));
    writes.length = 0;
    // A later file: it overlaps, says something new about 2, and brings 5 to 8.
    await pagedContext(ctx, SMALL).write(doc(list({ ...messages(3, 9), 2: { text: "changed" } })));
    expect(ids(documents)).toEqual({
      "social/list.ttl": ["0", "1"],
      "social/list-page-2.ttl": ["2", "3"],
      "social/list-page-3.ttl": ["4", "5", "6"],
      "social/list-page-4.ttl": ["7", "8"],
    });
    expect(text(documents.get("social/list-page-2.ttl"), `${url(2)}#msg-2`)).toBe("changed");
    // The first page had nothing to do with it.
    expect(writes.map(({ slug }) => slug)).not.toContain(SLUG);
  });

  it("points at the page that has the other record, in both directions", async () => {
    const { ctx, documents } = pod();
    const paged = pagedContext(ctx, SMALL);
    await paged.write(
      doc(
        list({
          ...messages(0, 3),
          3: { text: long, reply: "0" },
          4: { text: "gone", reply: "elsewhere" },
        }),
      ),
    );
    const reply = (page: number, id: string) =>
      new Message(
        `${url(page)}#msg-${id}`,
        documents.get(pageSlug(SLUG, page)) as Store,
        DataFactory,
      ).inReplyTo;
    expect(reply(2, "3")).toBe(`${url(1)}#msg-0`);
    // Something that was never stored has no page; its name is left alone.
    expect(reply(2, "4") ?? reply(3, "4")).toBe(named("elsewhere"));
    const whole = (await paged.read(SLUG)) as Store;
    expect(new Message(named("3"), whole, DataFactory).inReplyTo).toBe(named("0"));
  });

  it("keeps what belongs to a record on the page of that record", async () => {
    const { ctx, documents } = pod();
    const store = list(messages(0, 2));
    const { namedNode, literal, quad } = DataFactory;
    const about = namedNode("https://schema.org/about");
    const part = namedNode(`${url(1)}#place`);
    // Both name the same place, which goes with the first; an outside address stays as it is.
    store.add(quad(namedNode(named("0")), about, part));
    store.add(quad(namedNode(named("1")), about, part));
    store.add(quad(namedNode(named("1")), about, namedNode("https://other.example/#x")));
    store.add(quad(part, namedNode("https://schema.org/name"), literal("Pier", "en")));
    store.add(quad(namedNode(url(1)), namedNode("https://schema.org/name"), literal("My list")));
    store.add(quad(namedNode("https://other.example/#y"), about, literal("alone")));
    await pagedContext(ctx, 1400).write(doc(store));
    const first = documents.get(SLUG) as Store;
    const second = documents.get(pageSlug(SLUG, 2)) as Store;
    expect(first.has(quad(part, namedNode("https://schema.org/name"), literal("Pier", "en")))).toBe(
      true,
    );
    // What is said about the list itself is on its first page only.
    expect(first.match(namedNode(url(1))).size).toBe(1);
    expect(second.has(quad(namedNode(`${url(2)}#msg-1`), about, part))).toBe(true);
    expect(
      second.has(quad(namedNode(`${url(2)}#msg-1`), about, namedNode("https://other.example/#x"))),
    ).toBe(true);
  });

  it("leaves the pages alone that an addition does not touch", async () => {
    const { ctx, writes } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 6))));
    writes.length = 0;
    await pagedContext(ctx, SMALL).write(doc(list(messages(6, 7))));
    expect(writes.map(({ slug }) => slug)).toEqual([pageSlug(SLUG, 3)]);
  });

  it("costs one read, and no second page, while the list is short", async () => {
    const { ctx, mocks, documents } = pod();
    await pagedContext(ctx).write(doc(list(messages(0, 3))));
    mocks.read.mockClear();
    const paged = pagedContext(ctx);
    await paged.write(doc(list(messages(0, 4))));
    await paged.write(doc(list(messages(4, 5))));
    expect(mocks.read.mock.calls).toEqual([[SLUG, undefined]]);
    expect(mocks.progress).not.toHaveBeenCalled();
    expect([...documents.keys()]).toEqual([SLUG]);
  });

  it("replaces the whole list, page by page", async () => {
    const { ctx, documents, writes } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 5))));
    writes.length = 0;
    await pagedContext(ctx, SMALL).write(
      doc(list({ ...messages(0, 1), ...messages(4, 5) }), {
        writeMode: "replace",
        superseded: [named("3"), "https://other.example/#x"],
        carriedForward: [named("4")],
      }),
    );
    expect(ids(documents)).toEqual({
      "social/list.ttl": ["0"],
      "social/list-page-2.ttl": [],
      "social/list-page-3.ttl": ["4"],
    });
    expect(writes[0]?.superseded).toEqual([`${url(2)}#msg-3`, "https://other.example/#x"]);
    expect(writes[0]?.carriedForward).toEqual([`${url(3)}#msg-4`]);
  });

  it("gives a record that is larger than a page one of its own", async () => {
    const { ctx, documents } = pod();
    await pagedContext(ctx, 50).write(doc(list(messages(0, 2))));
    expect(ids(documents)).toEqual({
      "social/list.ttl": ["0"],
      "social/list-page-2.ttl": ["1"],
    });
  });

  it("removes and releases every page, the last first", async () => {
    const { ctx, mocks } = pod();
    const paged = pagedContext(ctx, SMALL);
    await paged.write(doc(list(messages(0, 5))));
    paged.releaseRead?.(SLUG);
    const pages = [1, 2, 3].map((page) => pageSlug(SLUG, page));
    expect(mocks.releaseRead.mock.calls.flat()).toEqual(pages);
    await paged.remove(SLUG, { superseded: true });
    expect(mocks.remove.mock.calls.map(([slug]) => slug)).toEqual([...pages].reverse());
    // One that was never read, and one that is not there.
    paged.releaseRead?.("social/other.ttl");
    expect(mocks.releaseRead).toHaveBeenLastCalledWith("social/other.ttl");
    await paged.remove("social/other.ttl");
    expect(mocks.remove.mock.lastCall?.[0]).toBe("social/other.ttl");
    const { releaseRead: _, ...without } = ctx;
    expect(() => pagedContext(without).releaseRead?.(SLUG)).not.toThrow();
  });

  it("writes the empty document that was asked for", async () => {
    const { ctx, writes } = pod();
    await pagedContext(ctx).write(doc(new Store()));
    expect(writes.map(({ slug }) => slug)).toEqual([SLUG]);
  });

  it("refuses a list without end, and things without a name", async () => {
    const { ctx, mocks } = pod();
    const full = list(messages(0, 5));
    mocks.read.mockImplementation(async () => new Store([...full]));
    await expect(pagedContext(ctx, 400).read(SLUG)).rejects.toThrow("too many documents");
    expect(mocks.read).toHaveBeenCalledTimes(MAX_PAGES + 1);
    const { blankNode, literal, namedNode, quad } = DataFactory;
    const nameless = new Store([quad(blankNode(), namedNode("https://x.example/p"), literal(""))]);
    await expect(pagedContext(pod().ctx).write(doc(nameless))).rejects.toThrow("needs a name");
  });
});
