// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore, Term } from "@rdfjs/types";
import { describe, expect, it } from "vitest";
import { parseRdf } from "../src/index.js";

const V = "https://vocab.example/";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const ROOT = "https://pod.example/doc#root";

/** Container terms, and the same properties without any container. */
const context = {
  "@vocab": V,
  id: "@id",
  key: "key",
  // Property-based index maps: each entry's key becomes a `key` value of its node.
  own: { "@id": "own", "@container": "@index", "@index": "key" },
  ownSet: { "@id": "ownSet", "@container": ["@index", "@set"], "@index": "key" },
  ref: { "@id": "ref", "@container": "@index", "@index": "key", "@type": "@id" },
  // Plain index maps: the key is not part of the RDF.
  noted: { "@id": "noted", "@container": "@index" },
  byId: { "@id": "byId", "@container": "@id" },
  byType: { "@id": "byType", "@container": "@type" },
  label: { "@id": "label", "@container": "@language" },
  tasks: { "@id": "tasks", "@container": "@list" },
};
const plainContext = {
  "@vocab": V,
  id: "@id",
  ref: { "@id": "ref", "@type": "@id" },
  tasks: { "@id": "tasks", "@container": "@list" },
};

type Json = Record<string, unknown>;

/** A document's statements as nested values, so that blank node labels do not matter. */
function tree(dataset: DatasetCore, node: Term): unknown {
  if (node.termType === "Literal") return `${node.value}@${node.language}`;
  const quads = [...dataset].filter((quad) => quad.subject.equals(node));
  const one = (predicate: string) =>
    quads.filter((quad) => quad.predicate.value === predicate).map((quad) => quad.object);
  const [first, ...otherFirst] = one(`${RDF}first`);
  const [rest, ...otherRest] = one(`${RDF}rest`);
  if (node.value === `${RDF}nil`) return ["list"];
  if (first && rest) {
    expect([...otherFirst, ...otherRest]).toEqual([]);
    return ["list", tree(dataset, first), ...(tree(dataset, rest) as unknown[]).slice(1)];
  }
  const out: Record<string, unknown[]> = {};
  if (node.termType === "NamedNode") out["@id"] = [node.value];
  for (const quad of quads) {
    out[quad.predicate.value] ??= [];
    out[quad.predicate.value]?.push(tree(dataset, quad.object));
  }
  for (const [name, values] of Object.entries(out)) {
    out[name] = values.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

async function read(document: Json, body: "string" | "stream" = "string") {
  const text = JSON.stringify(document);
  const input =
    body === "string"
      ? text
      : new ReadableStream<Uint8Array>({
          start(controller) {
            const bytes = new TextEncoder().encode(text);
            for (let at = 0; at < bytes.length; at += 7)
              controller.enqueue(bytes.slice(at, at + 7));
            controller.close();
          },
        });
  const dataset = await parseRdf(input, "application/ld+json");
  const root = [...dataset].find((quad) => quad.subject.value === ROOT)?.subject;
  if (!root) throw new Error("the document has no root");
  // Every subject must be reachable from the root: a dropped link leaves an orphan behind.
  const reached = new Set<string>();
  const visit = (term: Term): void => {
    if (term.termType === "Literal" || reached.has(term.value)) return;
    reached.add(term.value);
    for (const quad of dataset) if (quad.subject.equals(term)) visit(quad.object);
  };
  visit(root);
  for (const quad of dataset) expect(reached).toContain(quad.subject.value);
  return { size: dataset.size, tree: tree(dataset, root) };
}

/** The JSON-LD expansion rules for each map container, written out as a plain document. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== "object") return value;
  const out: Json = {};
  for (const [name, entry] of Object.entries(value)) {
    const entries = Object.entries(entry ?? {}).flatMap(([key, items]) =>
      [items]
        .flat()
        .filter((item) => item !== null)
        .map((item) => [key, plain(item)] as const),
    );
    if (name === "own" || name === "ownSet")
      out[name] = entries.map(([key, item]) => ({ ...(item as Json), key }));
    else if (name === "ref") out[name] = entries.map(([key, item]) => ({ id: item, key }));
    else if (name === "noted") out[name] = entries.map(([, item]) => item);
    else if (name === "byId") out[name] = entries.map(([id, item]) => ({ ...(item as Json), id }));
    else if (name === "byType")
      out[name] = entries.map(([type, item]) => ({ ...(item as Json), "@type": type }));
    else if (name === "label")
      out[name] = entries.map(([language, item]) => ({ "@value": item, "@language": language }));
    else out[name] = plain(entry);
  }
  return out;
}

async function expectExpansion(body: Json) {
  const expected = await read({ "@context": plainContext, id: ROOT, ...(plain(body) as Json) });
  expect(await read({ "@context": context, id: ROOT, ...body })).toEqual(expected);
  expect(await read({ "@context": context, id: ROOT, ...body }, "stream")).toEqual(expected);
}

describe("JSON-LD map containers keep every entry", () => {
  it("keeps every node and index key of a property-indexed map of arrays", async () => {
    // The shape of `trust.ownLists` in agent-reference's mortgage-main scenario: eight entries.
    const entry = (party: string, ...tasks: string[]) => ({ party, tasks });
    const own = {
      sam: [
        entry("index", "search"),
        entry("bank", "balance"),
        entry("register", "lookup"),
        entry("desk", "payment"),
      ],
      valuer: [entry("sam", "paid-service", "payment-request")],
      provider: [entry("sam", "payment"), entry("desk", "provide")],
      registerAgent: [entry("sam", "lookup")],
    };
    const dataset = await parseRdf(
      JSON.stringify({ "@context": context, id: ROOT, own }),
      "application/ld+json",
    );
    const objects = (subject: Term, name: string) =>
      [...dataset]
        .filter((quad) => quad.subject.equals(subject) && quad.predicate.value === V + name)
        .map((quad) => quad.object);
    const root = [...dataset].find((quad) => quad.subject.value === ROOT)?.subject as Term;
    const found = objects(root, "own").map((node) => [
      objects(node, "key").map((term) => term.value),
      objects(node, "party").map((term) => term.value),
      objects(node, "tasks").map((term) => (tree(dataset, term) as unknown[]).length - 1),
    ]);
    expect(found).toHaveLength(8);
    expect(found).toEqual(
      expect.arrayContaining([
        [["sam"], ["index"], [1]],
        [["sam"], ["bank"], [1]],
        [["sam"], ["register"], [1]],
        [["sam"], ["desk"], [1]],
        [["valuer"], ["sam"], [2]],
        [["provider"], ["sam"], [1]],
        [["provider"], ["desk"], [1]],
        [["registerAgent"], ["sam"], [1]],
      ]),
    );
  });

  it.each<[string, Json]>([
    ["single nodes", { own: { a: { x: 1 }, b: { x: 2 } } }],
    ["arrays of nodes", { own: { a: [{ x: 1 }, { x: 2 }], b: [{ x: 3 }] } }],
    ["arrays with @set", { ownSet: { a: [{ x: 1 }, { x: 2 }], b: [{ x: 3 }] } }],
    ["nodes that have identifiers", { own: { a: [{ id: "urn:n:1", x: 1 }, { x: 2 }] } }],
    [
      "empty nodes, empty arrays and nulls",
      { own: { a: {}, b: [{}, { x: 1 }, null], c: [], d: null } },
    ],
    ["node references", { ref: { a: ["urn:n:1", "urn:n:2"], b: "urn:n:3" } }],
    ["lists inside entries", { own: { a: [{ tasks: [1, 2] }, { tasks: [] }, { tasks: [3] }] } }],
    [
      "nested lists inside entries",
      {
        own: {
          a: [{ tasks: [[1, 2], [3]] }, { tasks: [[{ x: 1 }], [], [4]] }],
          b: { tasks: [[5]] },
        },
      },
    ],
    ["nodes in lists that have maps", { tasks: [{ own: { a: [{ x: 1 }], b: { x: 2 } } }, 3] }],
    ["plain index maps", { noted: { a: [{ x: 1 }, { x: 2 }], b: { x: 3 }, c: "text" } }],
    ["identifier maps", { byId: { "urn:n:1": { x: 1 }, "urn:n:2": [{ x: 2 }] } }],
    ["type maps", { byType: { "urn:t:1": [{ x: 1 }, { x: 2 }], "urn:t:2": { x: 3 } } }],
    ["language maps", { label: { en: ["one", "two"], de: "eins" } }],
    // An array entry must not change how a later nested map is read.
    [
      "a map nested after an array entry",
      { own: { a: [{ x: 1 }], b: { x: 2, own: { c: { x: 3 } } } } },
    ],
    [
      "a plain index map nested the same way",
      { noted: { a: [{ x: 1 }], b: { x: 2, noted: { c: { x: 3 } } } } },
    ],
    [
      "a type map nested the same way",
      { byType: { "urn:t:1": [{ x: 1 }], "urn:t:2": { x: 2, own: { c: { x: 3 } } } } },
    ],
    // Contexts are read before nodes, wherever the document has them.
    [
      "entries with a local context and nothing else",
      {
        byId: { "urn:n:1": { "@context": { x: "urn:x" } }, "urn:n:2": { x: 1 } },
        own: { a: { "@context": { x: "urn:x" } } },
      },
    ],
    [
      "a local context after an array in the parent",
      { x: [1, 2], own: { a: { x: 3, "@context": { x: "urn:x" } } } },
    ],
    [
      "a local context after an array",
      { own: { a: { id: "urn:n:1", x: [1, 2], "@context": { x: "urn:x" } } } },
    ],
    [
      "local contexts in an array entry and in a nested map",
      {
        own: {
          a: [{ x: [1, 2], "@context": { x: "urn:x" } }, { x: 3 }],
          b: { p: [{ x: 4 }], own: { c: { x: [5], "@context": { x: "urn:y" } } }, x: 6 },
        },
      },
    ],
    [
      "a map in a node after a language map",
      { label: { en: ["one"] }, p: { x: 1, noted: { a: { x: 2 } } } },
    ],
  ])("reads %s like the expanded document", (_name, body) => expectExpansion(body));

  it("reads the context of an included node after the context of a map entry", async () => {
    const dataset = await parseRdf(
      JSON.stringify({
        "@context": context,
        id: ROOT,
        own: { a: { "@context": {}, x: 1 } },
        "@included": [{ id: "urn:included", x: 2, "@context": { x: "urn:x" } }],
      }),
      "application/ld+json",
    );
    const included = [...dataset].filter((quad) => quad.subject.value === "urn:included");
    expect(included.map((quad) => [quad.predicate.value, quad.object.value])).toEqual([
      ["urn:x", "2"],
    ]);
  });

  it("reads generated nested documents like their expansion", async () => {
    let seed = 46;
    const pick = (count: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % count;
    };
    let serial = 0;
    const some = <T>(make: () => T) => Array.from({ length: 1 + pick(3) }, make);
    const terms = ["own", "ownSet", "noted", "byId", "byType", "label", "tasks", "p"];
    const node = (depth: number): Json => {
      const local = pick(4) === 0 && { "@context": { x: `urn:x:${pick(3)}` } };
      const first = pick(2) === 0;
      const out: Json = { ...(first && local), x: pick(3) ? serial++ : [serial++, serial++] };
      if (depth === 0) return out;
      for (const name of some(() => terms[pick(terms.length)] as string)) {
        const items = () => (pick(2) ? some(() => node(depth - 1)) : node(depth - 1));
        if (name === "label") out[name] = { en: [`t${serial++}`], de: `t${serial++}` };
        else if (name === "tasks") out[name] = some(() => (pick(2) ? node(depth - 1) : serial++));
        else if (name === "p") out[name] = items();
        else out[name] = Object.fromEntries(some(() => [`urn:k:${serial++}`, items()]));
      }
      if (!first) Object.assign(out, local);
      return out;
    };
    for (let round = 0; round < 60; round++) {
      const { "@context": _, ...body } = node(3);
      await expectExpansion(body);
    }
  });
});

describe("JSON-LD graph maps with a property index", () => {
  const graphs = { "@id": "graphs", "@container": ["@graph", "@index"], "@index": "key" };
  const parse = (value: unknown) =>
    parseRdf(
      JSON.stringify({ "@context": { "@vocab": V, graphs }, "@id": ROOT, graphs: value }),
      "application/ld+json",
    );

  it("keeps the index key of each single graph", async () => {
    const dataset = await parse({ a: { x: 1 }, b: { x: 2 } });
    const keys = [...dataset].filter((quad) => quad.predicate.value === `${V}key`);
    const inside = [...dataset].filter((quad) => quad.predicate.value === `${V}x`);
    const keyOf = (value: string) =>
      keys.find(
        (quad) => quad.subject.value === inside.find((q) => q.object.value === value)?.graph.value,
      )?.object.value;
    expect([keyOf("1"), keyOf("2")]).toEqual(["a", "b"]);
  });

  it.each<[string, unknown]>([
    ["an array of graphs", { a: [{ x: 1 }, { x: 2 }] }],
    ["an array of one graph", { a: [{ x: 1 }] }],
    ["a @set of graphs", { a: { "@set": [{ x: 1 }] } }],
    ["a later array", { a: { x: 1 }, b: [{ x: 2 }] }],
  ])("keeps each key on %s", async (_name, value) => {
    const dataset = await parse(value);
    const keys = [...dataset].filter((q) => q.predicate.value === `${V}key`);
    const inside = [...dataset].filter((q) => q.predicate.value === `${V}x`);
    expect(keys).toHaveLength(inside.length);
    for (const q of inside) expect(keys.some((k) => k.subject.equals(q.graph))).toBe(true);
  });

  it("does not look for graph maps inside JSON literals", async () => {
    const value = { graphs: { a: [{ x: 1 }] } };
    const dataset = await parseRdf(
      JSON.stringify({
        "@context": { "@vocab": V, graphs, json: { "@id": "json", "@type": "@json" } },
        "@id": ROOT,
        json: value,
      }),
      "application/ld+json",
    );
    expect([...dataset].map((quad) => quad.object.value)).toEqual([JSON.stringify(value)]);
  });
});
