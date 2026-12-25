// AUTHORED-BY Claude Opus 5.6
/** How Drive decides that a name or a text matches what someone typed. */

/** Case and accents don't count: "resume" finds "Résumé". Nor does the Greek s that ends a word. */
export const fold = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ς", "σ");

/** The words of a search, each to be found somewhere. Quotation marks keep words together. */
export function queryWords(query: string): string[] {
  const words = [...query.matchAll(/["“”]([^"“”]+)["“”]|([^\s"“”]+)/gu)].map((match) =>
    fold((match[1] ?? match[2]) as string)
      .replace(/\s+/gu, " ")
      .trim(),
  );
  return [...new Set(words)].filter(Boolean);
}

/** As `matchesWords`, for a text that `fold` has already been through. */
export const foldedHasWords = (folded: string, words: readonly string[]): boolean =>
  words.length > 0 && words.every((word) => folded.includes(word));

/** Every word is there, in any order. No words match nothing. */
export const matchesWords = (text: string, words: readonly string[]): boolean =>
  foldedHasWords(fold(text), words);

export interface Excerpt {
  readonly text: string;
  /** The parts of `text` that matched, in order and apart from each other. */
  readonly marks: readonly (readonly [start: number, end: number])[];
}

/** `text` folded, with the place in `text` that each folded character came from. */
function foldWithPlaces(text: string): { folded: string; places: number[] } {
  let folded = "";
  const places: number[] = [];
  let at = 0;
  for (const character of text) {
    const piece = fold(character);
    folded += piece;
    for (let n = 0; n < piece.length; n += 1) places.push(at);
    at += character.length;
  }
  places.push(at);
  return { folded, places };
}

/** The words of `text` that matched, for showing them apart. */
export function marksIn(text: string, words: readonly string[]): Excerpt["marks"] {
  const { folded, places } = foldWithPlaces(text);
  const found: [number, number][] = [];
  for (const word of words)
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) {
      const start = places[at] as number;
      // The end of the last character that matched, with any marks that belong to it.
      let end = at + word.length;
      while (end < folded.length && places[end] === places[end - 1]) end += 1;
      found.push([start, places[end] as number]);
    }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const marks: [number, number][] = [];
  for (const [start, end] of found) {
    const last = marks.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else marks.push([start, end]);
  }
  return marks;
}

/** Where the first match starts; 0 without one. */
function firstMatch(text: string, words: readonly string[]): number {
  const folded = fold(text);
  let first: { at: number; word: string } | undefined;
  for (const word of words) {
    const at = folded.indexOf(word);
    if (at >= 0 && (!first || at < first.at)) first = { at, word };
  }
  if (!first) return 0;
  // Folding seldom changes a length, and following every character of a long text is slow.
  if (fold(text.slice(first.at, first.at + first.word.length)) === first.word) return first.at;
  return (marksIn(text, words)[0] as readonly [number, number])[0];
}

const BEFORE = 40;

/** A line of `text` around the first place that has one of the words. */
export function excerptOf(text: string, words: readonly string[], length = 160): Excerpt {
  const line = text.replace(/\s+/gu, " ").trim();
  const first = firstMatch(line, words);
  let start = 0;
  if (first > BEFORE) {
    // Begins with a whole word, unless that word is very long.
    const space = line.indexOf(" ", first - BEFORE);
    start = space >= 0 && space < first ? space + 1 : first;
  }
  let end = Math.min(line.length, start + length);
  if (end < line.length) {
    const space = line.lastIndexOf(" ", end);
    if (space > first) end = space;
  }
  const shown = `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`
    // A cut can fall inside a pair that stands for one character.
    .toWellFormed();
  return { text: shown, marks: marksIn(shown, words) };
}
