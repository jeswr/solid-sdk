// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { blockIds, closing, opening, placeBlock } from "../src/blocks.ts";

const source = (before: string, after = before) =>
  `- **X-1.** One.\n\n${before}${opening("t")}\n${before}| old |\n${after}${closing("t")}\n\n${before}Two.\n`;
const place = (text: string, indent: string) =>
  placeBlock(text, { file: "x.md", id: "t", text: `${indent}| new |` });

describe("a generated block", () => {
  it.each([
    ["at the start of a line", ""],
    ["indented under a list item", "  "],
  ])("%s keeps its markers and the text around it", (_, indent) => {
    expect(place(source(indent), indent)).toBe(source(indent).replace("old", "new"));
    expect(blockIds(source(indent))).toEqual(["t"]);
  });

  it.each([
    ["  ", ""],
    ["", "  "],
    ["  ", "    "],
  ])("needs the same indentation for both markers (%j and %j)", (before, after) => {
    expect(() => place(source(before, after), before)).toThrow("x.md has no block t");
  });
});
