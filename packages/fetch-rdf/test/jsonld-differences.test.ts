// AUTHORED-BY Codex GPT-6.1-Sol
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { describe, expect, it } from "vitest";
import { parseRdf } from "../src/index.js";

type Json = Record<string, unknown>;
const V = "urn:example:";
const first = "http://www.w3.org/1999/02/22-rdf-syntax-ns#first";
const rest = "http://www.w3.org/1999/02/22-rdf-syntax-ns#rest";
const nil = { id: "http://www.w3.org/1999/02/22-rdf-syntax-ns#nil" };
const context = {
  "@vocab": V,
  id: "@id",
  type: "@type",
  set: "@set",
  list: "@list",
  graph: "@graph",
  none: "@none",
  map: { "@id": "map", "@container": "@index" },
  byId: { "@id": "byId", "@container": "@id" },
  byType: { "@id": "byType", "@container": "@type" },
  own: { "@id": "own", "@container": "@index", "@index": "key" },
  tasks: { "@id": "tasks", "@container": "@list" },
  g: { "@id": "g", "@container": "@graph" },
  T: { "@id": "T", "@context": { x: `${V}scoped` } },
  p: { "@id": "p", "@context": { x: `${V}scoped` } },
};

// Compare all statements, including graph names and links to empty nodes.
function sameDataset(actual: DatasetCore, expected: DatasetCore): boolean {
  const match = (left: Quad[], right: Quad[], names: Map<string, string>): boolean => {
    const [quad, ...rest] = left;
    if (!quad) return right.length === 0;
    return right.some((candidate, index) => {
      const next = new Map(names);
      const term = (a: Term, b: Term) => {
        if (a.termType !== "BlankNode") return a.equals(b);
        if (b.termType !== "BlankNode") return false;
        if (next.has(a.value)) return next.get(a.value) === b.value;
        if ([...next.values()].includes(b.value)) return false;
        next.set(a.value, b.value);
        return true;
      };
      return (
        term(quad.subject, candidate.subject) &&
        term(quad.predicate, candidate.predicate) &&
        term(quad.object, candidate.object) &&
        term(quad.graph, candidate.graph) &&
        match(
          rest,
          right.filter((_, at) => at !== index),
          next,
        )
      );
    });
  };
  return actual.size === expected.size && match([...actual], [...expected], new Map());
}

const inputs = {
  string: (text: string) => text,
  buffered: (text: string) => new Response(text).body as ReadableStream<Uint8Array>,
  "one-byte chunks": (text: string) => {
    const bytes = new TextEncoder().encode(text);
    let at = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at < bytes.length) controller.enqueue(bytes.slice(at, ++at));
        else controller.close();
      },
    });
  },
};

async function equivalent(
  body: Json,
  plain: Json,
  input: (text: string) => string | ReadableStream<Uint8Array>,
) {
  const document = (value: Json) =>
    JSON.stringify({ "@context": context, id: `${V}root`, ...value });
  const expected = await parseRdf(document(plain), "application/ld+json");
  const actual = await parseRdf(input(document(body)), "application/ld+json");
  expect(sameDataset(actual, expected)).toBe(true);
}

