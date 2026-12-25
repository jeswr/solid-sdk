// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { type Picked, pick, slidesCalled, together } from "../../src/apps/slides/lib/picking";

const order = ["a", "b", "c", "d"];
const picked = (current: string | undefined, ids: string): Picked => ({
  current,
  ids: new Set(ids),
});
it("chooses one, some, or all between two", () => {
  expect(pick(order, picked("a", "ab"), "c", "only")).toEqual(picked("c", "c"));
  expect(pick(order, picked("a", "a"), "c", "toggle")).toEqual(picked("c", "ac"));
  expect(pick(order, picked("a", "a"), "c", "range")).toEqual(picked("c", "abc"));
  expect(pick(order, picked("d", "d"), "b", "range")).toEqual(picked("b", "bcd"));
  // A range keeps its start while its end moves.
  expect(pick(order, picked("d", "bcd"), "c", "range", "b")).toEqual(picked("c", "bc"));
  expect(pick(order, picked(undefined, ""), "b", "range")).toEqual(picked("b", "b"));
  expect(pick(order, picked("a", "a"), "b", "range", "gone")).toEqual(picked("b", "ab"));
});
it("takes one away again, but never the last", () => {
  expect(pick(order, picked("c", "abc"), "a", "toggle")).toEqual(picked("c", "bc"));
  expect(pick(order, picked("c", "bc"), "c", "toggle")).toEqual(picked("b", "b"));
  expect(pick(order, picked("c", "c"), "c", "toggle")).toEqual(picked("c", "c"));
});
it("acts on the others chosen only if the slide is one of them", () => {
  expect(together(new Set("ab"), "b")).toEqual(new Set("ab"));
  expect(together(new Set("ab"), "c")).toEqual(new Set("c"));
  expect(slidesCalled(order, new Set("c"))).toBe("slide 3");
  expect(slidesCalled(order, new Set("bd"))).toBe("2 slides");
});
