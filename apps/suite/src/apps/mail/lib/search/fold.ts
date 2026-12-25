// AUTHORED-BY Claude Opus 5.6
/** Letters that Unicode doesn't take apart into a plain letter and a mark. */
const PLAIN = new Map([
  ["ß", "ss"],
  ["æ", "ae"],
  ["œ", "oe"],
  ["ø", "o"],
  ["ł", "l"],
  ["đ", "d"],
  ["ð", "d"],
  ["þ", "th"],
  ["ı", "i"],
  ["ς", "σ"],
]);
/** Text without accents or capitals, so "munoz" finds "Muñoz". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[ßæœøłđðþıς]/g, (letter) => PLAIN.get(letter) as string);
}

const BEFORE = 12;
const LENGTH = 140;
/**
 * The part of a text around the first place where one of these words stands, on one line, or
 * undefined when it has none of them.
 */
export function excerpt(text: string, words: readonly string[]): string | undefined {
  const line = text.replace(/\s+/g, " ").trim();
  const folded = fold(line);
  const places = words
    .map((word) => folded.indexOf(fold(word.replace(/\s+/g, " "))))
    .filter((place) => place >= 0);
  if (!places.length) return undefined;
  const found = Math.min(...places);
  // Folding can change the length, so walk to the same place in the text itself.
  let at = 0;
  let passed = 0;
  for (const letter of line) {
    if (passed >= found) break;
    passed += fold(letter).length;
    at += letter.length;
  }
  if (at <= BEFORE) return line.slice(0, LENGTH);
  const start = line.lastIndexOf(" ", at - BEFORE) + 1 || at - BEFORE;
  return `…${line.slice(start, start + LENGTH)}`.toWellFormed();
}
