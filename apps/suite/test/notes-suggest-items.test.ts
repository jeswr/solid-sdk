// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { pastItems, suggestItems } from "../src/apps/notes/lib/ui/suggest-items";

const list = (location: "active" | "archived" | "trashed", ...texts: string[]) => ({
  location,
  body: taskListHtml(texts.map((text) => ({ text, checked: false }))),
});
const past = pastItems([
  list("active", "Milk", "Oat milk", "Mint"),
  list("archived", "mint ", "Minced beef", "Milk"),
  list("active", "Mint", "m", `Mi${"n".repeat(70)}`),
  list("trashed", "Mirin"),
  { location: "active", body: "<p>Mission</p>" },
]);

it("offers earlier items by how a word of them begins, the most listed first", () => {
  expect(suggestItems(past, "mi", [])).toEqual(["Mint", "Milk", "Minced beef"]);
  expect(suggestItems(past, " MIL", [])).toEqual(["Milk", "Oat milk"]);
  expect(suggestItems(past, "bee", [])).toEqual(["Minced beef"]);
});

it("offers nothing for a letter, for what is on the list, or for what is typed in full", () => {
  expect(suggestItems(past, "m", [])).toEqual([]);
  expect(suggestItems(past, "", [])).toEqual([]);
  expect(suggestItems(past, "milk", [])).toEqual(["Oat milk"]);
  expect(suggestItems(past, "mi", ["mint", "Milk"])).toEqual(["Minced beef", "Oat milk"]);
  expect(suggestItems(past, "ilk", [])).toEqual([]);
  expect(suggestItems(past, "miri", [])).toEqual([]);
});
