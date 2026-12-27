// AUTHORED-BY GPT-6.3 Astra
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { type DatasetCore, parseRdf, type Term } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/shacl-forms";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { eraseForm, restoreForm, trashForm } from "../src/apps/forms/lib/data/remove";
import { preserveProperties } from "../src/apps/forms/lib/data/retained";
import { newPictureName } from "../src/apps/forms/lib/files";
import { pictureUrl } from "../src/apps/forms/lib/form-url";
import { literal, withRight } from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import { createWacPod } from "./forms-pod";

const { namedNode, blankNode, literal: text } = DataFactory;
const comment = "http://www.w3.org/2000/01/rdf-schema#comment";
const schema = "https://schema.org/";
const sh = "http://www.w3.org/ns/shacl#";
const values = (graph: DatasetCore, subject: string | Term, property: string) =>
  SetFrom.subjectPredicate(
    new TermWrapper(typeof subject === "string" ? namedNode(subject) : subject, graph, DataFactory),
    property,
    TermAs.term,
    TermFrom.itself,
  );
const readOne = (graph: DatasetCore, subject: string | Term, property: string) =>
  [...values(graph, subject, property)][0] as Term;
const propertyOf = (graph: DatasetCore, path: string) =>
  [...graph.match(null, namedNode(`${sh}path`), namedNode(path))][0]?.subject as Term;

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

async function setup() {
  const { pod, session, ready } = createWacPod();
  await ready;
  const library = await openForms(session());
  let number = 0;
  const model = buildForm(
    "https://example.org/new.ttl#form",
    { label: "Poll" },
    [
      ["choice", "Which colour?", { options: [literal("Red"), literal("Blue")], shuffle: true }],
      ["text", "Why?"],
    ],
    () => String(++number),
  );
  const read = async (url: string) =>
    new Store([
      ...(await parseRdf(await (await pod.fetch(url)).text(), "text/turtle", { baseIRI: url })),
    ]);
  const write = async (url: string, graph: Store) => {
    const result = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serialize(graph),
    });
    expect(result.ok).toBe(true);
  };
  return { ...library, model, pod, read, write };
}

it("keeps additional properties on the form, reordered questions and their pictures and choices", async () => {
  const { store, model, read, write, access } = await setup();
  const made = await store.create(model);
  const { shape } = made.model;
  const name = newPictureName("image/png") as string;
  await access.pictures(shape);
  await store.addPicture(made.model, name, new Blob(["red"], { type: "image/png" }));
  const picture = { name, width: 12, height: 12, description: "A red square" };
  const { url } = await store.save(made, { ...made.model, picture });
  const path = model.fields[0]?.path as string;
  const graph = await read(url);
  values(graph, shape, comment).add(text("About the form"));
  values(graph, propertyOf(graph, path), comment).add(text("About this question", "en"));
  values(graph, `${url}#picture`, `${schema}caption`).add(text("Square"));
  values(graph, `${url}#1-choices`, `${schema}description`).add(text("Our colours"));
  const note = blankNode();
  values(graph, url, `${schema}about`).add(note);
  values(graph, note, `${schema}name`).add(text("Art"));
  await write(url, graph);

  const [listed] = (await store.list()).forms;
  if (!listed) throw new Error("Expected the form");
  const edited = await store.save(listed, {
    ...listed.model,
    label: "New title",
    fields: [...listed.model.fields].reverse().map((field, order) => ({ ...field, order })),
  });
  const gone = await trashForm({ store, access }, edited);
  const { stored: restored } = await restoreForm({ store, access }, gone.stored);
  expect(restored.model.label).toBe("New title");
  expect(restored.model.picture).toEqual(picture);
  expect(restored.model.fields[1]).toMatchObject({ path, shuffle: true });
  const again = await read(url);
  expect(readOne(again, shape, comment)?.value).toBe("About the form");
  expect(
    readOne(again, propertyOf(again, path), comment)?.equals(text("About this question", "en")),
  ).toBe(true);
  expect(readOne(again, `${url}#picture`, `${schema}caption`)?.value).toBe("Square");
  expect(readOne(again, `${url}#1-choices`, `${schema}description`)?.value).toBe("Our colours");
  expect(readOne(again, readOne(again, url, `${schema}about`), `${schema}name`).value).toBe("Art");

  const { picture: _picture, ...bare } = restored.model;
  const off = await store.save(restored, {
    ...bare,
    fields: bare.fields.map(({ shuffle: _shuffle, ...field }) => field),
  });
  expect(off.model.picture).toBeUndefined();
  expect(off.model.fields[1]?.shuffle).toBeUndefined();
});

it("keeps the metadata and file of a picture used by another version of Forms", async () => {
  const { store, model, access, read, write, pod } = await setup();
  const {
    url,
    model: { shape },
  } = await store.create(model);
  const name = newPictureName("image/png") as string;
  await access.pictures(shape);
  await store.addPicture({ shape }, name, new Blob(["blue"], { type: "image/png" }));
  const graph = await read(url);
  const extra = `${url}#illustration`;
  values(graph, extra, `${schema}identifier`).add(text(name));
  values(graph, extra, `${schema}description`).add(text("A blue square"));
  await write(url, graph);
  const before = await store.read(url);
  const saved = await store.save(before, { ...before.model, label: "Edited" }, true);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
  await store.tidyPictures(saved);
  expect(pod.has(pictureUrl(shape, name))).toBe(true);
  expect(readOne(await read(url), extra, `${schema}description`)?.value).toBe("A blue square");
});

