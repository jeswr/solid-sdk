// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { Node } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { getSchema } from "@tiptap/react";
import { expect, it } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { deriveTitle, wordCount } from "../src/apps/docs/lib/editor/logic";
import { findMatches, nextMatch, replaceMatches } from "../src/apps/docs/lib/find";
import { readDocument } from "../src/apps/docs/lib/outline/validation";

const schema = getSchema(baseExtensions(fetch));
const paragraph = (...content: Node[]) => schema.node("paragraph", null, content);
const text = (value: string, mark?: string, attrs = {}) =>
  schema.text(value, mark ? [schema.mark(mark, attrs)] : []);
const doc = (...content: Node[]) => schema.node("doc", null, content);
const chip = () =>
  schema.node("chip", { iri: "https://alice.example/doc", kind: "doc", label: "Launch brief" });

// Saving builds its snapshot through wordCount. The validator behind it used to reject
// suggestion marks, so a document with a pending suggestion could never be saved.
it.each(["suggestionInsert", "suggestionDelete"])("counts a document with a pending %s", (mark) => {
  const attrs = { id: "a", author: "https://bob.example/#me", created: "2026-12-01T00:00:00Z" };
  const json = doc(paragraph(text("Keep "), text("three more words", mark, attrs))).toJSON();
  expect(wordCount(json).words).toBe(4);
  expect(deriveTitle(json)).toBe("Keep three more words");
});

// A 2,000 row table and a 300,000 word document both used to exceed the validator's limits,
// which also stopped them being saved.
it("counts a very large table and a very long document", () => {
  const cell = schema.node("tableCell", null, [paragraph(text("cell"))]);
  const row = schema.node("tableRow", null, Array<Node>(5).fill(cell));
  expect(
    wordCount(doc(schema.node("table", null, Array<Node>(2000).fill(row))).toJSON()).words,
  ).toBe(10_000);
  expect(
    wordCount(doc(...Array<Node>(3000).fill(paragraph(text("word ".repeat(100))))).toJSON()).words,
  ).toBe(300_000);
});

// Replacing used to land two characters late for every smart chip above the match, turning
// "Before launch" into "Before laLAUNCH" and eating the text after it.
it("replaces the right text after smart chips, breaks and images", () => {
  const before = doc(
    paragraph(text("See "), chip(), text(" and "), chip(), text(".")),
    paragraph(text("a"), schema.node("hardBreak"), text("launch")),
    schema.node("image", { src: "https://alice.example/i.png", alt: "" }),
    schema.node("heading", { level: 2 }, [text("Before "), text("lau", "bold"), text("nch")]),
    paragraph(text("After launch.")),
  );
  const state = EditorState.create({ doc: before });
  const matches = findMatches(before, "LAUNCH");
  expect(matches.map(({ from, to }) => before.textBetween(from, to))).toEqual([
    // Both linked items are found by their names, which are not text.
    "",
    "",
    "launch",
    "launch",
    "launch",
  ]);
  const after = state.apply(replaceMatches(state.tr, matches, "lift-off")).doc;
  const blocks: string[] = [];
  after.descendants((node) => {
    if (node.isTextblock) blocks.push(node.textContent);
  });
  expect(blocks).toEqual(["See  and .", "alift-off", "Before lift-off", "After lift-off."]);
  after.check();
});

it("finds literal text, honours case and never joins text across an atom", () => {
  const source = doc(
    paragraph(text("A.B a.b axb")),
    paragraph(text("a."), chip(), text("b")),
    paragraph(text("ﬁrst 😀 a.b")),
  );
  const found = (query: string, matchCase = false) =>
    findMatches(source, query, matchCase).map(({ from, to }) => source.textBetween(from, to));
  expect(found("a.b")).toEqual(["A.B", "a.b", "a.b"]);
  expect(found("a.Launch")).toEqual([]);
  expect(found("a.b", true)).toEqual(["a.b", "a.b"]);
  expect(found("😀")).toEqual(["😀"]);
  expect(found("")).toEqual([]);
  expect(found("(")).toEqual([]);
  expect(found("axb-")).toEqual([]);
  // A pasted placeholder character must not find, and so replace, a chip.
  expect(found("\ufffc")).toEqual([]);
  // The same document and query answer from the cache, a new query does not.
  expect(findMatches(source, "a.b")).toBe(findMatches(source, "a.b"));
});

it("finds a linked item by its name once, in reading order, and never replaces it", () => {
  const source = doc(
    paragraph(text("The launch: "), chip(), text(" for launch")),
    paragraph(chip()),
  );
  const matches = findMatches(source, "launch");
  expect(matches).toEqual([
    { from: 5, to: 11 },
    { from: 13, to: 14, linked: true },
    { from: 19, to: 25 },
    { from: 27, to: 28, linked: true },
  ]);
  expect(source.nodeAt(13)?.type.name).toBe("chip");
  expect(findMatches(source, "launch", true)).toHaveLength(2);
  expect(findMatches(source, "Launch b", true)).toHaveLength(2);
  const state = EditorState.create({ doc: source });
  const after = state.apply(replaceMatches(state.tr, matches, "start")).doc;
  expect(after.textContent).toBe("The start:  for start");
  expect(findMatches(after, "launch")).toHaveLength(2);
  // Going on to the next replaceable words passes over linked items, also when wrapping.
  expect(nextMatch(matches, 11)).toBe(2);
  expect(nextMatch(matches, 25)).toBe(0);
  expect(nextMatch(findMatches(after, "launch"), 0)).toBe(0);
});

it("deletes matches with an empty replacement and moves on past text that matches itself", () => {
  const source = doc(paragraph(text("cat cat cat")));
  const state = EditorState.create({ doc: source });
  const matches = findMatches(source, "cat");
  expect(state.apply(replaceMatches(state.tr, matches, "")).doc.textContent).toBe("  ");
  const [first] = matches;
  if (!first) throw new Error("expected a match");
  const once = state.apply(replaceMatches(state.tr, [first], "CAT")).doc;
  expect(once.textContent).toBe("CAT cat cat");
  expect(nextMatch(findMatches(once, "cat"), first.from + 3)).toBe(1);
  expect(nextMatch(findMatches(once, "cat"), 99)).toBe(0);
});

it("refuses a chip whose link is not one", () => {
  const chip = (attrs: Record<string, unknown>) =>
    readDocument({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "chip", attrs }] }],
    });
  expect(chip({ iri: "https://pod.test/a", label: "Plan", kind: "file" }).type).toBe("doc");
  for (const attrs of [
    { iri: "javascript:alert(1)", label: "Plan", kind: "file" },
    { iri: "https://pod.test/a", label: 4, kind: "file" },
    { iri: "https://pod.test/a", label: "Plan", kind: "program" },
  ])
    expect(() => chip(attrs)).toThrow("Invalid chip attributes");
});
