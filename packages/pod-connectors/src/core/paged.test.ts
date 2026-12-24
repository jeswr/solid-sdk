// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { FileImportContext } from "./file-import.js";
import { MAX_PAGES, pagedContext, pageSlug } from "./paged.js";
import type { NormalisedDoc } from "./types.js";
import { CLASSES, Message } from "./vocab.js";

const SLUG = "social/list.ttl";
const ROOT = "https://alice.example/integrations/test/";
const FOLDER = "social/";
const url = (page: number) => `${ROOT}${pageSlug(SLUG, page)}`;

/** The folder as a server describes it. */
function listing(slugs: readonly string[], folder = FOLDER): Store {
  const store = new Store();
  const { contains } = new Container(`${ROOT}${folder}`, store, DataFactory);
  for (const slug of slugs)
    if (slug.startsWith(folder)) contains.add(new Container(`${ROOT}${slug}`, store, DataFactory));
  return store;
}
/** Documents by slug, with the runner's rules for merge and replace and nothing else. */
function pod() {
  const documents = new Map<string, Store>();
  const writes: NormalisedDoc[] = [];
  const ctx = {
    progress: vi.fn((_: { done: number; total?: number }) => {}),
    resolve: (slug: string) => `${ROOT}${slug}`,
    read: vi.fn(async (slug: string): Promise<Store | undefined> => {
      if (slug.endsWith("/")) return listing([...documents.keys()], slug);
      const stored = documents.get(slug);
      return stored && new Store([...stored]);
    }),
    releaseRead: vi.fn(),
    remove: vi.fn(async (slug: string) => void documents.delete(slug)),
    write: vi.fn(async (doc: NormalisedDoc) => {
      writes.push(doc);
      const subjects = new Set([...doc.dataset].map(({ subject }) => subject.value));
      for (const subject of doc.superseded ?? []) subjects.add(subject);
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

  it("costs one read and a look at the folder while the list is short", async () => {
    const { ctx, mocks, documents } = pod();
    await pagedContext(ctx).write(doc(list(messages(0, 3))));
    mocks.read.mockClear();
    const paged = pagedContext(ctx);
    await paged.write(doc(list(messages(0, 4))));
    await paged.write(doc(list(messages(4, 5))));
    // The folder is read once however many of its lists are written.
    await paged.write(doc(new Store(), { slug: "social/other.ttl" }));
    expect(mocks.read.mock.calls).toEqual([
      [FOLDER],
      [SLUG, undefined],
      ["social/other.ttl", undefined],
    ]);
    expect(mocks.progress).not.toHaveBeenCalled();
    expect([...documents.keys()]).toEqual([SLUG, "social/other.ttl"]);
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
    expect(mocks.releaseRead.mock.calls.flat()).toEqual([FOLDER, ...pages]);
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

  // Page one used to have to be a quarter full before anyone looked for another, so what the
  // later pages held was stored a second time.
  it("finds the pages after a first one that is small, or has become so", async () => {
    const { ctx, documents } = pod();
    const all = { 0: { text: "short" }, 1: { text: "y".repeat(3000) } };
    await pagedContext(ctx, SMALL).write(doc(list(all)));
    const before = ids(documents);
    expect(before).toEqual({ "social/list.ttl": ["0"], "social/list-page-2.ttl": ["1"] });
    await pagedContext(ctx, SMALL).write(doc(list(all)));
    expect(ids(documents)).toEqual(before);
    documents.set(SLUG, new Store());
    await pagedContext(ctx, SMALL).write(doc(list(all)));
    expect(ids(documents)).toEqual({
      "social/list.ttl": [],
      "social/list-page-2.ttl": ["1"],
      "social/list-page-3.ttl": ["0"],
    });
  });

  it.each([1, 2])("finds the pages after a missing page %i", async (missing) => {
    const { ctx, documents } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 5))));
    documents.delete(pageSlug(SLUG, missing));
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 5))));
    const stored = Object.values(ids(documents)).flat();
    expect(stored.sort()).toEqual(["0", "1", "2", "3", "4"]);
    // Nothing takes the place of the missing page, which could be on its way back.
    expect(documents.has(pageSlug(SLUG, missing))).toBe(false);
    expect((await pagedContext(ctx, SMALL).read(SLUG))?.size).toBeGreaterThan(0);
  });

  it("passes over a page that has gone since the folder was read", async () => {
    const { ctx, documents, mocks } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 5))));
    const read = mocks.read.getMockImplementation() as typeof mocks.read;
    mocks.read.mockImplementation(async (slug) =>
      slug === pageSlug(SLUG, 2) ? undefined : read(slug),
    );
    const whole = (await pagedContext(ctx, SMALL).read(SLUG)) as Store;
    expect(["1", "2", "4"].map((id) => !!text(whole, named(id)))).toEqual([true, false, true]);
    expect(documents.size).toBe(3);
  });

  it("replaces a list without its first page by one that has it", async () => {
    const { ctx, documents } = pod();
    await pagedContext(ctx, SMALL).write(doc(list(messages(0, 3))));
    documents.delete(SLUG);
    await pagedContext(ctx, SMALL).write(doc(list(messages(2, 3)), { writeMode: "replace" }));
    expect(ids(documents)).toEqual({ "social/list-page-2.ttl": ["2"], "social/list.ttl": [] });
  });

  it("knows a page however the server writes its address, and nothing that only looks like one", async () => {
    const { ctx, documents, mocks } = pod();
    const slug = "social/caf%C3%A9.ttl";
    documents.set("social/caf%C3%A9-page-2.ttl", list(messages(0, 1)));
    const read = mocks.read.getMockImplementation() as typeof mocks.read;
    mocks.read.mockImplementation(async (asked) =>
      asked === FOLDER
        ? listing(
            [1, 2, "02", "3.ttl", "x"]
              .map((page) => `social/caf%c3%a9-page-${page}.ttl`)
              .concat("social/%-page-2.ttl", "social/other-page-7.ttl"),
          )
        : read(asked),
    );
    await pagedContext(ctx).read(slug);
    expect(mocks.read.mock.calls.map(([asked]) => asked)).toEqual([
      FOLDER,
      slug,
      "social/caf%C3%A9-page-2.ttl",
    ]);
  });

  describe("with records on two pages", () => {
    const at = (page: number, id: string) => `${url(page)}#msg-${id}`;
    /** What an earlier version left: 2 is on page 2 since the first import and on 1 since. */
    function doubled() {
      const made = pod();
      const { documents } = made;
      const put = (page: number, what: Record<string, { text: string; reply?: string }>) => {
        const store = new Store();
        for (const [id, { text, reply }] of Object.entries(what)) {
          const message = new Message(at(page, id), store, DataFactory).mark();
          message.text = text;
          if (reply) message.inReplyTo = reply;
        }
        documents.set(pageSlug(SLUG, page), store);
        return store;
      };
      put(1, { 1: { text: "one", reply: at(2, "2") }, 2: { text: "newer" } });
      const second = put(2, { 2: { text: "older" }, 3: { text: "three", reply: at(2, "2") } });
      new Message(at(2, "2"), second, DataFactory).name = "My note";
      put(3, { 4: { text: "four", reply: at(2, "2") }, 5: { text: "five", reply: at(2, "3") } });
      return made;
    }
    const message = (documents: Map<string, Store>, page: number, id: string) =>
      new Message(at(page, id), documents.get(pageSlug(SLUG, page)) as Store, DataFactory);

    it("reads each once: the first copy, and what only the other says", async () => {
      const whole = (await pagedContext(doubled().ctx).read(SLUG)) as Store;
      const two = new Message(named("2"), whole, DataFactory);
      expect([two.text, two.name]).toEqual(["newer", "My note"]);
      for (const id of ["1", "3", "4"])
        expect(new Message(named(id), whole, DataFactory).inReplyTo).toBe(named("2"));
    });

    it("leaves the first copy, with what only the other said, and moves the links", async () => {
      const { ctx, documents, writes } = doubled();
      await pagedContext(ctx).write(doc(list({ 6: { text: "six" } })));
      expect(ids(documents)).toEqual({
        "social/list.ttl": ["2", "1"],
        "social/list-page-2.ttl": ["3"],
        "social/list-page-3.ttl": ["5", "6", "4"],
      });
      const two = message(documents, 1, "2");
      expect([two.text, two.name]).toEqual(["newer", "My note"]);
      expect(message(documents, 1, "1").inReplyTo).toBe(at(1, "2"));
      expect(message(documents, 2, "3").inReplyTo).toBe(at(1, "2"));
      expect(message(documents, 3, "4").inReplyTo).toBe(at(1, "2"));
      expect(message(documents, 3, "5").inReplyTo).toBe(at(2, "3"));
      // Not one of them came with this file.
      expect(writes.flatMap(({ carriedForward }) => carriedForward ?? [])).toEqual(
        expect.arrayContaining([at(1, "1"), at(1, "2"), at(2, "3"), at(3, "4")]),
      );
      // Page one has the note before page two loses it.
      expect(writes.map(({ slug }) => slug)).toEqual([1, 2, 3].map((n) => pageSlug(SLUG, n)));
      writes.length = 0;
      await pagedContext(ctx).write(doc(list({ 6: { text: "six" } })));
      expect(writes.map(({ slug }) => slug)).toEqual([pageSlug(SLUG, 3)]);
    });

    it("keeps the note when the record itself comes again", async () => {
      const { ctx, documents } = doubled();
      await pagedContext(ctx).write(doc(list({ 2: { text: "newest" } })));
      const two = message(documents, 1, "2");
      expect([two.text, two.name]).toEqual(["newest", "My note"]);
      expect(ids(documents)["social/list-page-2.ttl"]).toEqual(["3"]);
    });

    it("loses nothing when it is interrupted, and finishes the next time", async () => {
      const { ctx, documents, mocks } = doubled();
      const write = mocks.write.getMockImplementation() as typeof mocks.write;
      mocks.write.mockImplementation(async (one) => {
        if (one.slug !== SLUG) throw new Error("offline");
        return write(one);
      });
      const again = () => pagedContext(ctx).write(doc(list({ 6: { text: "six" } })));
      await expect(again()).rejects.toThrow("offline");
      expect(message(documents, 1, "2").name).toBe("My note");
      expect(message(documents, 2, "2").name).toBe("My note");
      mocks.write.mockImplementation(write);
      await again();
      const two = message(documents, 1, "2");
      expect([two.text, two.name]).toEqual(["newer", "My note"]);
      expect(ids(documents)["social/list-page-2.ttl"]).toEqual(["3"]);
    });

    it("touches no copy on a page without a version", async () => {
      const { ctx, documents, writes } = doubled();
      const settle = vi.fn(async () => {});
      const pages = { versioned: () => false, settle };
      await pagedContext({ ...ctx, pages }).write(doc(list({ 6: { text: "six" } })));
      expect(writes.map(({ slug }) => slug)).toEqual([pageSlug(SLUG, 3)]);
      expect(ids(documents)["social/list-page-2.ttl"]).toEqual(["2", "3"]);
      expect(settle).not.toHaveBeenCalled();
    });

    it("takes the copy of a record off when the whole list is replaced", async () => {
      const { ctx, documents, writes } = doubled();
      const paged = pagedContext(ctx);
      const whole = (await paged.read(SLUG)) as Store;
      await paged.write(doc(new Store([...whole]), { writeMode: "replace" }));
      expect(Object.values(ids(documents)).flat().sort()).toEqual(["1", "2", "3", "4", "5"]);
      expect(message(documents, 1, "2").name).toBe("My note");
      expect(writes[1]?.superseded).toEqual([at(2, "2")]);
      // One that leaves the list is not explained away: the person is asked about it.
      const other = doubled();
      await pagedContext(other.ctx).write(doc(list({ 1: { text: "" } }), { writeMode: "replace" }));
      expect(other.writes[1]?.superseded).toBeUndefined();
    });
  });

  it("writes the empty document that was asked for", async () => {
    const { ctx, writes } = pod();
    await pagedContext(ctx).write(doc(new Store()));
    expect(writes.map(({ slug }) => slug)).toEqual([SLUG]);
  });

  it("refuses a list without end, and things without a name", async () => {
    const { ctx, documents, mocks } = pod();
    const full = `social/list-page-${MAX_PAGES}.ttl`;
    documents.set(full, list(messages(0, 1)));
    // One page more would be stored, and then never read again.
    await expect(pagedContext(ctx, 1).write(doc(list(messages(1, 3))))).rejects.toThrow(
      "too many documents",
    );
    expect(mocks.write).not.toHaveBeenCalled();
    documents.set(`social/list-page-${MAX_PAGES + 1}.ttl`, new Store());
    await expect(pagedContext(ctx).read(SLUG)).rejects.toThrow("too many documents");
    const { blankNode, literal, namedNode, quad } = DataFactory;
    const nameless = new Store([quad(blankNode(), namedNode("https://x.example/p"), literal(""))]);
    await expect(pagedContext(pod().ctx).write(doc(nameless))).rejects.toThrow("needs a name");
  });
});
