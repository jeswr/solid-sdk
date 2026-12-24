// AUTHORED-BY Claude Opus 5.6
/**
 * A packing list is kept in the trip's notes, as the lines "- [ ] Passport" and "- [x] Charger"
 * that other apps for plain text read as a checklist too.
 */
export interface PackingItem {
  text: string;
  done: boolean;
}
const LINE = /^\s*[-*] \[([ xX])\][ \t]+(\S.*)$/;
export const MAX_ITEM = 200;

const linesOf = (notes: string | undefined) => (notes ?? "").split(/\r?\n/);
const lineOf = ({ text, done }: PackingItem) => `- [${done ? "x" : " "}] ${text}`;

export function readNotes(notes: string | undefined): { text: string; packing: PackingItem[] } {
  const packing: PackingItem[] = [];
  const rest: string[] = [];
  for (const line of linesOf(notes)) {
    const item = LINE.exec(line);
    if (item) packing.push({ done: item[1] !== " ", text: (item[2] as string).trim() });
    else rest.push(line);
  }
  // Without a list the notes are left exactly as they are.
  return { packing, text: packing.length ? rest.join("\n").trim() : (notes ?? "") };
}

// Each change below is made to one line, and every other line stays where it is. The notes can
// have changed since the person saw them, so a line is looked for by its words, not its number.
/** An item as the person saw it: its words, and how many of the same words stand before it. */
export interface PackingRef {
  text: string;
  nth: number;
}
/** What stays the same about a line when it is ticked. */
const wordsOf = (line: string) => {
  const text = LINE.exec(line)?.[2];
  return text === undefined ? line.trim() : `- [] ${text.trim()}`;
};
/** The line with these words that has `nth` like it before it. */
function find(lines: readonly string[], words: string, nth: number): number {
  let left = nth;
  return lines.findIndex((line) => wordsOf(line) === words && left-- === 0);
}
const indexOf = (lines: readonly string[], { text, nth }: PackingRef) =>
  find(lines, `- [] ${text}`, nth);
/** Where `lines[at]` is now, by its words and how many like it stand before it. */
function sameLine(lines: readonly string[], at: number, now: readonly string[]): number {
  const words = wordsOf(lines[at] as string);
  return find(now, words, lines.slice(0, at).filter((line) => wordsOf(line) === words).length);
}
const joined = (lines: readonly string[]) =>
  lines
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd() || undefined;

/** Ticks an item, or takes the tick off. One that has gone stays gone. */
export function tickItem(notes: string | undefined, item: PackingRef, done: boolean) {
  const lines = linesOf(notes);
  const at = indexOf(lines, item);
  if (at < 0) return notes;
  lines[at] = (lines[at] as string).replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}
/** Adds items below the last one, or a list below notes that have none. */
export function addItems(notes: string | undefined, items: readonly PackingItem[]) {
  const lines = linesOf(notes);
  const last = lines.findLastIndex((line) => LINE.test(line));
  const added = items.map(lineOf);
  if (last < 0) return [notes?.trimEnd(), added.join("\n")].filter(Boolean).join("\n\n");
  return lines.toSpliced(last + 1, 0, ...added).join("\n");
}
export function removeItem(notes: string | undefined, item: PackingRef) {
  const lines = linesOf(notes);
  const at = indexOf(lines, item);
  return at < 0 ? notes : joined(lines.toSpliced(at, 1));
}
/** Puts back an item that was removed from `before`, below the line it stood below there. */
export function putItemBack(
  notes: string | undefined,
  before: string | undefined,
  item: PackingRef,
) {
  const lines = linesOf(notes);
  const old = linesOf(before);
  const from = indexOf(old, item);
  // It was never removed, or is there again.
  if (from < 0 || sameLine(old, from, lines) >= 0) return notes;
  let at = 0;
  let above = from - 1;
  let gap = 0;
  while (old[above]?.trim() === "") {
    above--;
    gap++;
  }
  for (; above >= 0; above--) {
    const found = old[above]?.trim() ? sameLine(old, above, lines) : -1;
    if (found < 0) continue;
    at = found + 1;
    // Below the empty lines that stood right above it too.
    for (; gap && lines[at]?.trim() === ""; gap--) at++;
    break;
  }
  return joined(lines.toSpliced(at, 0, old[from] as string));
}
/** Changes the words around the list, as `readNotes` hands them over. The items stay in place. */
export function writeText(notes: string | undefined, text: string): string | undefined {
  const { text: before, packing } = readNotes(notes);
  if (!packing.length) return text.trim() || undefined;
  if (text.trim() === before) return notes;
  const lines = linesOf(notes);
  const isItem = (at: number) => LINE.test(lines[at] ?? "");
  const own = [...lines.keys()].filter((at) => !isItem(at));
  while (own.length && !lines[own[0] as number]?.trim()) own.shift();
  while (own.length && !lines[own.at(-1) as number]?.trim()) own.pop();
  const wanted = text.trim() ? linesOf(text.trim()) : [];
  if (!own.length) return [...wanted, "", ...lines].join("\n").trimEnd();
  // Only the lines between the first and the last that differ are changed.
  const most = Math.min(own.length, wanted.length);
  let head = 0;
  while (head < most && lines[own[head] as number] === wanted[head]) head++;
  let tail = 0;
  while (tail < most - head && lines[own.at(-1 - tail) as number] === wanted.at(-1 - tail)) tail++;
  const changed = own.slice(head, own.length - tail);
  const next = wanted.slice(head, wanted.length - tail);
  const result = lines.map((line) => [line]);
  for (const [index, at] of changed.entries()) result[at] = next.slice(index, index + 1);
  const more = next.slice(changed.length);
  if (more.length) {
    let above = own[head + changed.length - 1];
    if (above === undefined) result[own[0] as number]?.unshift(...more);
    else {
      // Items below a line belong to it, so what follows it goes below them.
      while (isItem(above + 1)) above++;
      result[above]?.push(...more);
    }
  }
  return joined(result.flat());
}
/** The items someone typed or pasted: one a line, whatever marks the lines began with. */
export function packingFrom(typed: string): PackingItem[] {
  return typed.split(/\r?\n/).flatMap((line) => {
    const known = LINE.exec(line);
    const text = (known ? (known[2] as string) : line.replace(/^\s*(?:[-*•◦]|\d+[.)])\s+/, ""))
      .trim()
      .slice(0, MAX_ITEM);
    return text ? [{ text, done: !!known && known[1] !== " " }] : [];
  });
}
