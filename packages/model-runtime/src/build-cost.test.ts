// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  type DefineModelOptions,
  defineModel,
  type ManifestEntity,
  type ManifestField,
  MigrationError,
  type ModelManifest,
} from "./index.js";

const ns = "https://cost.example/";
const title: ManifestField = {
  name: "title",
  predicate: `${ns}title`,
  kind: "literal",
  datatype: "xsd:string",
  aliasPredicates: [`${ns}legacy`],
};
function model(fields: ManifestField[], withSibling = true, options: DefineModelOptions = {}) {
  const owner: ManifestEntity = {
    name: "Entry",
    subject: { convention: "self" },
    typeIris: [`${ns}Entry`],
    fields,
  };
  const manifest: ModelManifest = {
    manifestVersion: 1,
    runtime: { name: "@jeswr/model-runtime", major: 0 },
    prefixes: {},
    entities: [
      owner,
      {
        ...owner,
        name: "Other",
        typeIris: [`${ns}Other`],
        aliasTypeIris: [`${ns}Old`],
        fields: [],
      },
    ],
  };
  if (!withSibling) manifest.entities.pop();
  const entry = defineModel(manifest, options).entities.Entry;
  if (!entry) throw new Error("missing entry");
  return entry;
}

describe("fresh flat builds", () => {
  it.each([1, 100])("uses only the result store for each of %i builds with alias owners", (n) => {
    const entry = model([
      title,
      {
        name: "amount",
        predicate: `${ns}amount`,
        kind: "literal",
        datatype: "xsd:decimal",
        decimal: "exact",
      },
      { name: "ref", predicate: `${ns}ref`, kind: "iri" },
    ]);
    const input = {
      title: "A\u0000B",
      amount: "+09007199254740993.010",
      ref: "HTTPS://ExAmPlE:443/a/../b",
    };
    const matches = vi.spyOn(Store.prototype, "match");
    const adds = vi.spyOn(Store.prototype, "addQuad");
    const stores: Store[] = [];
    try {
      for (let i = 0; i < n; i++) stores.push(entry.build(`${ns}${i}`, input));
      const written = new Set(adds.mock.contexts);
      expect(written.size).toBe(n);
      expect(stores.every((store) => written.has(store))).toBe(true);
      expect(adds).toHaveBeenCalledTimes(n * 4);
      expect(matches.mock.calls.filter((args) => !args[0])).toHaveLength(0);
      expect(matches.mock.calls.length).toBeLessThanOrEqual(n * 4);
    } finally {
      matches.mockRestore();
      adds.mockRestore();
    }
    const last = stores.at(-1) as Store;
    expect(entry.parse(`${ns}${n - 1}`, last)).toEqual({ ...input, title: "AB" });
    expect(last.countQuads(null, `${ns}legacy`, null, null)).toBe(0);
    expect(() => entry.build(ns, { ...input, amount: 3.14 })).toThrow(TypeError);
    expect(last.size).toBe(4);
  });

  it("still clears a shared predicate on an omitted later field", () => {
    const first = { ...title, aliasPredicates: [] };
    const entry = model([first, { ...first, name: "second" }]);
    expect(entry.parse(ns, entry.build(ns, { title: "gone" }))).toEqual({});
    expect(entry.parse(ns, entry.build(ns, { title: "gone", second: "last" }))).toEqual({
      title: "last",
      second: "last",
    });
  });

  // sst-342a: a fresh build has no alias terms to migrate, so a large set must not run
  // the next field's no-op migration audit into its 10,000-read budget.
  it("builds a large collection without a no-op migration audit", () => {
    const fields = [
      { ...title, name: "tags", predicate: `${ns}tags`, aliasPredicates: [], collection: "set" },
      title,
    ] satisfies ManifestField[];
    const entry = model(fields);
    const tags = Array.from({ length: 5100 }, (_, i) => String(i));
    const matches = vi.spyOn(Store.prototype, "match");
    let store: Store;
    try {
      store = entry.build(ns, { tags, title: "after" });
      expect(matches.mock.calls.filter((args) => !args[0])).toHaveLength(0);
    } finally {
      matches.mockRestore();
    }
    expect(store.countQuads(ns, `${ns}tags`, null, null)).toBe(5100);
    expect(entry.parse(ns, store)).toMatchObject({ title: "after" });
    // A custom factory keeps the full audit and its budget.
    const custom = model(fields, true, { factory: { ...DataFactory } });
    expect(() => custom.build(ns, { tags, title: "after" })).toThrow(MigrationError);
  });

  // Review dec16-L5-pr896-A finding 3: serialisation canonicalises the whole store, and
  // a store with no alias term anywhere has nothing to canonicalise.
  it("serialises a large built store without a no-op whole-store audit", async () => {
    const fields = [
      { ...title, name: "tags", predicate: `${ns}tags`, aliasPredicates: [], collection: "set" },
      title,
    ] satisfies ManifestField[];
    const entry = model(fields);
    const tags = Array.from({ length: 5100 }, (_, i) => String(i));
    const turtle = await entry.serialize(ns, { tags, title: "after" });
    const parsed = new Store(new Parser({ baseIRI: ns }).parse(turtle));
    expect(parsed.countQuads(ns, `${ns}tags`, null, null)).toBe(5100);
    expect(entry.parse(ns, parsed)).toMatchObject({ title: "after" });
    const built = entry.build(ns, { tags, title: "after" });
    const size = built.size;
    expect(await entry.storeToTurtle(built)).toBe(turtle);
    expect(built.size).toBe(size);
    // One alias term anywhere in the store brings back the full audit and its budget.
    built.addQuad(
      DataFactory.namedNode(`${ns}other`),
      DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
      DataFactory.namedNode(`${ns}Old`),
    );
    await expect(async () => entry.storeToTurtle(built)).rejects.toThrow(MigrationError);
    const aliased = entry.build(ns, { tags, title: "after" });
    aliased.addQuad(
      DataFactory.namedNode(`${ns}other`),
      DataFactory.namedNode(`${ns}legacy`),
      DataFactory.literal("old"),
    );
    await expect(async () => entry.storeToTurtle(aliased)).rejects.toThrow(MigrationError);
    // A custom factory keeps the full audit and its budget.
    const custom = model(fields, true, { factory: { ...DataFactory } });
    await expect(async () => custom.serialize(ns, { tags, title: "after" })).rejects.toThrow(
      MigrationError,
    );
  });

  it("serialises byte for byte as the full audit does when nothing needs migrating", async () => {
    const fields = [
      { ...title, name: "tags", predicate: `${ns}tags`, aliasPredicates: [], collection: "set" },
      title,
    ] satisfies ManifestField[];
    const data = { tags: ["b", "a", "c"], title: "after" };
    const custom = model(fields, true, { factory: { ...DataFactory } });
    expect(await model(fields).serialize(ns, data)).toBe(await custom.serialize(ns, data));
  });

  it("still audits a live edit of a large built store (documented limit)", () => {
    const fields = [
      { ...title, name: "tags", predicate: `${ns}tags`, aliasPredicates: [], collection: "set" },
      title,
    ] satisfies ManifestField[];
    const entry = model(fields);
    const tags = Array.from({ length: 5100 }, (_, i) => String(i));
    const store = entry.build(ns, { tags, title: "after" });
    const before = [...store];
    // Live edits keep the migration audit even when it is a no-op (write-cost.test.ts);
    // a large typed dataset can exhaust its budget. The store is left unchanged.
    expect(() => Object.assign(new entry.Wrapper(ns, store, DataFactory), { title: "x" })).toThrow(
      MigrationError,
    );
    expect([...store]).toEqual(before);
  });

  it("builds a large composite document beside alias owners", () => {
    const plain = { ...title, aliasPredicates: [] };
    const instance = defineModel({
      manifestVersion: 1,
      runtime: { name: "@jeswr/model-runtime", major: 0 },
      prefixes: {},
      entities: [
        {
          name: "Doc",
          kind: "composite",
          root: "root",
          nodes: [
            {
              name: "root",
              typeIris: [`${ns}Root`],
              fragment: "it",
              fields: [
                plain,
                { name: "child", predicate: `${ns}child`, kind: "nested", node: "child" },
              ],
            },
            {
              name: "child",
              typeIris: [`${ns}Child`],
              fragment: "child",
              fields: [
                { ...plain, name: "tags", predicate: `${ns}tags`, collection: "set" },
                { ...plain, name: "label", predicate: `${ns}label` },
              ],
            },
          ],
        },
        {
          name: "Other",
          subject: { convention: "self" },
          typeIris: [`${ns}Other`],
          aliasTypeIris: [`${ns}Old`],
          fields: [{ ...title, name: "other", predicate: `${ns}other` }],
        },
      ],
    });
    const doc = instance.entities.Doc;
    if (!doc) throw new Error("missing Doc");
    const tags = Array.from({ length: 5100 }, (_, i) => String(i));
    const url = `${ns}doc`;
    const store = doc.build(url, { title: "root", tags, label: "child" });
    expect(store.countQuads(`${url}#child`, `${ns}tags`, null, null)).toBe(5100);
    expect(store.countQuads(`${url}#child`, `${ns}label`, null, null)).toBe(1);
    expect(store.countQuads(`${url}#it`, `${ns}child`, `${url}#child`, null)).toBe(1);
    expect(store.countQuads(null, `${ns}legacy`, null, null)).toBe(0);
  });

  it("still checks fixed values on completed builds and stages edits before migration", () => {
    const entry = model([
      {
        ...title,
        hasValue: {
          term: {
            kind: "literal",
            value: "fixed",
            datatype: "http://www.w3.org/2001/XMLSchema#string",
          },
          severity: "Violation",
        },
      },
    ]);
    expect(() => entry.build(ns, { title: "wrong" })).toThrow(TypeError);
    expect(entry.parse(ns, entry.build(ns, { title: "fixed" }))).toEqual({ title: "fixed" });
    const store = new Store(new Parser().parse(`<${ns}> a <${ns}Entry>; <${ns}legacy> "fixed" .`));
    const before = [...store];
    const view = new entry.Wrapper(ns, store, DataFactory);
    expect(() => Object.assign(view, { title: "wrong" })).toThrow(TypeError);
    expect([...store]).toEqual(before);
  });
});

