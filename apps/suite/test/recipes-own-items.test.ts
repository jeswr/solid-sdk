// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  addOwnItems,
  ownShopping,
  parseOwnItems,
  tickOwnItems,
} from "../src/apps/recipes/lib/own-items";

const NOW = 1_800_000_000_000;
let next = 0;
const id = () => `id${next++}`;

it("adds what was typed or pasted, and needs a ticked item again", () => {
  next = 0;
  const items = addOwnItems([], "2 l  milk\n\n Bin bags \nbin bags", id);
  expect(items).toEqual([
    { id: "id0", text: "2 l milk" },
    { id: "id1", text: "Bin bags" },
  ]);
  const ticked = tickOwnItems(items, new Set(["id1"]), true, NOW);
  expect(ticked[1]).toEqual({ id: "id1", text: "Bin bags", done: NOW });
  expect(tickOwnItems(ticked, new Set(["id0"]), false)).toEqual(ticked);
  expect(tickOwnItems(ticked, new Set(["id1"]), false)).toEqual(items);
  expect(addOwnItems(ticked, "BIN BAGS")).toEqual(items);
  expect(addOwnItems([], "Soap")[0]?.id).toMatch(/-/);
});

it("remembers open items, and ticked ones until the shop is over", () => {
  const items = [
    { id: "a", text: "Milk" },
    { id: "b", text: "Soap", done: NOW - 1000 },
    { id: "c", text: "Tea", done: NOW - 24 * 3_600_000 },
    { id: "d", text: "Jam", done: "yes" },
    { id: 4, text: "Rice" },
    { id: "e" },
    null,
    "Milk",
  ];
  expect(parseOwnItems(items, NOW).map((item) => item.id)).toEqual(["a", "b"]);
  expect(parseOwnItems({}, NOW)).toEqual([]);
});

it("puts an item on its shelf with its amount", () => {
  expect(ownShopping({ id: "a", text: "2 l milk" })).toMatchObject({
    key: "own:a",
    name: "milk",
    amount: "2 litres",
    aisle: "Dairy and eggs",
    from: [],
  });
  // Something no recipe would ask for keeps its words.
  expect(ownShopping({ id: "b", text: "Sparkling water:" })).toMatchObject({
    name: "Sparkling water:",
    amount: "",
    aisle: "Everything else",
  });
});