it("keeps additional private quiz properties only in the answer key when editing marks", async () => {
  const { store, model, read, write } = await setup();
  const quiz = {
    ...model,
    quiz: { shown: false },
    fields: model.fields.map((field, i) => (i ? field : withRight(field, ["Red"]))),
  };
  const { url } = await store.create(quiz);
  const key = url.replace("/forms/", "/forms/marks/");
  const graph = await read(key);
  values(graph, `${key}#1-right`, `${schema}description`).add(text("Private reason"));
  await write(key, graph);
  const before = await store.read(url);
  await store.save(before, {
    ...before.model,
    fields: before.model.fields.map((field, i) => (i ? field : withRight(field, ["Blue"]))),
  });
  expect(readOne(await read(key), `${key}#1-right`, `${schema}description`)?.value).toBe(
    "Private reason",
  );
  expect(await serialize(await read(url))).not.toContain("Private reason");
});

it("keeps a file still used elsewhere in the same document after its header picture is removed", async () => {
  const { store, access, model, read, write, pod } = await setup();
  const made = await store.create(model);
  const name = newPictureName("image/png") as string;
  const { shape } = made.model;
  const url = pictureUrl(shape, name);
  await access.pictures(shape);
  await store.addPicture({ shape }, name, new Blob(["green"], { type: "image/png" }));
  await store.save(made, { ...made.model, picture: { name, width: 12, height: 12 } });
  const graph = await read(made.url);
  values(graph, made.url, `${schema}thumbnailUrl`).add(namedNode(url));
  await write(made.url, graph);
  const before = await store.read(made.url);
  await store.save(before, made.model);
  expect(pod.has(url)).toBe(true);
});

it("keeps notes on surviving choices and declaration nodes when the question changes", async () => {
  const { store, model, read, write } = await setup();
  const {
    url,
    model: { shape },
  } = await store.create({ ...model, prefixes: { schema } });
  const graph = await read(url);
  const path = model.fields[0]?.path as string;
  const choice = (data: DatasetCore) => readOne(data, propertyOf(data, path), `${sh}in`);
  const prefix = (data: DatasetCore) => readOne(data, shape, `${sh}declare`);
  values(graph, choice(graph), comment).add(text("Warm"));
  values(graph, prefix(graph), "http://www.w3.org/1999/02/22-rdf-syntax-ns#type").add(
    namedNode(`${schema}DefinedTerm`),
  );
  values(graph, url, `${schema}about`).add(propertyOf(graph, path));
  await write(url, graph);
  const before = await store.read(url);
  const result = await store.save(before, { ...before.model, label: "Colours" });
  const after = await read(url);
  expect(readOne(after, choice(after), comment)?.value).toBe("Warm");
  expect(readOne(after, url, `${schema}about`)?.equals(propertyOf(after, path))).toBe(true);
  expect(
    readOne(after, prefix(after), "http://www.w3.org/1999/02/22-rdf-syntax-ns#type")?.value,
  ).toBe(`${schema}DefinedTerm`);
  await store.save(result, { ...result.model, fields: result.model.fields.slice(1) });
  const removed = await read(url);
  expect(readOne(removed, url, `${schema}about`)).toBeUndefined();
  expect(await serialize(removed)).not.toContain("Warm");
});

it("keeps other subjects intact even when their metadata resembles part of a shape", () => {
  const source = new Store();
  const other = "https://example.org/details";
  const path = namedNode(`${schema}name`);
  const field = blankNode();
  values(source, other, `${sh}property`).add(field);
  values(source, field, `${sh}path`).add(path);
  values(source, field, `${sh}in`).add(blankNode());
  values(source, other, `${sh}declare`).add(blankNode());
  const next = new Store();
  preserveProperties(source, new Store(), next);
  expect(next.size).toBe(source.size);
  for (const item of source) expect(next.has(item)).toBe(true);
});

it("preserves properties when a save starts with only the model and version", async () => {
  const { store, model, read, write } = await setup();
  const form = await store.create(model);
  const graph = await read(form.url);
  values(graph, form.model.shape, comment).add(text("Kept with the form"));
  await write(form.url, graph);
  const { source: _source, ...before } = await store.read(form.url);
  await store.save(before, { ...before.model, label: "Changed" });
  expect(readOne(await read(form.url), form.model.shape, comment)?.value).toBe(
    "Kept with the form",
  );
  await expect(store.save(before, { ...before.model, label: "Stale" })).rejects.toThrow(/changed/);
});

it.each([
  true,
  false,
])("removes only the recorded private quiz key, replaced %s", async (replace) => {
  const library = await setup();
  const { store, model, read, write, pod } = library;
  const saved = await store.create({
    ...model,
    quiz: { shown: false },
    fields: model.fields.map((field, i) => (i ? field : withRight(field, ["Red"]))),
  });
  const key = saved.url.replace("/forms/", "/forms/marks/");
  const { stored } = await trashForm(library, saved);
  expect(await (await pod.fetch(stored.url)).text()).not.toContain("marks/");
  if (replace) {
    const graph = await read(key);
    values(graph, key, comment).add(text("Private note"));
    await write(key, graph);
  }
  const left: string[] = [];
  await eraseForm(library, stored, (urls) => left.push(...urls));
  expect(pod.has(key)).toBe(replace);
  expect(left.includes(key)).toBe(replace);
});
