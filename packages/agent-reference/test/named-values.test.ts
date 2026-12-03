// AUTHORED-BY Codex GPT-6
import { DataFactory } from "n3";
import { expect, it } from "vitest";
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
// `live` resolves a field by name. Few same-named entries are checked against the collection
// one by one; many are intersected with the collection's own entries. Both paths must agree.
it.each([
  { others: 0 },
  { others: 3 },
  { others: 12 },
])("reads live fields when $others other collections share the field name", ({ others }) => {
  const root = NamedValuesNode.from({ amount: 1, label: "mine" }, "urn:example:root");
  for (let index = 0; index < others; index++)
    NamedValuesNode.from({ amount: 100 + index }, `urn:example:other:${index}`, root.dataset);
  const live = root.live as Record<string, unknown>;
  expect(live.amount).toBe(1);
  expect(live.label).toBe("mine");
  expect("amount" in live).toBe(true);
  expect("missing" in live).toBe(false);
  expect(live.missing).toBeUndefined();
  expect(Object.keys(live)).toEqual(["amount", "label"]);
});

it.each([
  { others: 1 },
  { others: 12 },
])("refuses a second entry with the same name when $others other collections share it", ({
  others,
}) => {
  const root = NamedValuesNode.from({ amount: 1 }, "urn:example:root");
  const predicate = DataFactory.namedNode(SCHEMA + "itemListElement");
  let borrowed: NamedValuesNode | undefined;
  for (let index = 0; index < others; index++)
    borrowed = NamedValuesNode.from(
      { amount: 100 + index },
      `urn:example:other:${index}`,
      root.dataset,
    );
  root.dataset.addQuad(root as never, predicate, borrowed?.entries[0] as never);
  expect(() => (root.live as Record<string, unknown>).amount).toThrow(/Duplicate parameter name/);
});
