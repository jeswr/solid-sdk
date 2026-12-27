// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { SIGN_RUN, signOf } from "../editor/footnote-signs";

/** Absolute document positions; `to` is exclusive. */
export interface FindMatch {
  readonly from: number;
  readonly to: number;
  /** A linked item whose label has the words. Its name is not text here, so it is never replaced. */
  readonly linked?: true;
}

const LEAF = "\ufffc";
const cache = new WeakMap<Node, { query: string; matchCase: boolean; matches: FindMatch[] }>();

/**
 * Literal matches in document order. Text is searched one block at a time, so a match can span
 * formatting but never a block, a line break or a smart chip. A chip whose own label has the
 * words is one match, however often they occur in it. Positions come from the document
 * itself: one UTF-16 unit stands in for each inline leaf, so offsets in the block's text are
 * offsets in the document.
 */
export function findMatches(doc: Node, query: string, matchCase = false): readonly FindMatch[] {
  if (!query || query.includes(LEAF)) return [];
  const cached = cache.get(doc);
  if (cached?.query === query && cached.matchCase === matchCase) return cached.matches;
  const literal = query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const pattern = new RegExp(literal, matchCase ? "gu" : "giu");
  const matches: FindMatch[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    let text = node.textBetween(0, node.content.size, undefined, LEAF);
    // The sign of a footnote is no word: a match ends there, and never replaces it.
    node.forEach((child, offset) => {
      const run = child.isText && signOf(child.marks) && SIGN_RUN.exec(child.text as string);
      if (!run) return;
      const at = offset + run.index;
      text = text.slice(0, at) + LEAF.repeat(run[0].length) + text.slice(at + run[0].length);
    });
    for (const match of text.matchAll(pattern)) {
      const from = position + 1 + match.index;
      matches.push({ from, to: from + match[0].length });
    }
    node.forEach((child, offset) => {
      if (child.type.name === "chip" && String(child.attrs.label).search(pattern) >= 0)
        matches.push({ from: position + 1 + offset, to: position + 2 + offset, linked: true });
    });
    return false;
  });
  matches.sort((a, b) => a.from - b.from);
  cache.set(doc, { query, matchCase, matches });
  return matches;
}

/** Replace the matches in text, leaving linked items as they are; undone in one step. */
export function replaceMatches(
  tr: Transaction,
  matches: readonly FindMatch[],
  replacement: string,
): Transaction {
  // Last match first, so earlier positions stay valid.
  for (const { from, to, linked } of [...matches].reverse())
    if (!linked) tr.insertText(replacement, from, to);
  return tr;
}

/** The index of the first replaceable match at or after `position`, wrapping to the first. */
export function nextMatch(matches: readonly FindMatch[], position: number): number {
  const next = matches.findIndex(({ from, linked }) => !linked && from >= position);
  return next >= 0
    ? next
    : Math.max(
        0,
        matches.findIndex(({ linked }) => !linked),
      );
}
