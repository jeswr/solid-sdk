// AUTHORED-BY Claude Opus 5.6
/** Joins what two people wrote in one text, made from the same earlier version of it. */

/** Part of the earlier text, by its first and last word, and what one person put there instead. */
interface Change {
  start: number;
  end: number;
  words: string[];
}
/** More comparisons than this, and the two texts count as rewritten rather than edited. */
const MOST_COMPARISONS = 4_000_000;
const wordsOf = (text: string) => text.match(/\n|[^\S\n]+|\S+/g) ?? [];

function changes(before: string[], after: string[]): Change[] {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const old = before.slice(head, before.length - tail);
  const now = after.slice(head, after.length - tail);
  if (old.length * now.length > MOST_COMPARISONS)
    return [{ start: head, end: head + old.length, words: now }];
  // How many words the rest of both texts have in common, from each pair of places.
  const width = now.length + 1;
  const common = new Uint32Array((old.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] as number;
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      common[i * width + j] =
        old[i] === now[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const found: Change[] = [];
  let open: Change | undefined;
  for (let i = 0, j = 0; i < old.length || j < now.length; ) {
    if (i < old.length && j < now.length && old[i] === now[j]) {
      open = undefined;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { start: head + i, end: head + i, words: [] };
      found.push(open);
    }
    if (j >= now.length || (i < old.length && at(i + 1, j) >= at(i, j + 1))) {
      i++;
      open.end = head + i;
    } else open.words.push(now[j++] as string);
  }
  return found;
}

/** Whether `few` can be made from `many` by leaving words out. */
function within(few: readonly string[], many: readonly string[]) {
  let at = 0;
  for (const word of many) if (word === few[at]) at++;
  return at === few.length;
}
/**
 * What both wrote in one place. The words they share at its start and end are there once, and
 * between those one goes after the other, unless one goes on from the other: the same words with
 * more among them, or a later save of the same typing.
 */
function bothOf(theirs: string[], mine: string[]): string[] {
  let head = 0;
  while (head < theirs.length && head < mine.length && theirs[head] === mine[head]) head++;
  let tail = 0;
  while (
    tail < Math.min(theirs.length, mine.length) - head &&
    theirs.at(-1 - tail) === mine.at(-1 - tail)
  )
    tail++;
  // Lines stay whole, with what marks them as part of a list.
  if (theirs.includes("\n") || mine.includes("\n")) {
    while (head && mine[head - 1] !== "\n") head--;
    while (tail && [theirs, mine].some((words) => (words.at(-1 - tail) ?? "\n") !== "\n")) tail--;
  }
  const [their, my] = [theirs, mine].map((words) => words.slice(head, words.length - tail)) as [
    string[],
    string[],
  ];
  const [said, wrote] = [their.join(""), my.join("")];
  const between =
    within(their, my) || wrote.startsWith(said)
      ? my
      : within(my, their) || said.startsWith(wrote)
        ? their
        : [...their, ...apartFrom(said, wrote), ...my];
  return [...mine.slice(0, head), ...between, ...mine.slice(mine.length - tail)];
}
/** What goes between two people's words: a new line when either wrote several. */
const apartFrom = (first: string, second: string) =>
  /\s$/.test(first) || /^\s/.test(second) ? [] : [/\n/.test(first + second) ? "\n" : " "];
/** Words that a deletion brought together keep a space between them. */
const spaced = (words: readonly string[]) => {
  let text = "";
  let previous = "";
  for (const word of words) {
    if (/\S$/.test(previous) && /^\S/.test(word)) text += " ";
    text += word;
    previous = word;
  }
  return text;
};

/** Where a place in `before` is in `after`: beside the same words, wherever they went. */
export function movedPlace(before: string, after: string, place: number): number {
  const [old, now] = [wordsOf(before), wordsOf(after)];
  const length = (words: readonly string[]) => words.reduce((sum, word) => sum + word.length, 0);
  let moved = place;
  for (const { start, end, words } of changes(old, now)) {
    const from = length(old.slice(0, start));
    const to = from + length(old.slice(start, end));
    if (from > place || (from === place && start === end)) break;
    const wrote = words.join("");
    if (to < place || start === end) moved += wrote.length - (to - from);
    else {
      // In a word that changed: after as much of it as is still the same.
      const was = before.slice(from, place);
      let kept = 0;
      while (kept < was.length && was[kept] === wrote[kept]) kept++;
      moved += (kept === was.length ? kept : Math.min(was.length, wrote.length)) - was.length;
      break;
    }
  }
  return moved;
}

/**
 * Both people's changes to a text. Words either of them took out go, and words either of them
 * wrote stay: where both wrote in the same place, one after the other. With `apart`, that is
 * undefined instead.
 */
export function mergeText(before: string, mine: string, theirs: string): string;
export function mergeText(
  before: string,
  mine: string,
  theirs: string,
  apart: boolean,
): string | undefined;
export function mergeText(before: string, mine: string, theirs: string, apart = false) {
  if (mine === theirs || theirs === before) return mine;
  if (mine === before) return theirs;
  const old = wordsOf(before);
  const ours = changes(old, wordsOf(mine));
  const others = changes(old, wordsOf(theirs));
  const merged: string[] = [];
  let at = 0;
  while (ours.length || others.length) {
    const first = Math.min(ours[0]?.start ?? old.length, others[0]?.start ?? old.length);
    // A long note can have more words than the engine allows arguments in a function call.
    for (let i = at; i < first; i++) merged.push(old[i] as string);
    // An insertion at the leading edge precedes the word, even when that word is
    // corrected or deleted by the other writer. Settle the word on the next pass.
    const inserting = ours[0]?.end === first || others[0]?.end === first;
    let end = first;
    const sides = new Set<number>();
    const wrote: [string[], string[]] = [[], []];
    // Everything that overlaps is settled together.
    for (let grew = true; grew; ) {
      grew = false;
      for (const [side, list] of [others, ours].entries())
        while (
          list[0] &&
          (inserting ? list[0].end === first : list[0].start < end || list[0].start === first)
        ) {
          const { end: last, words } = list.shift() as Change;
          const said = wrote[side] as string[];
          if (said.length && words.length) said.push(" ");
          for (const word of words) said.push(word);
          sides.add(side);
          end = Math.max(end, last);
          grew = true;
        }
    }
    if (apart && sides.size === 2) return undefined;
    for (const word of bothOf(...wrote)) merged.push(word);
    at = end;
  }
  return spaced([...merged, ...old.slice(at)]);
}
