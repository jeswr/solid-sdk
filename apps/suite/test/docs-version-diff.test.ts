// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentNode } from "../src/apps/docs/lib/diff";
import { footnoteHref, SIGN } from "../src/apps/docs/lib/editor/footnotes";
import {
  DIFF_ADDED,
  DIFF_REMOVED,
  DIFF_REMOVED_END,
  versionDiffDecorations,
  versionDiffMarks,
} from "../src/apps/docs/lib/editor/version-diff";
import { groupVersions } from "../src/apps/docs/lib/editor/version-groups";
import { findMatches } from "../src/apps/docs/lib/find/find";
import { formatDay } from "../src/lib/dates";

const editors: Editor[] = [];
function doc(content: string | JSONContent) {
  const e = new Editor({ extensions: baseExtensions(vi.fn()), content });
  editors.push(e);
  return e.state.doc;
}
const json = (content: string | JSONContent) => doc(content).toJSON() as DocumentNode;
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy();
});

it("marks inline deletions, insertions and formatting at document positions", () => {
  const before = doc("<p>Intro</p><p>The quick brown fox</p>");
  const marks = versionDiffMarks(
    before,
    json("<p>Intro</p><p>The <strong>quick</strong> red fox jumps</p>"),
  );
  // "Intro" occupies 0..7, so the second block's text starts at 8.
  expect(marks).toContainEqual({ kind: "formatted", from: 12, to: 17 });
  expect(marks.filter((mark) => mark.kind === "deleted").length).toBeGreaterThan(0);
  const inserted = marks.filter((mark) => mark.kind === "inserted");
  expect(inserted.map((mark) => mark.text).join("")).toContain("jumps");
  for (const mark of marks) {
    if ("from" in mark) {
      expect(mark.from).toBeGreaterThanOrEqual(8);
      expect(mark.to).toBeLessThanOrEqual(before.content.size);
    }
  }
  expect(versionDiffMarks(before, before.toJSON() as DocumentNode)).toEqual([]);
});

it("names an inserted footnote in a comparison and keeps its sign outside search results", () => {
  const after = doc(`<p>Start<a href="${footnoteHref("one")}">${SIGN}</a> end ${SIGN}</p>`);
  const marks = versionDiffMarks(doc("<p>Start</p>"), after.toJSON() as DocumentNode);
  expect(marks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining("[footnote]") }),
    ]),
  );
  expect(findMatches(after, SIGN)).toEqual([{ from: 12, to: 13 }]);
  expect(findMatches(after, "Start end")).toEqual([]);
  expect(findMatches(after, "end")).toEqual([{ from: 8, to: 11 }]);
});
it("keeps all adjoining references out of find and replace", () => {
  const body = doc(`<p>A<a href="${footnoteHref("one")}">${SIGN}${SIGN}</a>B${SIGN}</p>`);
  expect(findMatches(body, SIGN)).toEqual([{ from: 5, to: 6 }]);
  expect(findMatches(body, "B")).toEqual([{ from: 4, to: 5 }]);
});
it("places whole-block insertions after the blocks they follow or replace", () => {
  const before = doc("<p>One</p><p>Two</p><p>Three</p>");
  expect(versionDiffMarks(before, json("<p>Zero</p><p>One</p><p>Two</p><p>Three</p>"))).toEqual([
    { kind: "inserted-block", at: 0, text: "Zero" },
  ]);
  expect(
    versionDiffMarks(
      before,
      json("<p>One</p><p>Two</p><ul><li><p>a</p></li><li><p>b<br>c</p></li></ul><p>Three</p>"),
    ),
  ).toEqual([{ kind: "inserted-block", at: 10, text: "a\nb\nc" }]);
  expect(versionDiffMarks(before, json("<p>One</p><p>Three</p>"))).toEqual([
    { kind: "deleted-block", from: 5, to: 10 },
  ]);
  // A moved block is a deletion plus an insertion placed after the removed run.
  const moved = versionDiffMarks(before, json("<p>Two</p><p>Three</p><p>One</p>"));
  expect(moved).toContainEqual({ kind: "deleted-block", from: 0, to: 5 });
  expect(moved).toContainEqual({ kind: "inserted-block", at: 17, text: "One" });
  const leading = versionDiffMarks(doc("<p>One</p><p>Keep</p>"), json("<hr><p>Keep</p><p>One</p>"));
  expect(leading).toContainEqual({ kind: "inserted-block", at: 5, text: "" });
});

