// AUTHORED-BY Claude Opus 5.6
import { tokenize } from "../../../../lib/search";
import { fits, isClose } from "./search";

/** What was looked for; `close` accepts words one slip away, as `rankNotes` does. */
export interface Sought {
  readonly query: string;
  readonly close?: boolean;
}
export type Span = readonly [start: number, end: number];

/** The words of `text` that a search was about, in order. */
export function matchSpans(text: string, { query, close = false }: Sought): Span[] {
  const words = tokenize(query).map((token) => token.term);
  const spans: Span[] = [];
  for (const { term, start, end } of tokenize(text)) {
    if (!words.some((word) => fits(term, word) || (close && isClose(word, term)))) continue;
    // One written word can give several terms.
    if (start >= (spans.at(-1)?.[1] ?? 0)) spans.push([start, end]);
  }
  return spans;
}

/** Text cut at its matches, for a mark around each. */
export function splitAt(text: string, spans: readonly Span[]) {
  const parts: { text: string; match: boolean }[] = [];
  let at = 0;
  for (const [start, end] of spans) {
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/** How much of a long line is shown before the match in it. */
const LEAD = 40;

/**
 * The text from where the search found something, when that is after what a card shows of it
 * (`shown` characters); otherwise the text as it is.
 */
export function fromMatch(text: string, sought: Sought, shown: number): string {
  const first = matchSpans(text, sought)[0]?.[0];
  if (first === undefined || first < shown) return text;
  const line = text.lastIndexOf("\n", first) + 1;
  if (first - line <= LEAD) return `…${text.slice(line)}`;
  const space = text.indexOf(" ", first - LEAD);
  return `…${text.slice(space >= 0 && space < first ? space + 1 : first)}`;
}
