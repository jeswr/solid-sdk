// AUTHORED-BY Claude Opus 5.6
import type { PlacesSnapshot } from "@jeswr/solid-places";

/** A word in the notes that starts with # and has a letter: "#holiday", but not "#4". */
const TAG = /(?<![\p{L}\p{N}_#&/])#(?=[\p{N}_-]*\p{L})[\p{L}\p{M}\p{N}_-]+/gu;

/** The notes in order, cut into text and tags. */
export function splitTags(notes: string): { text: string; tag?: string }[] {
  const parts: { text: string; tag?: string }[] = [];
  let from = 0;
  for (const { 0: text, index } of notes.matchAll(TAG)) {
    if (index > from) parts.push({ text: notes.slice(from, index) });
    parts.push({ text, tag: text.toLowerCase() });
    from = index + text.length;
  }
  if (from < notes.length) parts.push({ text: notes.slice(from) });
  return parts;
}
export const hasTag = (notes: string | undefined, tag: string) =>
  splitTags(notes ?? "").some((part) => part.tag === tag);
/** Every tag in use, in alphabetical order. */
export function allTags({ places }: PlacesSnapshot): string[] {
  const tags = places.flatMap(({ data }) =>
    splitTags(data.notes ?? "").flatMap(({ tag }) => tag ?? []),
  );
  return [...new Set(tags)].sort((a, b) => a.localeCompare(b));
}
