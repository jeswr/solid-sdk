// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import * as anchoring from "../src/apps/docs/lib/anchoring";
import {
  CONTEXT_FREE_FUZZY_LENGTH,
  fuzzyQuoteRange,
  MIN_FUZZY_QUOTE_LENGTH,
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
  expect(fuzzyQuoteRange(e.state.doc, anchor("quick b"))).toBeUndefined();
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
  const range = fuzzyQuoteRange(e.state.doc, anchor("twoooooo", "one ", " three")) as {
    from: number;
    to: number;
  };
  expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(e.state.doc.textBetween(range.from, range.to)).toBe("two");
});

it("never guesses a short deleted quote onto common fragments elsewhere (M1)", () => {
  expect(MIN_FUZZY_QUOTE_LENGTH).toBe(8);
  expect(CONTEXT_FREE_FUZZY_LENGTH).toBe(32);
  const e = editor(
    "<p>A cat sat at the mat. That hat is at the flat; the cart and the coat sat there.</p>",
  );
  // Quotes under eight code points are never fuzzy-matched, however similar.
  expect(fuzzyQuoteRange(e.state.doc, anchor("hat sat"))).toBeUndefined();
  expect(
    resolveCommentAnchor(e.state, anchor("cats", "I really like ", " a lot.")),
  ).toBeUndefined();
  // A deleted 8-character quote whose saved context is gone stays unanchored...
  const deleted = anchor("the cats", "I really like ", " a lot.");
  expect(fuzzyQuoteRange(e.state.doc, deleted)).toBeUndefined();
  expect(resolveCommentAnchor(e.state, deleted)).toBeUndefined();
  // ...although without the context gate the same quote would land on "the cat".
  expect(fuzzyQuoteRange(e.state.doc, anchor("the cats"))).toBeDefined();
});

it("re-anchors a short edited quote when its saved context is still beside it (M1)", () => {
  const e = editor("<p>Intro text. I really like the cuts a lot. Outro.</p>");
  const range = fuzzyQuoteRange(e.state.doc, anchor("the cats", "I really like ", " a lot.")) as {
    from: number;
    to: number;
  };
  expect(e.state.doc.textBetween(range.from, range.to)).toBe("the cuts");
  // Only the suffix survived: still enough agreement.
  const e2 = editor("<p>Intro text. We adore the cuts a lot. Outro.</p>");
  const suffixOnly = fuzzyQuoteRange(
    e2.state.doc,
    anchor("the cats", "I really like ", " a lot."),
  ) as { from: number; to: number };
  expect(e2.state.doc.textBetween(suffixOnly.from, suffixOnly.to)).toBe("the cuts");
  // A long quote is distinctive enough to anchor without context agreement.
  const long = "The quick brown fox jumps over the lazy dog";
  const e3 = editor(`<p>Unrelated start. ${long.replace("jumps", "jumped")} unrelated end.</p>`);
  const moved = fuzzyQuoteRange(e3.state.doc, anchor(long, "gone prefix ", " gone suffix")) as {
    from: number;
    to: number;
  };
  expect(e3.state.doc.textBetween(moved.from, moved.to)).toContain("quick brown fox jumped");
});

it("memoises text fallbacks per document and anchor, misses included (M2)", () => {
  const e = editor("<p>Intro</p><p>The quick brown fox jumps over the lazy dog</p>");
  const spy = vi.spyOn(anchoring, "reanchor");
  const hit = anchor("quick red fox jumped", "The ", " over the lazy dog");
  const miss = anchor("zzzzzzzzzzzzzzzz qqqqqqqq");
  const range = resolveCommentAnchor(e.state, hit);
  expect(range).toBeDefined();
  expect(resolveCommentAnchor(e.state, miss)).toBeUndefined();
  const calls = spy.mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  // Same document, equal anchors (new objects): answered from the cache.
  for (let i = 0; i < 5; i++) {
    expect(resolveCommentAnchor(e.state, { ...hit })).toEqual(range);
    expect(resolveCommentAnchor(e.state, { ...miss })).toBeUndefined();
  }
  expect(spy.mock.calls.length).toBe(calls);
  // A selection change keeps the document node, so the cache still applies.
  e.commands.setTextSelection(3);
  resolveCommentAnchor(e.state, hit);
  expect(spy.mock.calls.length).toBe(calls);
  // An edit makes a new document node, which is searched afresh.
  e.commands.insertContentAt(1, "New ");
  const moved = resolveCommentAnchor(e.state, hit) as { from: number; to: number };
  expect(spy.mock.calls.length).toBeGreaterThan(calls);
  expect(e.state.doc.textBetween(moved.from, moved.to)).toContain("quick brown fox");
});