it("reports attribute-only block changes and corrects for wide inline leaves", () => {
  const heading = versionDiffMarks(doc("<p>Title</p>"), json("<h1>Title</h1>"));
  expect(heading).toEqual([{ kind: "formatted", from: 1, to: 6 }]);
  const ruled = doc("<p>a</p><hr><p>b</p>");
  const changedRule = structuredClone(ruled.toJSON()) as { content: { attrs?: object }[] };
  (changedRule.content[1] as { attrs?: object }).attrs = { changed: true };
  const rule = versionDiffMarks(ruled, changedRule as unknown as DocumentNode);
  expect(rule).toHaveLength(1);
  expect(versionDiffDecorations(ruled, rule).find()).toEqual([]);
  const chip: JSONContent = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "ab" },
          { type: "chip", attrs: { href: "https://pod.example/x" } },
          { type: "text", text: "cd" },
        ],
      },
    ],
  };
  const withChip = doc(chip);
  const after = structuredClone(withChip.toJSON()) as {
    content: { content: { text?: string }[] }[];
  };
  (after.content[0]?.content[2] as { text: string }).text = "c";
  (after.content[0]?.content[0] as { text: string }).text = "b";
  // PM: a=1 b=2 chip=3 c=4 d=5. The diff counts the chip as two positions.
  expect(versionDiffMarks(withChip, after as unknown as DocumentNode)).toEqual([
    { kind: "deleted", from: 1, to: 2 },
    { kind: "deleted", from: 5, to: 6 },
  ]);
});

it("renders decorations with text-only widgets", () => {
  const before = doc("<p>Hello world</p><p>Gone</p>");
  const marks = versionDiffMarks(
    before,
    json("<p>Hello <em>brave</em> world</p><p>New</p><p>x</p>"),
  );
  const set = versionDiffDecorations(before, [
    ...marks,
    { kind: "inserted", at: 1, text: "<img src=x onerror=alert(1)>" },
    { kind: "inserted-block", at: 0, text: "" },
    { kind: "deleted", from: 3, to: 3 },
    { kind: "formatted", from: 2, to: 4 },
    { kind: "deleted-block", from: 13, to: 19 },
  ]);
  const found = set.find();
  expect(found.length).toBeGreaterThan(3);
  const rendered = found
    .map((decoration) => (decoration as unknown as { type: { toDOM?: () => HTMLElement } }).type)
    .filter((type) => typeof type.toDOM === "function")
    .map((type) => (type.toDOM as () => HTMLElement)());
  expect(rendered.some((element) => element.tagName === "INS")).toBe(true);
  expect(rendered.some((element) => element.textContent === "Added: Content added")).toBe(true);
  for (const element of rendered) expect(element.querySelector("img")).toBeNull();
});

it("announces insertions and removals with visually hidden text, not aria-label (L5)", () => {
  const before = doc("<p>Hello world</p><p>Gone</p>");
  const set = versionDiffDecorations(before, [
    { kind: "inserted", at: 1, text: "brave" },
    { kind: "inserted-block", at: 0, text: "New" },
    { kind: "deleted", from: 7, to: 12 },
    { kind: "deleted-block", from: 13, to: 19 },
  ]);
  const rendered = set
    .find()
    .map((decoration) => (decoration as unknown as { type: { toDOM?: () => HTMLElement } }).type)
    .filter((type) => typeof type.toDOM === "function")
    .map((type) => (type.toDOM as () => HTMLElement)());
  const ins = rendered.find((element) => element.tagName === "INS") as HTMLElement;
  expect(ins.getAttribute("aria-label")).toBeNull();
  expect(ins.querySelector(".su-sr-only")?.textContent).toBe(`${DIFF_ADDED} `);
  expect(ins.textContent).toBe("Added: brave");
  const block = rendered.find((element) => element.tagName === "DIV") as HTMLElement;
  expect(block.textContent).toBe("Added: New");
  const hiddenText = rendered
    .filter((element) => element.className === "su-sr-only")
    .map((element) => element.textContent);
  // Inline removal: start and end markers; removed block: a start marker inside it.
  expect(hiddenText).toEqual([`${DIFF_REMOVED} `, ` ${DIFF_REMOVED_END}`, `${DIFF_REMOVED} `]);
  const positions = set.find().map(({ from }) => from);
  expect(positions).toContain(14);
});

it("groups named versions first and the rest by local day", () => {
  const now = new Date(2026, 10, 12, 15).getTime();
  const at = (day: number, hour = 9) => new Date(2026, 10, day, hour).toISOString();
  const versions = [
    { id: 1, created: at(12), kind: "automatic" as const },
    { id: 2, created: at(12, 8), kind: "named" as const },
    { id: 3, created: at(11), kind: "automatic" as const },
    { id: 4, created: at(12, 7), kind: "automatic" as const },
    { id: 5, created: at(3), kind: "automatic" as const },
    { id: 6, created: "not a date", kind: "automatic" as const },
  ];
  const groups = groupVersions(versions, now);
  expect(groups.map((group) => [group.label, group.versions.map((version) => version.id)])).toEqual(
    [
      ["Named versions", [2]],
      ["Today", [1, 4]],
      ["Yesterday", [3]],
      [formatDay("2026-11-03"), [5]],
      ["Unknown date", [6]],
    ],
  );
  expect(groupVersions([], now)).toEqual([]);
});
