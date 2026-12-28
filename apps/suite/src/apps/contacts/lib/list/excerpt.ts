// AUTHORED-BY Claude Opus 5.6
import type { HighlightField, HighlightRange, ListContact } from "./types";

const NAMES: readonly HighlightField[] = ["displayName", "givenName", "familyName"];
/** How much of a long note is shown before the match, and in all. */
const BEFORE = 24;
const LENGTH = 90;

export interface MatchReason {
  readonly field: HighlightField;
  /** The part of the field around the match. */
  readonly text: string;
  /** Offsets of the matches in `text`. */
  readonly ranges: readonly { readonly start: number; readonly end: number }[];
}

/** Why a contact matched when it isn't (only) for its name: the first other field that did. */
export function matchReason(
  contact: ListContact,
  highlights: readonly HighlightRange[],
): MatchReason | undefined {
  const first = highlights.find(({ field }) => !NAMES.includes(field));
  if (!first) return undefined;
  const { field, index } = first;
  const value = contact[field] as string | readonly string[];
  const full = typeof value === "string" ? value : (value[index] as string);
  let from = 0;
  if (first.start > BEFORE) {
    // Start at a word, or at the match itself when one long word comes before it.
    const space = full.indexOf(" ", first.start - BEFORE);
    from = space < 0 || space >= first.start ? first.start : space + 1;
  }
  const to = Math.max(first.end, from + LENGTH);
  const lead = from ? "…" : "";
  const shift = lead.length - from;
  return {
    field,
    text: lead + full.slice(from, to).toWellFormed() + (to < full.length ? "…" : ""),
    ranges: highlights
      .filter((range) => range.field === field && range.index === index && range.end <= to)
      .map(({ start, end }) => ({ start: start + shift, end: end + shift })),
  };
}
