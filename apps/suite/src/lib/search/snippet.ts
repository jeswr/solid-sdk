// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { matches, queryTerms, SearchIndexError, segmenter, tokenize } from "./text";

export interface HighlightRange {
  start: number;
  end: number;
}

export interface SearchSnippet {
  text: string;
  /** Half-open UTF-16 source offsets; highlights are relative to text. No injected HTML. */
  start: number;
  end: number;
  highlights: HighlightRange[];
}

/** Graphemes in a snippet. */
export const SNIPPET = 160;
/** Graphemes shown before a match, so that it can be seen in a line that is cut short. */
export const LEAD = 24;

/**
 * A grapheme-safe window around the first matching word (or the beginning if none).
 * maxLength is a positive safe integer in graphemes, a soft cap enlarged to include
 * the complete first matching word. Whole matching words are highlighted, including
 * prefix matches. No ellipses are inserted, so offsets always address original text.
 * With `near`, the window opens `lead` graphemes before the first match at or after `at`.
 */
export function createSnippet(
  text: string,
  query: string,
  maxLength = SNIPPET,
  near?: { at: number; lead: number },
): SearchSnippet {
  const tokens = tokenize(text);
  const terms = queryTerms(query);
  if (!Number.isSafeInteger(maxLength) || maxLength < 1) {
    throw new SearchIndexError("invalid-input", "Snippet length must be a positive safe integer");
  }
  const hits = tokens.filter((token) => matches(token.term, terms));
  const boundaries = [...segmenter("grapheme").segment(text)].map((part) => part.index);
  boundaries.push(text.length);
  const first = near ? hits.find((hit) => hit.start >= near.at) : hits[0];
  const hitStart = first ? boundaries.indexOf(first.start) : 0;
  const hitEnd = first ? boundaries.indexOf(first.end) : 0;
  const length = Math.max(maxLength, hitEnd - hitStart);
  const before = near ? near.lead : Math.floor((length - (hitEnd - hitStart)) / 2);
  const left = Math.max(0, hitStart - before);
  const right = Math.min(boundaries.length - 1, left + length);
  const start = boundaries[near ? left : Math.max(0, right - length)] as number;
  const end = boundaries[right] as number;
  return {
    text: text.slice(start, end),
    start,
    end,
    highlights: hits
      .filter((hit) => hit.start >= start && hit.end <= end)
      .map((hit) => ({ start: hit.start - start, end: hit.end - start })),
  };
}

/** Read before and after a match: enough for a snippet, whatever the length of the text. */
const BEFORE = 60;
const AFTER = 240;
/** The snippet of a long text that shows its passage at `at`, without reading the rest. */
export function createPassage(text: string, query: string, at: number): SearchSnippet {
  const gap = /\s/gu;
  gap.lastIndex = Math.max(0, at - BEFORE);
  const space = gap.exec(text)?.index ?? at;
  const from = at <= BEFORE ? 0 : Math.min(space, at);
  gap.lastIndex = at + AFTER;
  const to = gap.exec(text)?.index ?? text.length;
  const found = createSnippet(text.slice(from, to), query, undefined, {
    at: at - from,
    lead: LEAD,
  });
  // Leave out the end of a word that the window cut, unless the match is in it.
  const cut = from + found.start ? (/^\S*\s+/u.exec(found.text)?.[0].length ?? 0) : 0;
  const skip = cut <= (found.highlights[0]?.start ?? 0) ? cut : 0;
  return {
    text: found.text.slice(skip),
    start: from + found.start + skip,
    end: from + found.end,
    highlights: found.highlights.map(({ start, end }) => ({
      start: start - skip,
      end: end - skip,
    })),
  };
}
