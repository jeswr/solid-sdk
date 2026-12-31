// AUTHORED-BY GPT-6.3 Astra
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
  /** Only review actions should change text that is part of a pending suggestion. */
  readonly suggested?: true;
}

const LEAF = "\ufffc";
const cache = new WeakMap<
  Node,
  {
    query: string;
    matchCase: boolean;
    wholeWords: boolean;
    matches: FindMatch[];
  }
>();

/** Segment once per matching block. Offsets are UTF-16 here and in ProseMirror. */
function* occurrences(text: string, pattern: RegExp, words?: Intl.Segmenter) {
  let edges: Set<number> | undefined;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (words) {
      if (!edges) {
        edges = new Set([text.length]);
        for (const { index } of words.segment(text)) edges.add(index);
      }
      if (!edges.has(match.index) || !edges.has(pattern.lastIndex)) {
        // A valid phrase may begin inside a rejected one. Move to the
        // next boundary, which also keeps the index clear of surrogate pairs.
        pattern.lastIndex = match.index + 1;
        while (!edges.has(pattern.lastIndex)) pattern.lastIndex++;
        continue;
      }
    }
    yield match;
  }
}

/**
 * Literal matches in document order. Text is searched one block at a time, so a match can span
 * formatting but never a block, a line break or a smart chip. A chip whose own label has the
 * words is one match, however often they occur in it. Positions come from the document
 * itself: one UTF-16 unit stands in for each inline leaf, so offsets in the block's text are
 * offsets in the document.
 */
export function findMatches(
  doc: Node,
  query: string,
  matchCase = false,
  wholeWords = false,
): readonly FindMatch[] {
  if (!query || query.includes(LEAF)) return [];
  const cached = cache.get(doc);
  if (cached?.query === query && cached.matchCase === matchCase && cached.wholeWords === wholeWords)
    return cached.matches;
  const words = wholeWords ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;
  const literal = query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const pattern = new RegExp(literal, matchCase ? "gu" : "giu");
  const matches: FindMatch[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    let text = node.textBetween(0, node.content.size, undefined, LEAF);
    const pending: FindMatch[] = [];
    // The sign of a footnote is no word: a match ends there, and never replaces it.
    node.forEach((child, offset) => {
      if (
        child.marks.some(
          ({ type }) => type.name === "suggestionInsert" || type.name === "suggestionDelete",
        )
      )
        pending.push({ from: offset, to: offset + child.nodeSize });
      const run = child.isText && signOf(child.marks) && SIGN_RUN.exec(child.text as string);
      if (!run) return;
      const at = offset + run.index;
      text = text.slice(0, at) + LEAF.repeat(run[0].length) + text.slice(at + run[0].length);
    });
    let index = 0;
    for (const match of occurrences(text, pattern, words)) {
      while (index < pending.length && (pending[index] as FindMatch).to <= match.index) index++;
      const change = pending[index];
      const from = position + 1 + match.index;
      const to = from + match[0].length;
      matches.push(
        change && change.from < match.index + match[0].length
          ? { from, to, suggested: true }
          : { from, to },
      );
    }
    node.forEach((child, offset) => {
      if (
        child.type.name === "chip" &&
        !occurrences(String(child.attrs.label), pattern, words).next().done
      )
        matches.push({ from: position + 1 + offset, to: position + 2 + offset, linked: true });
    });
    return false;
  });
  matches.sort((a, b) => a.from - b.from);
  cache.set(doc, { query, matchCase, wholeWords, matches });
  return matches;
}

export function replaceable(match: FindMatch) {
  return !match.linked && !match.suggested;
}

/** Replace the matches in ordinary text in one transaction. */
export function replaceMatches(
  tr: Transaction,
  matches: readonly FindMatch[],
  replacement: string,
): Transaction {
  // Last match first, so earlier positions stay valid.
  for (const match of [...matches].reverse())
    if (replaceable(match)) tr.insertText(replacement, match.from, match.to);
  return tr;
}

/** The index of the first replaceable match at or after `position`, wrapping to the first. */
export function nextMatch(matches: readonly FindMatch[], position: number): number {
  const next = matches.findIndex((match) => replaceable(match) && match.from >= position);
  return next >= 0 ? next : Math.max(0, matches.findIndex(replaceable));
}
