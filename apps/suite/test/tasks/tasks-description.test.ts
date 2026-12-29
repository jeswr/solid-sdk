// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  descriptionBlocks,
  descriptionMarkdown,
} from "../../src/apps/tasks/lib/format/description";

describe("task descriptions as Markdown", () => {
  it("keeps line breaks, links typed addresses and shows angle brackets as typed", () => {
    expect(descriptionMarkdown("One\nSee https://a.example/x_(y). Use <name>")).toBe(
      "One  \nSee <https://a.example/x_(y)>. Use \\<name>  ",
    );
  });
  it("leaves code, written links and linked addresses alone", () => {
    for (const text of [
      "`https://a.example <b>`",
      "[site](https://a.example/)",
      "<https://a.example/>",
    ])
      expect(descriptionMarkdown(text)).toBe(`${text}  `);
    expect(descriptionMarkdown("```\n<b> https://a.example\n```\nafter")).toBe(
      "```\n<b> https://a.example\n```\nafter  ",
    );
  });
  it("does not link an address that hides its host", () => {
    expect(descriptionMarkdown("https://trusted@other.example/")).toBe(
      "https://trusted@other.example/  ",
    );
  });
  it("splits paragraphs but not a code block with an empty line", () => {
    expect(descriptionBlocks("One\ntwo\n\n\n```\na\n\nb\n```")).toEqual([
      { start: 0, text: "One\ntwo" },
      { start: 10, text: "```\na\n\nb\n```" },
    ]);
    expect(descriptionBlocks("")).toEqual([]);
  });
});