describe.each(Object.entries(inputs))("JSON-LD differences: %s", (_name, input) => {
  it("keeps the fallback property IRI after suppressing its old scope", () =>
    equivalent(
      {
        "@context": {
          ...context,
          p: { "@id": `${V}p`, "@context": {} },
          U: { "@id": `${V}U`, "@context": { p: `${V}inner` } },
        },
        p: [{ type: "U", p: [{ p: {} }] }],
      },
      { [`${V}p`]: { type: `${V}U`, [`${V}inner`]: { [`${V}p`]: { id: "_:empty" } } } },
      input,
    ));
  it("keeps the special none entry in each node map", async () => {
    for (const key of ["map", "byId", "byType", "own"]) {
      await equivalent({ [key]: { "@none": { x: 9 } } }, { [`${V}${key}`]: { x: 9 } }, input);
      await equivalent({ [key]: { "@none": {} } }, { [`${V}${key}`]: { id: "_:empty" } }, input);
    }
  });
  it("keeps a property scope at a deeper node after a type replaces it", () =>
    equivalent(
      {
        "@context": {
          ...context,
          p: { "@id": `${V}p`, "@context": { x: `${V}scoped`, "@propagate": false } },
          U: { "@id": `${V}U`, "@context": { p: `${V}p` } },
        },
        type: "U",
        q: { p: [{ x: 9 }] },
      },
      { type: `${V}U`, q: { [`${V}p`]: { [`${V}scoped`]: 9 } } },
      input,
    ));
  it("does not add a wrapper node for a keyword index containing an array", () =>
    equivalent(
      { map: { "@set": [{ id: `${V}node` }] } },
      { [`${V}map`]: { id: `${V}node` } },
      input,
    ));
  it.each([
    "@set",
    "@list",
    "@graph",
    "@reverse",
    "@none",
  ])("keeps keyword spelling %s as an index key", (key) =>
    equivalent({ map: { [key]: { set: [{ x: 9 }] } } }, { [`${V}map`]: { x: 9 } }, input));
  it.each([
    "g",
    "p",
    "set",
    "graph",
    "map",
    "byId",
  ])("keeps graph map key %s as data", async (key) => {
    for (const kind of ["@id", "@index"]) {
      await equivalent(
        {
          "@context": {
            ...context,
            "@base": "https://base.example/",
            graphs: { "@id": `${V}graphs`, "@container": ["@graph", kind] },
          },
          graphs: { [key]: { q: { x: 9 } } },
        },
        {
          [`${V}graphs`]: {
            ...(kind === "@id" && { id: `https://base.example/${key}` }),
            graph: { q: { x: 9 } },
          },
        },
        input,
      );
    }
  });
  it("keeps a graph-container term used as an index key as data", () =>
    equivalent(
      {
        "@context": {
          id: "@id",
          type: "@type",
          e: `${V}e`,
          T: { "@id": `${V}T`, "@context": { d: { "@id": `${V}d`, "@container": "@index" } } },
          U: {
            "@id": `${V}U`,
            "@context": { b: { "@id": `${V}b`, "@container": ["@graph", "@id"] } },
          },
        },
        e: [{ type: ["T", "U"], d: { b: { "@set": [{ e: [9] }] } } }],
      },
      { [`${V}e`]: { type: [`${V}T`, `${V}U`], [`${V}d`]: { [`${V}e`]: 9 } } },
      input,
    ));

  it.each([
    "g",
    "p",
    "set",
    "graph",
    "map",
    "byId",
  ])("does not apply the term definition of index key %s", (key) =>
    equivalent(
      { map: { [key]: { set: [{ x: [9] }, { "@context": {}, q: {} }] } } },
      { [`${V}map`]: [{ x: 9 }, { q: { id: "_:empty" } }] },
      input,
    ));

  it.each([
    "g",
    "p",
    "set",
    "graph",
    "map",
    "byId",
  ])("keeps an identifier map key named %s as data", (key) =>
    equivalent(
      {
        "@context": { ...context, "@base": "https://base.example/" },
        byId: { [key]: { set: [{ x: [9] }] } },
      },
      { [`${V}byId`]: { id: `https://base.example/${key}`, x: 9 } },
      input,
    ));

  it.each([
    "g",
    "p",
    "map",
    "byId",
  ])("does not apply the property scope of type map key %s", (key) =>
    equivalent(
      { byType: { [key]: { set: [{ x: [9] }] } } },
      { [`${V}byType`]: { type: `${V}${key}`, x: 9 } },
      input,
    ));

  it("does not treat a JSON-typed map key as a JSON property", () =>
    equivalent(
      {
        "@context": { ...context, json: { "@id": `${V}json`, "@type": "@json" } },
        map: { json: { set: [{ x: 9 }] } },
      },
      { [`${V}map`]: { x: 9 } },
      input,
    ));

  it.each([
    {},
    { "@id": `${V}a` },
    `${V}a`,
  ])("does not restore a removed array scope with replacement %j", (replacement) =>
    equivalent(
      {
        "@context": {
          ...context,
          a: { "@id": `${V}a`, "@context": { "@vocab": "urn:removed:", "@propagate": false } },
          U: { "@id": `${V}U`, "@context": { a: replacement } },
        },
        q: { list: [{ type: "U", a: [{ e: {} }] }] },
      },
      { q: { [first]: { type: `${V}U`, [`${V}a`]: { e: { id: "_:empty" } } }, [rest]: nil } },
      input,
    ));

  it("keeps map entries in their enclosing graph", () =>
    equivalent(
      { g: { map: { a: { x: 1 } } } },
      { [`${V}g`]: { graph: { [`${V}map`]: { x: 1 } } } },
      input,
    ));

  it("carries a type context into index map entries", () =>
    equivalent(
      { type: "T", map: { a: { x: 1 } } },
      { type: "T", [`${V}map`]: { [`${V}scoped`]: 1 } },
      input,
    ));

  it.each<[string, Json, Json]>([
    [
      "identifier maps",
      { type: ["T"], byId: { [`${V}a`]: [{ x: 1 }, { id: `${V}b`, x: 2 }] } },
      {
        type: "T",
        [`${V}byId`]: [
          { id: `${V}a`, [`${V}scoped`]: 1 },
          { id: `${V}b`, [`${V}scoped`]: 2 },
        ],
      },
    ],
    [
      "nested index maps",
      { type: "T", map: { a: { x: 1, map: { b: { x: 2 } }, q: { x: 3 } } } },
      {
        type: "T",
        [`${V}map`]: { [`${V}scoped`]: 1, [`${V}map`]: { [`${V}scoped`]: 2 }, q: { x: 3 } },
      },
    ],
    [
      "lists in entries",
      { type: "T", map: { a: { x: 1, tasks: [{ x: 2 }] } } },
      { type: "T", [`${V}map`]: { [`${V}scoped`]: 1, tasks: [{ x: 2 }] } },
    ],
    [
      "sets in entries",
      { type: "T", map: { a: { set: [{ x: 1 }] } } },
      { type: "T", [`${V}map`]: { x: 1 } },
    ],
    [
      "recursive property sets",
      { p: { "@context": { x: `${V}local` }, p: { set: [{ x: 1 }] } } },
      { [`${V}p`]: { [`${V}p`]: { [`${V}scoped`]: 1 } } },
    ],
    [
      "recursive property lists",
      { p: { "@context": { x: `${V}local` }, p: { list: [{ x: 1 }] } } },
      { [`${V}p`]: { [`${V}p`]: { list: [{ [`${V}scoped`]: 1 }] } } },
    ],
    ["empty maps and nulls", { map: {}, byId: {}, byType: {}, own: {}, q: null }, {}],
    [
      "an empty list in a graph",
      { g: { map: { a: { tasks: [] } } } },
      {
        [`${V}g`]: {
          graph: {
            [`${V}map`]: {
              [`${V}tasks`]: { id: "http://www.w3.org/1999/02/22-rdf-syntax-ns#nil" },
            },
          },
        },
      },
    ],
  ])("applies contexts correctly for %s", (_name, body, plain) => equivalent(body, plain, input));

  it("reapplies a non-propagating property scope through an array", () => {
    const c = {
      ...context,
      p: { "@id": "p", "@context": { "@propagate": false, x: `${V}scoped` } },
    };
    return equivalent(
      { "@context": c, p: { "@context": { x: `${V}local` }, x: 1, p: [{ x: 2 }] } },
      { [`${V}p`]: { [`${V}local`]: 1, [`${V}p`]: { [`${V}scoped`]: 2 } } },
      input,
    );
  });

  it("keeps the context in which a set member was read", () => {
    const c = { ...context, T: { "@id": "T", "@context": { x: null } } };
    return equivalent(
      { "@context": c, type: "T", map: { a: { set: [{ x: 1 }] } } },
      { type: "T", [`${V}map`]: { x: 1 } },
      input,
    );
  });

  it("carries a non-propagating property scope through a map", () => {
    const c = {
      ...context,
      p: { "@id": "p", "@context": { "@propagate": false, x: `${V}scoped` } },
    };
    return equivalent(
      { "@context": c, q: { p: { map: { a: [{ x: 1 }] }, q: { x: 2 } } } },
      { q: { [`${V}p`]: { [`${V}map`]: { [`${V}scoped`]: 1 }, q: { x: 2 } } } },
      input,
    );
  });

  it("applies a redefined property scope on the next nested use", () => {
    const c = {
      ...context,
      p: {
        "@id": "p",
        "@context": { x: `${V}scoped`, p: { "@id": "p", "@context": { x: `${V}inner` } } },
      },
    };
    return equivalent(
      { "@context": c, q: { p: { x: 1 } } },
      { q: { [`${V}p`]: { [`${V}scoped`]: 1 } } },
      input,
    );
  });

  it("resets its own property scope on the next nested use", () => {
    const c = {
      ...context,
      p: { "@id": "p", "@context": { p: { "@id": "p", "@context": null } } },
    };
    return equivalent({ "@context": c, p: { x: 1 } }, { [`${V}p`]: { x: 1 } }, input);
  });

  it("keeps the nested link when a scoped null reset applies", () => {
    const c = {
      ...context,
      p: { "@id": "p", "@context": { p: { "@id": "p", "@context": null } } },
    };
    return equivalent(
      { "@context": c, p: { p: { x: 1 } } },
      { [`${V}p`]: { [`${V}p`]: { id: "_:empty" } } },
      input,
    );
  });

  it("keeps the scoped meaning of a nested property", () => {
    const c = { ...context, p: { "@id": "p", "@context": { p: `${V}inner` } } };
    return equivalent(
      { "@context": c, p: { p: { x: 1 } } },
      { [`${V}p`]: { [`${V}inner`]: { x: 1 } } },
      input,
    );
  });

  it("reapplies a property context when its property nests", () =>
    equivalent(
      { p: { "@context": { x: `${V}local` }, x: 1, p: { x: 2 } } },
      { [`${V}p`]: { [`${V}local`]: 1, [`${V}p`]: { [`${V}scoped`]: 2 } } },
      input,
    ));

  it("links an empty node that has a context", () =>
    equivalent({ p: { "@context": {} } }, { [`${V}p`]: {} }, input));

  it("keeps an empty array member separate from its preceding node", () =>
    equivalent(
      { p: { "@context": { x: `${V}local` }, x: 2, p: [{ x: 1 }, { "@context": {} }] } },
      { [`${V}p`]: { [`${V}local`]: 2, [`${V}p`]: [{ [`${V}scoped`]: 1 }, { id: "_:empty" }] } },
      input,
    ));

  it("keeps maps inside nested graph nodes and sets in the graph", () =>
    equivalent(
      { g: { q: { map: { a: { set: [{ x: 1 }] } } } } },
      { [`${V}g`]: { graph: { q: { [`${V}map`]: { x: 1 } } } } },
      input,
    ));

  it.each<[string, Json, Json]>([
    ["index", { map: { a: [{ x: 1 }, { x: 2 }] } }, { [`${V}map`]: [{ x: 1 }, { x: 2 }] }],
    ["identifier", { byId: { [`${V}a`]: { x: 1 } } }, { [`${V}byId`]: { id: `${V}a`, x: 1 } }],
    ["type", { byType: { [`${V}a`]: { x: 1 } } }, { [`${V}byType`]: { type: `${V}a`, x: 1 } }],
    [
      "language",
      { label: { en: ["one", "two"] } },
      {
        [`${V}label`]: [
          { "@value": "one", "@language": "en" },
          { "@value": "two", "@language": "en" },
        ],
      },
    ],
  ])("reads %s maps in each graph container", async (_name, body, plain) => {
    for (const container of [
      "@graph",
      ["@graph", "@set"],
      ["@graph", "@id"],
      ["@graph", "@index", "@set"],
    ]) {
      const c = {
        ...context,
        label: { "@id": "label", "@container": "@language" },
        graphs: { "@id": "graphs", "@container": container },
      };
      const map =
        Array.isArray(container) && (container.includes("@id") || container.includes("@index"));
      const named = Array.isArray(container) && container.includes("@id");
      await equivalent(
        { "@context": c, graphs: map ? { [`${V}graph`]: { q: body } } : [{ q: body }] },
        {
          "@context": c,
          [`${V}graphs`]: { ...(named && { id: `${V}graph` }), graph: { q: plain } },
        },
        input,
      );
    }
  });

  it.each<[string, Json, Json]>([
    [
      "an identifier reference",
      { byId: { [`${V}a`]: { id: `${V}b` } } },
      { [`${V}byId`]: { id: `${V}b` } },
    ],
    [
      "an indexed empty node",
      { map: { a: { "@index": "x" } } },
      { [`${V}map`]: { id: "_:empty" } },
    ],
    [
      "a last empty identifier array",
      { byId: { [`${V}a`]: { x: 1 }, [`${V}b`]: [] } },
      { [`${V}byId`]: { id: `${V}a`, x: 1 } },
    ],
    [
      "an identifier set",
      { byId: { [`${V}a`]: { set: [{ x: 1 }] } } },
      { [`${V}byId`]: { id: `${V}a`, x: 1 } },
    ],
    [
      "a property-indexed set",
      { own: { a: { set: [{ x: 1 }] } } },
      { [`${V}own`]: { key: "a", x: 1 } },
    ],
    [
      "an identifier list",
      { byId: { [`${V}a`]: { list: [{ x: 1 }, {}] } } },
      { [`${V}byId`]: { list: [{ x: 1 }, { id: "_:empty" }] } },
    ],
    [
      "a type-indexed list",
      { byType: { [`${V}a`]: { list: [1] } } },
      { [`${V}byType`]: { list: [1] } },
    ],
    ["a property-indexed list", { own: { a: { list: [1] } } }, { [`${V}own`]: { list: [1] } }],
    [
      "an index whose text aliases @none",
      { own: { none: { x: 1 } } },
      { [`${V}own`]: { key: "none", x: 1 } },
    ],
    [
      "empty nodes in a list",
      { tasks: { list: [{}, { x: null }, { type: [] }] } },
      { [`${V}tasks`]: { list: [{ id: "_:a" }, { id: "_:b" }, { id: "_:c" }] } },
    ],
    [
      "a reference after an empty list member",
      { q: { list: [{}, { id: `${V}n` }] } },
      { q: { list: [{ id: "_:a" }, { id: `${V}n` }] } },
    ],
    [
      "separate empty type entries",
      { byType: { [`${V}a`]: {}, [`${V}b`]: { "@context": {} } } },
      {
        [`${V}byType`]: [
          { id: "_:a", type: `${V}a` },
          { id: "_:b", type: `${V}b` },
        ],
      },
    ],
    [
      "separate empty property-indexed entries",
      { own: { a: {}, b: { "@index": "b" } } },
      {
        [`${V}own`]: [
          { id: "_:a", key: "a" },
          { id: "_:b", key: "b" },
        ],
      },
    ],
    [
      "a node after a null type entry",
      { byType: { [`${V}a`]: { set: [{ x: 1 }] }, [`${V}b`]: null }, q: { x: 2 } },
      { [`${V}byType`]: { id: "_:a", type: `${V}a`, x: 1 }, q: { id: "_:b", x: 2 } },
    ],
    [
      "a nested node after an empty indexed set",
      { own: { a: { set: [] } }, q: { q: { byType: { [`${V}a`]: {} } } } },
      { q: { q: { [`${V}byType`]: { id: "_:a", type: `${V}a` } } } },
    ],
    [
      "a scoped empty node before a set",
      { q: { p: {}, other: { [`${V}key`]: { set: [{ x: 1 }] } } } },
      { q: { [`${V}p`]: { id: "_:a" }, other: { [`${V}key`]: { x: 1 } } } },
    ],
  ])("keeps %s", (_name, body, plain) => equivalent(body, plain, input));

  it.each<[string, Json, Json]>([
    [
      "a graph container",
      { g: { map: { a: { tasks: [true] } } } },
      { [`${V}g`]: { graph: { [`${V}map`]: { [`${V}tasks`]: { [first]: true, [rest]: nil } } } } },
    ],
    [
      "a graph whose identifier follows its content",
      { q: { graph: [{ tasks: [true] }], id: `${V}graph` } },
      { q: { graph: [{ [`${V}tasks`]: { [first]: true, [rest]: nil } }], id: `${V}graph` } },
    ],
    [
      "a list of lists",
      { q: { id: `${V}graph`, graph: { tasks: [{ list: [true] }] } } },
      {
        q: {
          id: `${V}graph`,
          graph: { [`${V}tasks`]: { [first]: { [first]: true, [rest]: nil }, [rest]: nil } },
        },
      },
    ],
    [
      "items with their own lists",
      { g: { tasks: [{ tasks: [true] }, { tasks: [false] }] } },
      {
        [`${V}g`]: {
          graph: {
            [`${V}tasks`]: {
              [first]: { [`${V}tasks`]: { [first]: true, [rest]: nil } },
              [rest]: { [first]: { [`${V}tasks`]: { [first]: false, [rest]: nil } }, [rest]: nil },
            },
          },
        },
      },
    ],
    [
      "two lists in one graph",
      { g: { tasks: [true], q: { list: [false] } } },
      {
        [`${V}g`]: {
          graph: {
            [`${V}tasks`]: { [first]: true, [rest]: nil },
            q: { [first]: false, [rest]: nil },
          },
        },
      },
    ],
    [
      "default and named graphs together",
      { tasks: [false], g: { tasks: [true] } },
      {
        [`${V}tasks`]: { [first]: false, [rest]: nil },
        [`${V}g`]: { graph: { [`${V}tasks`]: { [first]: true, [rest]: nil } } },
      },
    ],
    [
      "author-written list predicates",
      { [first]: { id: "_:a" }, [rest]: nil, g: { tasks: [true], [first]: false, [rest]: nil } },
      {
        [first]: { id: "_:a" },
        [rest]: nil,
        [`${V}g`]: {
          graph: { [`${V}tasks`]: { [first]: true, [rest]: nil }, [first]: false, [rest]: nil },
        },
      },
    ],
    ["a list with no incoming statement", { list: [true] }, {}],
    [
      "an unreferenced list inside a named graph",
      { q: { id: `${V}graph`, graph: [{ list: [true] }] } },
      { q: { id: `${V}graph` } },
    ],
    [
      "a singleton list container",
      { g: { tasks: true } },
      { [`${V}g`]: { graph: { [`${V}tasks`]: { [first]: true, [rest]: nil } } } },
    ],
    [
      "rdf:nil as a list item",
      { g: { q: { list: [nil] } } },
      { [`${V}g`]: { graph: { q: { [first]: nil, [rest]: nil } } } },
    ],
  ])("keeps list cells in the graph for %s", (_name, body, plain) =>
    equivalent(body, plain, input));

  it("keeps lists in combined graph containers", async () => {
    for (const container of [
      ["@graph", "@set"],
      ["@graph", "@id"],
      ["@graph", "@index"],
    ]) {
      const c = { ...context, graphs: { "@id": `${V}graphs`, "@container": container } };
      const content = { tasks: [true] };
      await equivalent(
        { "@context": c, graphs: container.includes("@set") ? content : { [`${V}name`]: content } },
        {
          [`${V}graphs`]: {
            ...(container.includes("@id") && { id: `${V}name` }),
            graph: { [`${V}tasks`]: { [first]: true, [rest]: nil } },
          },
        },
        input,
      );
    }
  });

  it("counts held cells once at the exact quad boundary", async () => {
    const text = JSON.stringify({
      "@context": context,
      id: `${V}root`,
      g: { tasks: [true, false] },
    });
    expect((await parseRdf(input(text), "application/ld+json", { maxQuads: 6 })).size).toBe(6);
    await expect(
      parseRdf(input(text), "application/ld+json", { maxQuads: 5 }),
    ).rejects.toMatchObject({ code: "PARSE_LIMIT" });
    const orphan = JSON.stringify({
      "@context": context,
      q: { id: `${V}graph`, graph: [{ list: [true] }] },
    });
    expect((await parseRdf(input(orphan), "application/ld+json", { maxQuads: 1 })).size).toBe(1);
    await expect(
      parseRdf(input(orphan), "application/ld+json", { maxQuads: 0 }),
    ).rejects.toMatchObject({ code: "PARSE_LIMIT" });
  });

  it("reads a large list within its quad budget", async () => {
    const values = Array.from({ length: 2000 }, (_, at) => at);
    const text = JSON.stringify({
      "@context": context,
      id: `${V}root`,
      q: { graph: { tasks: values }, id: `${V}graph` },
    });
    const dataset = await parseRdf(input(text), "application/ld+json", { maxQuads: 4002 });
    expect(dataset.size).toBe(4002);
    expect(dataset.countQuads(null, first, null, `${V}graph`)).toBe(2000);
    expect(dataset.countQuads(null, rest, null, `${V}graph`)).toBe(2000);
  });

  it("keeps links to empty and identifier-only graph values", async () => {
    for (const value of [{}, [{}], { id: `${V}empty` }]) {
      await equivalent({ g: value }, { [`${V}g`]: { id: "_:empty" } }, input);
    }
  });

  it.each([
    "@nest",
    "@reverse",
    "@none",
    "none",
  ])("keeps empty nodes behind %s", async (keyword) => {
    for (const value of keyword === "@reverse" ? [{}] : [{}, []]) {
      await equivalent({ q: { [keyword]: value } }, { q: { id: "_:empty" } }, input);
      await equivalent(
        { tasks: [{ [keyword]: value }] },
        { [`${V}tasks`]: { [first]: { id: "_:empty" }, [rest]: nil } },
        input,
      );
      await equivalent(
        { map: { a: { [keyword]: value } } },
        { [`${V}map`]: { id: "_:empty" } },
        input,
      );
    }
  });

  it.each([
    "type",
    "property",
  ])("uses the member context through a %s scoped set in a map", async (scope) => {
    const scoped = { b: { "@id": `${V}scoped`, "@type": `${V}datatype` } };
    const c = {
      ...context,
      U: { "@id": `${V}U`, "@context": scoped },
      p: { "@id": `${V}p`, "@context": { "@propagate": false, ...scoped } },
    };
    await equivalent(
      {
        "@context": c,
        map: {
          a: [
            scope === "type"
              ? { type: "U", b: { "@set": [true] } }
              : { p: { b: { "@set": [true] } } },
          ],
        },
      },
      {
        [`${V}map`]:
          scope === "type"
            ? { type: "U", [`${V}scoped`]: true }
            : { [`${V}p`]: { [`${V}scoped`]: true } },
      },
      input,
    );
  });

  it("reverts the type context at a set wrapper in an index array", () =>
    equivalent(
      {
        "@context": {
          id: "@id",
          type: "@type",
          d: { "@id": `${V}d`, "@container": "@index" },
          U: {
            "@id": `${V}U`,
            "@context": { b: { "@id": `${V}scoped`, "@type": `${V}datatype` } },
          },
        },
        d: { k0: [{ type: "U", b: { "@set": [true] } }] },
      },
      { [`${V}d`]: { type: `${V}U`, [`${V}scoped`]: true } },
      input,
    ));

  it.each<[string, Json, Json]>([
    [
      "an empty property scope after a type scope",
      {
        "@context": {
          ...context,
          p: { "@id": `${V}p`, "@context": {} },
          U: { "@id": `${V}U`, "@context": { "@vocab": "urn:scoped:" } },
        },
        type: "U",
        p: { list: [7, { other: {} }] },
      },
      {
        type: `${V}U`,
        [`${V}p`]: {
          [first]: 7,
          [rest]: { [first]: { [`${V}other`]: { id: "_:empty" } }, [rest]: nil },
        },
      },
    ],
    [
      "a non-propagating scope followed by an empty property scope",
      {
        "@context": {
          id: "@id",
          p: { "@id": `${V}p`, "@context": { x: `${V}scoped`, "@propagate": false } },
          q: { "@id": `${V}q`, "@context": {} },
        },
        p: { q: [{ x: {} }] },
      },
      { [`${V}p`]: { q: { id: "_:empty" } } },
    ],
    [
      "an array under a scoped map property",
      {
        "@context": {
          ...context,
          U: {
            "@id": `${V}U`,
            "@context": { a: { "@id": `${V}a`, "@container": "@index" }, x: `${V}scoped` },
          },
        },
        q: [{ type: "U", a: [{ x: 3 }] }],
      },
      { q: { type: `${V}U`, [`${V}a`]: { x: 3 } } },
    ],
  ])("reverts contexts for %s", (_name, body, plain) => equivalent(body, plain, input));

  it("keeps JSON literal data out of context and container handling", async () => {
    const value = { "@list": [{ "@context": {} }], set: { tasks: [1] }, g: { map: { a: {} } } };
    const dataset = await parseRdf(
      input(
        JSON.stringify({
          "@context": { ...context, json: { "@id": "json", "@type": "@json" } },
          id: `${V}root`,
          g: { map: { a: { json: value } } },
        }),
      ),
      "application/ld+json",
    );
    const [literal] = [...dataset].filter((quad) => quad.predicate.value === `${V}json`);
    expect(JSON.parse(literal?.object.value ?? "null")).toEqual(value);
    expect(literal?.graph.termType).toBe("BlankNode");
    expect(dataset.size).toBe(3);
  });
});
