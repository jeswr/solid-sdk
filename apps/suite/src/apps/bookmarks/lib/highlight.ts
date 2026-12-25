// AUTHORED-BY Claude Opus 5.6
/** Capitals and accents don't matter in a search: "cafe" finds "Café". */
export const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("en-GB");
/** The words of a search, longest first so "gardens" is marked whole rather than as "garden". */
export function searchTerms(search: string): string[] {
  return [...new Set(plain(search).split(/\s+/).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
}
/** Where a search matches in `text`, as pairs of start and end, whatever its capitals and accents. */
function matches(text: string, terms: readonly string[]): [number, number][] {
  if (!terms.length) return [];
  const words = new RegExp(
    terms.map((term) => term.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"),
    "gu",
  );
  const simple = plain(text);
  // Usually nothing changes length. Otherwise note which character each plain one came from.
  let at = (index: number) => index;
  if (simple.length !== text.length || /\p{M}/u.test(text)) {
    const from: number[] = [];
    let index = 0;
    for (const character of text) {
      for (let count = plain(character).length; count > 0; count--) from.push(index);
      index += character.length;
    }
    at = (position) => from[position] ?? text.length;
  }
  return [...simple.matchAll(words)].map((found) => [
    at(found.index),
    at(found.index + found[0].length),
  ]);
}
/** Split text into the parts a search matched and the parts between them. */
export function highlightParts(
  text: string,
  terms: readonly string[],
): { text: string; at: number; hit: boolean }[] {
  const parts: { text: string; at: number; hit: boolean }[] = [];
  let at = 0;
  const add = (end: number, hit: boolean) => {
    if (end > at) parts.push({ text: text.slice(at, end), at, hit });
    at = Math.max(at, end);
  };
  for (const [start, end] of matches(text, terms)) {
    add(start, false);
    add(end, true);
  }
  add(text.length, false);
  return parts;
}
/** An excerpt that starts near the first match, so a result shows why it was found. */
export function matchExcerpt(text: string, terms: readonly string[], limit: number): string {
  const first = matches(text, terms)[0]?.[0] ?? -1;
  let start = first > limit / 2 ? first - Math.floor(limit / 4) : 0;
  // Begin at a word.
  if (start) start = text.indexOf(" ", start) + 1;
  const cut = Array.from(text.slice(start));
  const end = cut.length > limit;
  return `${start ? "…" : ""}${end ? `${cut.slice(0, limit).join("").trimEnd()}…` : cut.join("")}`;
}
