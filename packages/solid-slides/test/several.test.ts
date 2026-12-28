// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { duplicateSlides, moveSlides, newSlide, renumber } from "../src/index.js";

const slides = renumber(["a", "b", "c", "d", "e"].map((id) => newSlide(id)));
const order = (result: typeof slides) => {
  expect(result.map(({ position }) => position)).toEqual(result.map((_, index) => index));
  return result.map(({ id }) => id).join("");
};
const move = (ids: string, to: number) => order(moveSlides(slides, new Set(ids), to));
it("moves one slide to where another is", () => {
  expect(move("a", 2)).toBe("bcade");
  expect(move("e", 0)).toBe("eabcd");
  expect(move("c", 2)).toBe("abcde");
});
it("moves several together, in their order, wherever they were", () => {
  expect(move("bc", 0)).toBe("bcade");
  expect(move("bc", 3)).toBe("adbce");
  expect(move("ae", 2)).toBe("bcaed");
  expect(move("bd", 4)).toBe("acebd");
  expect(move("ce", 1)).toBe("acebd");
  expect(move("abcde", 3)).toBe("abcde");
  expect(() => move("a", 5)).toThrow(RangeError);
});
it("leaves the slides it was given alone", () => {
  moveSlides(slides, new Set("ab"), 4);
  expect(order(slides)).toBe("abcde");
});
it("copies several after the last of them", () => {
  expect(order(duplicateSlides(slides, new Set("ac"), (id) => id.toUpperCase()))).toBe("abcACde");
  const ids = duplicateSlides(slides, new Set("ac")).map(({ id }) => id);
  expect(new Set(ids).size).toBe(7);
});