describe("migration equivalence", () => {
  it("retains subclass evidence outside an otherwise isolated subject", () => {
    const entry = model([title]);
    const parents = Array.from({ length: 10000 }, (_, i) => `ex:Parent${i}`).join(", ");
    const store = new Store(
      new Parser().parse(`
      @prefix ex: <${ns}> .
      ex:doc a ex:Entry; ex:legacy "before" .
      ex:Entry <http://www.w3.org/2000/01/rdf-schema#subClassOf> ${parents} .
    `),
    );
    // Checking whether ex:doc is also an Other exhausts the shared budget.
    const view = new entry.Wrapper(`${ns}doc`, store, DataFactory);
    expect(() => Object.assign(view, { title: "after" })).toThrow(MigrationError);
    expect(store.size).toBe(10002);
    expect(store.getObjects(`${ns}doc`, `${ns}legacy`, null)[0]?.value).toBe("before");
    expect(store.countQuads(null, title.predicate, null, null)).toBe(0);
  });

  it("keeps the original class walk order near the shared read limit", () => {
    // N3 orders objects by term ID. Copying visits the early subject's second
    // predicate first, so Additional precedes Entry in the audit snapshot.
    const entry = model(
      [
        { ...title, name: "tags", predicate: `${ns}tags`, aliasPredicates: [], collection: "set" },
        title,
      ],
      false,
    );
    const tags = Array.from({ length: 4995 }, (_, i) => `"${i}"`).join(", ");
    const store = new Store(
      new Parser().parse(`
      @prefix ex: <${ns}> .
      ex:early ex:p ex:x . ex:late ex:p ex:Entry . ex:early ex:q ex:Additional .
      ex:doc a ex:Entry, ex:Additional; ex:tags ${tags} .
    `),
    );
    const view = new entry.Wrapper(`${ns}doc`, store, DataFactory);
    expect(() => Object.assign(view, { title: "Too many reads" })).toThrow(MigrationError);
    expect(store.countQuads(null, title.predicate, null, null)).toBe(0);
  });

  it("does not silently migrate overlapping aliases introduced after admission", () => {
    const instance = defineModel({
      manifestVersion: 1,
      runtime: { name: "@jeswr/model-runtime", major: 0 },
      prefixes: {},
      entities: [
        {
          name: "Entry",
          subject: { convention: "self" },
          typeIris: [`${ns}Entry`],
          fields: [
            title,
            { ...title, aliasPredicates: [], name: "later", predicate: `${ns}later` },
          ],
        },
      ],
    });
    const owner = instance.manifest.entities[0];
    const entry = instance.entities.Entry;
    if (!entry || !owner || owner.kind === "composite" || !owner.fields[1])
      throw new Error("missing owner");
    owner.fields[1].aliasPredicates = [title.predicate];
    expect(() => entry.build(ns, { title: "first", later: "second" })).toThrow(MigrationError);
    owner.aliasTypeIris = ["relative"];
    expect(() => entry.build(ns, {})).toThrow(TypeError);
    const store = new Store();
    expect(() => new entry.Wrapper(ns, store, DataFactory).mark()).toThrow(TypeError);
    expect(store.size).toBe(0);
  });
});
