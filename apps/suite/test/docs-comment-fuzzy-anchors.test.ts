// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import * as anchoring from "../src/apps/docs/lib/anchoring";
import {
  fuzzyQuoteRange,
  quoteRange,
  resolveCommentAnchor,
} from "../src/apps/docs/lib/editor/comment-anchors";
import type { CommentAnchor } from "../src/apps/docs/lib/model/comments";

const editors: Editor[] = [];
function editor(content: string) {
  const e = new Editor({ extensions: baseExtensions(fetch), content });
  editors.push(e);
  return e;
}
const anchor = (exact: string, prefix = "", suffix = ""): CommentAnchor => ({
  exact,
  prefix,
  suffix,
  start: "!",
  end: "!",
});
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy();
  vi.restoreAllMocks();
});

it("re-anchors an edited quote when neither Yjs positions nor the exact text resolve", () => {
  const e = editor("<p>Intro</p><p>The quick brown fox jumps over the lazy dog</p>");
  const edited = anchor("quick red fox jumped", "The ", " over the lazy dog");
  expect(quoteRange(e.state.doc, edited)).toBeUndefined();
  const range = resolveCommentAnchor(e.state, edited) as { from: number; to: number };
  expect(e.state.doc.textBetween(range.from, range.to)).toContain("quick brown fox");
  // An exact quote still wins over a fuzzy one.
  expect(resolveCommentAnchor(e.state, anchor("lazy dog"))).toEqual(
    quoteRange(e.state.doc, anchor("lazy dog")),
  );
});

it("finds the quote from its suffix, or by sweeping, when the prefix is gone", () => {
  const e = editor("<p>Completely new opening. A sentense with a typo ends here.</p>");
  const bySuffix = fuzzyQuoteRange(
    e.state.doc,
    anchor("sentence with a typo", "missing prefix ", " ends here."),
  ) as { from: number; to: number };
  expect(e.state.doc.textBetween(bySuffix.from, bySuffix.to)).toContain("with a typo");
  const swept = fuzzyQuoteRange(e.state.doc, anchor("sentence with a typo")) as {
    from: number;
    to: number;
  };
  expect(e.state.doc.textBetween(swept.from, swept.to)).toContain("with a typo");
});

it("maps astral characters and block boundaries back to document positions", () => {
  const e = editor("<p>😀😀 alpha beta gamma</p><p>delta epsilon</p>");
  const range = fuzzyQuoteRange(e.state.doc, anchor("alpha betta gamma", "😀😀 ")) as {
    from: number;
    to: number;
  };
  expect(e.state.doc.textBetween(range.from, range.to)).toBe("alpha beta gamma");
  const across = fuzzyQuoteRange(e.state.doc, anchor("gamma\ndelta epsilom")) as {
    from: number;
    to: number;
  };
  expect(e.state.doc.textBetween(across.from, across.to, "\n")).toContain("gamma\ndelta epsilo");
});

it("leaves short, blank, dissimilar and malformed quotes unanchored", () => {
  const e = editor("<p>The quick brown fox</p>");
  expect(fuzzyQuoteRange(e.state.doc, anchor("fax"))).toBeUndefined();
  expect(fuzzyQuoteRange(e.state.doc, anchor("     "))).toBeUndefined();
  expect(resolveCommentAnchor(e.state, anchor("zzzzzzzzzzzzzzzz qqqqqqqq"))).toBeUndefined();
  vi.spyOn(anchoring, "reanchor").mockImplementation(() => {
    throw new RangeError("bad selector");
  });
  expect(fuzzyQuoteRange(e.state.doc, anchor("quick brwn fox"))).toBeUndefined();
});

it("keeps the best of several candidate windows", () => {
  const e = editor("<p>one two three</p>");
  const results = [
    { status: "orphan", confidence: 0.1 },
    { status: "anchored", confidence: 0.6, range: { start: 0, end: 3 } },
    { status: "anchored", confidence: 0.9, range: { start: 4, end: 7 } },
    { status: "anchored", confidence: 0.7, range: { start: 8, end: 13 } },
  ];
  const spy = vi
    .spyOn(anchoring, "reanchor")
    .mockImplementation(() => (results.shift() ?? results[0]) as never);
  // "two" and "three" each occur once as prefix/suffix hints, plus the sweep start.
  const range = fuzzyQuoteRange(e.state.doc, anchor("twoo", "one ", " three")) as {
    from: number;
    to: number;
  };
  expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(e.state.doc.textBetween(range.from, range.to)).toBe("two");
});
