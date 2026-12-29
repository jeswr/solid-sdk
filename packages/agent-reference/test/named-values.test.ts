// AUTHORED-BY Codex GPT-6
import { DataFactory, type Store } from "n3";
import { expect, it, vi } from "vitest";
import { IndexedStore } from "../src/model/indexed-store.js";
import { NamedValuesNode, readValue, SCHEMA, writeValue } from "../src/model/named-values.js";

it("round-trips named-value objects, arrays, nulls, and scalars", () => {
  const value = {
    emptyObject: {},
    emptyList: [],
    "urn:example:property": [
      null,
      false,
      true,
      "",
      "plain string",
      "urn:example:iri",
      42,
      -0,
      1.25,
      1e-30,
      1e30,
      ["duplicate", "duplicate", { nested: [null] }],
    ],
  };
  const root = NamedValuesNode.from(value, "urn:example:root");
  expect(root.toObject()).toStrictEqual(value);
  expect(readValue(DataFactory.namedNode(root.id), root.dataset, root.id)).toStrictEqual(value);
});

it("refuses a named-value entry from another collection", () => {
  const root = NamedValuesNode.from({ nested: { field: true } }, "urn:example:root");
  const other = NamedValuesNode.from({ field: false }, "urn:example:other", root.dataset);
  const nested = new NamedValuesNode(root.entries[0]!.domainValue, root.dataset);
  const predicate = DataFactory.namedNode(SCHEMA + "itemListElement");
  root.dataset.removeQuad(nested as never, predicate, nested.entries[0] as never);
  root.dataset.addQuad(nested as never, predicate, other.entries[0] as never);
  expect(() => root.toValue()).toThrow(/invalid scoped named-value entry/i);
});

it.each([
  { name: "null", value: null },
  { name: "object", value: {} },
  { name: "array", value: [] },
])("refuses a misplaced $name", ({ value }) => {
  const root = NamedValuesNode.from({}, "urn:example:root");
  const term = writeValue(value, root.id + ":other", root.dataset);
  expect(() => readValue(term, root.dataset, root.id)).toThrow(/invalid scoped named value/i);
});

// AUTHORED-BY Claude Fable 5.2
// `live` resolves a field by name. Few same-named entries, or fewer than the collection has
// entries of its own, are checked against the collection one by one; otherwise they are
// intersected with the collection's own entries. Both paths must agree on both store kinds.
const stores = [
  { store: "plain", dataset: (): Store | undefined => undefined },
  { store: "indexed", dataset: (): Store | undefined => new IndexedStore() },
];
const cases = (others: number[]) =>
  stores.flatMap((entry) => others.map((count) => ({ ...entry, others: count })));

it.each(
  cases([0, 3, 4, 12]),
)("reads live fields when $others other collections share the field name ($store store)", ({
  others,
  dataset,
}) => {
  const root = NamedValuesNode.from({ amount: 1, label: "mine" }, "urn:example:root", dataset());
  for (let index = 0; index < others; index++)
    NamedValuesNode.from({ amount: 100 + index }, `urn:example:other:${index}`, root.dataset);
  for (let read = 0; read < 3; read++) {
    const live = root.live as Record<string, unknown>;
    expect(live.amount).toBe(1);
    expect(live.label).toBe("mine");
    expect("amount" in live).toBe(true);
    expect("missing" in live).toBe(false);
    expect(live.missing).toBeUndefined();
    expect(Object.keys(live)).toEqual(["amount", "label"]);
  }
});

it.each(cases([4, 12]))("finds no field that only $others other collections have ($store store)", ({
  others,
  dataset,
}) => {
  const root = NamedValuesNode.from({ label: "mine" }, "urn:example:root", dataset());
  for (let index = 0; index <= others; index++)
    NamedValuesNode.from({ amount: 100 + index }, `urn:example:other:${index}`, root.dataset);
  for (let read = 0; read < 3; read++) {
    const live = root.live as Record<string, unknown>;
    expect(live.amount).toBeUndefined();
    expect("amount" in live).toBe(false);
    expect(Object.keys(live)).toEqual(["label"]);
  }
});

it.each(
  cases([4, 12]),
)("reads a long list by index when $others other lists exist ($store store)", ({
  others,
  dataset,
}) => {
  const values = Array.from({ length: 40 }, (_, index) => `item ${index}`);
  const root = NamedValuesNode.from(values, "urn:example:root", dataset());
  for (let index = 0; index < others; index++)
    NamedValuesNode.from(["a", "b", "c"], `urn:example:other:${index}`, root.dataset);
  for (let read = 0; read < 3; read++) {
    const live = root.live as unknown[];
    expect(live.length).toBe(40);
    expect(live[0]).toBe("item 0");
    expect(live[2]).toBe("item 2");
    expect(live[39]).toBe("item 39");
    expect([...live]).toEqual(values);
  }
});

it.each(
  cases([1, 4, 12]),
)("refuses a second entry with the same name when $others other collections share it ($store store)", ({
  others,
  dataset,
}) => {
  const root = NamedValuesNode.from({ amount: 1 }, "urn:example:root", dataset());
  const predicate = DataFactory.namedNode(SCHEMA + "itemListElement");
  let borrowed: NamedValuesNode | undefined;
  for (let index = 0; index < others; index++)
    borrowed = NamedValuesNode.from(
      { amount: 100 + index },
      `urn:example:other:${index}`,
      root.dataset,
    );
  root.dataset.addQuad(root as never, predicate, borrowed?.entries[0] as never);
  for (let read = 0; read < 6; read++)
    expect(() => (root.live as Record<string, unknown>).amount).toThrow(/Duplicate parameter name/);
});

it.each(stores)("matches a blank-node entry among many same-named ones ($store store)", ({
  dataset,
}) => {
  const root = NamedValuesNode.from({ label: "mine" }, "urn:example:root", dataset());
  for (let index = 0; index < 12; index++)
    NamedValuesNode.from({ amount: 100 + index }, `urn:example:other:${index}`, root.dataset);
  // An entry named by a blank node whose label is also the value of an unrelated IRI.
  const source = NamedValuesNode.from({ amount: 7 }, "urn:example:source", root.dataset);
  const named = source.entries[0] as never as { value: string };
  const blank = DataFactory.blankNode("entry");
  for (const quad of root.dataset.getQuads(named as never, null, null, null))
    root.dataset.addQuad(blank, quad.predicate, quad.object, quad.graph);
  root.dataset.addQuad(root as never, DataFactory.namedNode(SCHEMA + "itemListElement"), blank);
  for (let read = 0; read < 6; read++) {
    const live = root.live as Record<string, unknown>;
    expect(live.amount).toBe(7);
    expect(live.label).toBe("mine");
  }
});

it("reads a long list by index without re-reading the whole list", () => {
  const values = Array.from({ length: 40 }, (_, index) => `item ${index}`);
  const root = NamedValuesNode.from(values, "urn:example:root");
  for (let index = 0; index < 12; index++)
    NamedValuesNode.from(["a", "b", "c"], `urn:example:other:${index}`, root.dataset);
  const live = root.live as unknown[];
  const whole = vi.spyOn(root.dataset, "getQuads");
  expect(live[2]).toBe("item 2");
  const elements = whole.mock.calls.filter(
    ([subject, predicate, object]) =>
      (subject as { value?: string } | null)?.value === root.id &&
      String((predicate as { value?: string } | null)?.value ?? predicate) ===
        SCHEMA + "itemListElement" &&
      object === null,
  );
  whole.mockRestore();
  expect(elements).toEqual([]);
});
