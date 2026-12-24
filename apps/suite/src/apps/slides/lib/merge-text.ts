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
    merged.push(...old.slice(at, first));
    let end = first;
    const sides = new Set<number>();
    const wrote: [string[], string[]] = [[], []];
    // Everything that overlaps is settled together.
    for (let grew = true; grew; ) {
      grew = false;
      for (const [side, list] of [others, ours].entries())
        while (list[0] && (list[0].start < end || list[0].start === first)) {
          const { end: last, words } = list.shift() as Change;
          const said = wrote[side] as string[];
          if (said.length && words.length) said.push(" ");
          said.push(...words);
          sides.add(side);
          end = Math.max(end, last);
          grew = true;
        }
    }
    if (apart && sides.size === 2) return undefined;
    const [their, my] = wrote.map((words) => words.join("")) as [string, string];
    // One that goes on from the other: the same words, or a later save of the same typing.
    if (my.startsWith(their)) merged.push(my);
    else if (their.startsWith(my)) merged.push(their);
    else merged.push(their, /\s$/.test(their) || /^\s/.test(my) ? "" : " ", my);
    at = end;
  }
  return merged.join("") + old.slice(at).join("");
}
