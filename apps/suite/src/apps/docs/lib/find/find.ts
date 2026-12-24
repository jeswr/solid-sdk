// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

/** Absolute document positions; `to` is exclusive. */
export interface FindMatch {
  readonly from: number;
  readonly to: number;
}

const LEAF = "\ufffc";
const cache = new WeakMap<Node, { query: string; matchCase: boolean; matches: FindMatch[] }>();

/**
 * Literal matches in document order. Text is searched one block at a time, so a match can span
 * formatting but never a block, a line break or a smart chip. Positions come from the document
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
    const text = node.textBetween(0, node.content.size, undefined, LEAF);
    for (const match of text.matchAll(pattern)) {
      const from = position + 1 + match.index;
      matches.push({ from, to: from + match[0].length });
    }
    return false;
  });
  cache.set(doc, { query, matchCase, matches });
  return matches;
}

/** Replace matches of the transaction's document; undone in one step. */
export function replaceMatches(
  tr: Transaction,
  matches: readonly FindMatch[],
  replacement: string,
): Transaction {
  // Last match first, so earlier positions stay valid.
  for (const { from, to } of [...matches].reverse()) tr.insertText(replacement, from, to);
  return tr;
}

/** The index of the first match at or after `position`, wrapping to the first. */
export function nextMatch(matches: readonly FindMatch[], position: number): number {
  return Math.max(
    0,
    matches.findIndex(({ from }) => from >= position),
  );
}
