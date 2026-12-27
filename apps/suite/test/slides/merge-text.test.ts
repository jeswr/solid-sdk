// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { mergeText, movedPlace } from "../../src/apps/slides/lib/merge-text";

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
    // Words that both wrote are there once.
    [
      "We recieve guests",
      "We gladly receive guests",
      "We receive guests",
      "We gladly receive guests",
    ],
    ["", "- tea\n- milk\n- cake", "- tea\n- cake", "- tea\n- milk\n- cake"],
    ["", "- tea\n- cake", "- tea\n- milk\n- cake", "- tea\n- milk\n- cake"],
    ["", "- tea\n- cake", "- cake", "- tea\n- cake"],
    ["", " tea", "cake", "cake tea"],
    ["", "tea\ncake", "cake", "tea\ncake"],
    ["", "- tea", "- cake\n- milk", "- cake\n- milk\n- tea"],
    ["Meet at 5", "Meet at 6 on Friday", "Meet at 6 sharp", "Meet at 6 sharp on Friday"],
    ["", "Bring cake for everyone", "Bring cake and tea", "Bring cake and tea for everyone"],
    // Words that a deletion brings together stay apart.
    ["one two three four", "one two THREE four", "one", "one THREE"],
  ])("%j with %j and %j", (before, mine, theirs, joined) => {
    expect(mergeText(before, mine, theirs)).toBe(joined);
  });
  it("joins long notes and large pastes even when they contain many short words", () => {
    const passage = "of ".repeat(80_000);
    const start = `Before ${passage}after`;
    expect(mergeText(start, `Start ${passage}after`, `Before ${passage}end`)).toBe(
      `Start ${passage}end`,
    );
    expect(mergeText("First last", `First ${passage}last`, "First end")).toBe(
      `First ${passage}end`,
    );
  });
  it("can tell words written in the same place from words written apart", () => {
    expect(mergeText("a b c", "x b c", "a b y", true)).toBe("x b y");
    expect(mergeText("a b c", "a x c", "a y c", true)).toBeUndefined();
  });
  it("keeps an insertion before an adjacent correction in both orders and across undo", () => {
    const original = "First last";
    const inserted = "First middle last";
    const corrected = "First end";
    const both = "First middle end";
    expect(mergeText(original, inserted, corrected)).toBe(both);
    expect(mergeText(original, corrected, inserted, true)).toBe(both);
    expect(mergeText(inserted, original, both, true)).toBe(corrected);
    expect(mergeText(corrected, original, both, true)).toBe(inserted);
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

it.each([
  ["The gate opens", "The gate opens at noon", 14, 14],
  ["The gate opens", "Today the gate opens", 14, 20],
  ["The gate opens", "Today: The gate opens", 5, 12],
  ["The gate opens", "Maybe The big gate opens soon", 8, 18],
  ["Open the gate", "Open gate", 7, 5],
  ["Open the gate", "Open thee gate", 8, 8],
  ["Open the gate", "Open a gate", 8, 6],
  ["Open the gate", "Open the gate", 3, 3],
  ["one\ntwo", "one more\ntwo", 7, 12],
])("a cursor in %j stays beside its words in %j", (before, after, place, moved) => {
  expect(movedPlace(before, after, place)).toBe(moved);
});
