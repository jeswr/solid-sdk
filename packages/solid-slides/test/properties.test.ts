// AUTHORED-BY GPT-6.3 Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { assert, expect, it, vi } from "vitest";
import { newDeck, newSlide } from "../src/deck.js";
import { decodeDeck } from "../src/markdown.js";
import { buildDeck, entities, parseDeck, parseDeckDocument, serializeDeck } from "../src/model.js";
import { createDeckRepository } from "../src/repository.js";

const root = "https://pod.example/";
const url = `${root}slides/talk.ttl`;
const page = `${url}#slide-a%20b`;
const box = `${page}/object-one`;
const deleted = `${page}/object-two`;
const subject = "http://purl.org/dc/terms/subject";
const title = "http://purl.org/dc/terms/title";
const { literal, namedNode, blankNode } = DataFactory;
function extended(keyword = "Spring") {
  const store = buildDeck(url, {
    ...newDeck("Seasons"),
    description: "Draft",
    slides: [
      {
        ...newSlide("a b"),
        title: "Garden",
        objects: ["one", "two"].map((id) => ({
          id,
          x: 10,
          y: 20,
          width: 120,
          height: 30,
          text: id,
          group: "pair",
          entrance: "fade",
          entranceClick: 2,
        })),
        pointByPoint: true,
      },
    ],
  });
  const add = (id: string | ReturnType<typeof blankNode>, predicate = subject) =>
    SetFrom.subjectPredicate(
      new TermWrapper(typeof id === "string" ? namedNode(id) : id, store, DataFactory),
      predicate,
      TermAs.term,
      TermFrom.itself,
    );
  add(entities.Presentation.subject(url))
    .add(literal(keyword, "en"))
    .add(literal("Printemps", "fr"));
  add(page).add(namedNode(`${root}garden`));
  add(box).add(literal(42));
  const topic = blankNode();
  add(box).add(topic);
  add(topic, title).add(literal("Seeds"));
  add(deleted).add(literal("Remove with the box"));
  return store;
}

it("keeps additional properties with the presentation, slide and surviving object on a title edit", async () => {
  const source = extended();
  const deck = parseDeck(url, source);
  assert.isDefined(deck);
  const slide = deck.slides[0];
  assert.isDefined(slide);
  const edited = {
    ...deck,
    slides: [{ ...slide, title: "Garden plan", objects: slide.objects?.slice(0, 1) ?? [] }],
  };
  delete edited.description;
  const saved = buildDeck(url, edited);
  for (const entry of source) {
    if (entry.subject.value === deleted) expect(saved.has(entry)).toBe(false);
    else if (entry.predicate.value === subject || entry.predicate.value === title)
      expect(saved.has(entry)).toBe(true);
  }
  const read = await parseDeckDocument(url, await serializeDeck(url, edited));
  expect(read?.description).toBeUndefined();
  expect(read?.slides[0]).toMatchObject({ title: "Garden plan", pointByPoint: true });
  expect(read?.slides[0]?.objects?.[0]).toMatchObject({
    group: "pair",
    entrance: "fade",
    entranceClick: 2,
  });
  expect(JSON.stringify(read)).not.toContain("Printemps");
});

async function stored() {
  const storage = createMemoryStorage({ root, protocol: "solid" });
  const open = () => createDeckRepository(storage, { profile: `${root}profile/card#me` });
  const repository = open();
  await repository.initialise();
  await storage.create(repository.container, await serialize([...extended()]), {
    name: "talk.ttl",
    contentType: "text/turtle",
  });
  return { repo: repository, open, storage, read: await repository.read(url) };
}

it("keeps additional properties from the version being saved after draft recovery and a second edit", async () => {
  const { repo, storage, open, read } = await stored();
  const draft = { url, etag: read.etag, deck: decodeDeck(JSON.stringify(read.deck)) };
  const resumed = open();
  const first = await resumed.save(draft, { ...draft.deck, name: "Revision" });
  const second = await resumed.save(first, { ...first.deck, name: "Final" });
  const saved = await parseRdf(await (await storage.read(url)).text(), "text/turtle");
  expect(saved.match(null, namedNode(subject)).size).toBe(6);
  expect(saved.match(null, namedNode(title), literal("Seeds")).size).toBe(1);
  expect((await repo.read(url)).deck.name).toBe("Final");
  expect(second.deck.name).toBe("Final");
});

it.each([
  "opened",
  "restored",
])("retains the latest properties when the %s deck is rebased", async (state) => {
  const { storage, repo, read } = await stored();
  const deck = state === "opened" ? read.deck : parseDeck(url, extended());
  assert.isDefined(deck);
  const before = state === "opened" ? read : await repo.save(read, deck);
  await storage.write(url, await serialize([...extended("Autumn")]), {
    contentType: "text/turtle",
    ifMatch: before.etag,
  });
  const current = await repo.read(url);
  const edited = { ...deck, name: "Garden plan" };
  await repo.save({ ...current, deck: edited }, edited);
  const body = await (await storage.read(url)).text();
  expect(body).toContain("Autumn");
  expect(body).not.toContain("Spring");
  expect(body).toContain("Garden plan");
});

it("confirms a write containing blank values by reading back the same graph", async () => {
  const { storage, repo, read: current } = await stored();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => ({
    ...(await write(...args)),
    etagSource: "follow-up",
  }));
  const saved = await repo.save(current, { ...current.deck, name: "Garden plan" });
  expect(saved.deck.name).toBe("Garden plan");
  expect(await (await storage.read(url)).text()).toContain("Seeds");
});

it("maps properties to a moved presentation and keeps them out of unrelated files", () => {
  const moved = `${root}slides/new.ttl`;
  const deck = parseDeck(moved, extended());
  assert.isDefined(deck);
  const saved = buildDeck(moved, deck);
  expect(
    saved.match(namedNode(entities.Presentation.subject(moved)), namedNode(subject)).size,
  ).toBe(2);
  expect(saved.match(namedNode(box.replace(url, moved)), namedNode(subject)).size).toBe(2);
  expect(saved.match(namedNode(box)).size).toBe(0);
  expect(buildDeck(url, deck).match(null, namedNode(subject)).size).toBe(0);
});
