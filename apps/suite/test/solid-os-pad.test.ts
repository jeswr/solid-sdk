// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import { addIriTriple, addLiteralTriple, objectTerms } from "@jeswr/rdf-serialize/wrapper";
import { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { buildPad, changePad, readPad } from "../src/apps/notes/lib/solid-os-pad";

const url = "https://pod.example/alice/Wetland%20diary/index.ttl";
const id = `${url}#this`;
const first = `${id}_line0`;
const last = `${url}#id1798673959756`;
const alice = "https://pod.example/alice/profile/card#me";
const bob = "https://pod.example/bob/profile/card#me";
const dc = "http://purl.org/dc/elements/1.1/";
const next = "http://www.w3.org/ns/pim/pad#next";
const content = "http://rdfs.org/sioc/ns#content";
const sample = readFileSync(new URL("./fixtures/solid-os/pad.ttl", import.meta.url), "utf8");

async function savedPad() {
  const dataset = await parseRdf(sample, "text/turtle", { baseIRI: url });
  const line = new TermWrapper(last, dataset, DataFactory);
  return { file: { dataset, url, id, etag: '"v1"' }, line };
}

it("opens a mashlib 3.1.2 pad, following the cycle and preserving each writer", async () => {
  const { file, line } = await savedPad();
  expect(file.dataset.size).toBe(16);
  objectTerms(line, `${dc}author`).clear();
  addIriTriple(line, `${dc}author`, bob);
  addLiteralTriple(line, "https://example.org/comment", "Keep this");
  const pad = readPad(file);
  expect(pad.title).toBe("Shared Notes");
  expect(pad.lines).toEqual([
    { id: first, text: "Wetland survey", author: alice, indent: 0 },
    { id: last, text: "A curlew on the bank", author: bob, indent: 1 },
  ]);
  const changed = changePad(pad, { lines: ["Wetland survey", "Two curlews"] }, alice);
  const diff = [...file.dataset].filter((q) => !changed.has(q));
  expect(diff.map((q) => [q.subject.value, q.predicate.value])).toEqual([[last, content]]);
  expect(changed.size).toBe(file.dataset.size);
  expect(readPad({ ...file, dataset: changed }).lines[1]).toMatchObject({
    text: "Two curlews",
    author: bob,
    indent: 1,
  });
  expect(readPad(file)).toEqual(pad);
});

it("adds lines by splicing the last link and keeps the language of edited text", async () => {
  const { file, line } = await savedPad();
  objectTerms(line, content).clear();
  objectTerms(line, content).add(
    new TermWrapper(DataFactory.literal("Mer", "fr"), file.dataset, DataFactory),
  );
  const pad = readPad(file);
  const dataset = changePad(
    pad,
    {
      title: "Marshes",
      lines: ["Wetland survey", "Mer calme", "Tide", "Sunset"],
    },
    bob,
  );
  const updated = readPad({ ...file, dataset });
  expect(updated.title).toBe("Marshes");
  expect(updated.lines.map((l) => l.text)).toEqual([
    "Wetland survey",
    "Mer calme",
    "Tide",
    "Sunset",
  ]);
  expect(updated.lines.slice(2).map((l) => l.author)).toEqual([bob, bob]);
  expect([...dataset].find((q) => q.object.value === "Mer calme")?.object).toMatchObject({
    language: "fr",
  });
  expect(
    [...file.dataset]
      .filter((q) => !dataset.has(q))
      .map((q) => q.predicate.value)
      .sort(),
  ).toEqual([`${dc}title`, content, next].sort());
});

it("creates a circular pad and supports the original thisPad fragment and an empty cycle", () => {
  const id = `${url}#thisPad`;
  const dataset = buildPad(id, "Estuary", ["Avocet", "Lapwing"], bob);
  const file = { url, id, dataset, etag: null };
  const pad = readPad(file);
  expect(pad.title).toBe("Estuary");
  expect(pad.lines.map((l) => [l.author, l.text])).toEqual([
    [bob, "Avocet"],
    [bob, "Lapwing"],
  ]);
  expect(readPad({ ...file, dataset: buildPad(id, "", [], alice) }).lines[0]?.text).toBe("");
  const empty = new Store();
  const head = new TermWrapper(id, empty, DataFactory);
  addIriTriple(head, next, id);
  const old = readPad({ ...file, dataset: empty });
  expect(old.title).toBe("Notepad");
  expect(old.lines).toEqual([]);
  const changed = changePad(old, { lines: ["New"] }, alice);
  expect(readPad({ ...file, dataset: changed }).lines[0]?.text).toBe("New");
});

it.each([
  "missing",
  "foreign",
  "fork",
  "cycle",
  "content",
  "literal",
])("refuses an unsafe pad with %s", async (problem) => {
  const { file, line } = await savedPad();
  if (problem !== "fork" && problem !== "content") objectTerms(line, next).clear();
  if (problem === "foreign") addIriTriple(line, next, bob);
  if (problem === "fork" || problem === "cycle") addIriTriple(line, next, first);
  if (problem === "content") objectTerms(line, content).clear();
  if (problem === "literal") addLiteralTriple(line, next, first);
  expect(() => readPad(file)).toThrow();
});

it("does not remove someone else's lines or flatten two lines into one", async () => {
  const { file } = await savedPad();
  const pad = readPad(file);
  expect(() => changePad(pad, { lines: ["Missing"] }, alice)).toThrow();
  expect(() => changePad(pad, { lines: ["A\nB", "C"] }, alice)).toThrow();
  expect(() => buildPad(id, "Title", ["New\rline"], alice)).toThrow();
  expect(changePad(pad, {}, alice).size).toBe(16);
});

it("never treats a link as line text or clears it during a save", async () => {
  const { file, line } = await savedPad();
  const original = readPad(file);
  objectTerms(line, content).clear();
  addIriTriple(line, content, bob);
  expect(() => readPad(file)).toThrow(/text/);
  expect(() => changePad(original, { lines: ["A", "B"] }, alice)).toThrow(/text/);
  expect([...objectTerms(line, content)].map((term) => term.value)).toEqual([bob]);
});
