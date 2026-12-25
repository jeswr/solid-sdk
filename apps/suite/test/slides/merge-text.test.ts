// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { mergeText } from "../../src/apps/slides/lib/merge-text";

describe("two people's words", () => {
  it.each([
    [
      "the gate is open",
      "the gate is open today",
      "the old gate is open",
      "the old gate is open today",
    ],
    ["one\ntwo\nthree", "one\nthree", "one\ntwo\nthree\nfour", "one\nthree\nfour"],
    ["same", "same", "theirs", "theirs"],
    ["same", "mine", "same", "mine"],
    ["same", "both", "both", "both"],
    // In the same place, one after the other, with a space between.
    ["Bring", "Bring tea", "Bring cake", "Bring cake tea"],
    ["", "tea", "cake", "cake tea"],
    ["", "tea ", "cake ", "cake tea "],
    // One person rewrites what the other corrects in two places: nothing either wrote is lost.
    ["a b c d e", "a x c y e", "a z e", "a z x y e"],
    ["a b c d e", "a z e", "a x c y e", "a x y z e"],
    // A later save of the same typing, whichever side it comes from.
    ["", "By the ga", "By the gate", "By the gate"],
    ["", "By the gate", "By the ga", "By the gate"],
    ["a b", "a", "a b c", "a c"],
  ])("%j with %j and %j", (before, mine, theirs, joined) => {
    expect(mergeText(before, mine, theirs)).toBe(joined);
  });
  it("can tell words written in the same place from words written apart", () => {
    expect(mergeText("a b c", "x b c", "a b y", true)).toBe("x b y");
    expect(mergeText("a b c", "a x c", "a y c", true)).toBeUndefined();
  });
  it("treats very long texts with nothing in common as rewritten", () => {
    const words = (word: string) => Array.from({ length: 2100 }, (_, i) => word + i).join(" ");
    const joined = mergeText(
      `start ${words("a")} end`,
      `start ${words("b")} end`,
      `x start ${words("a")} end`,
    );
    expect(joined).toBe(`x start ${words("b")} end`);
  });
});
