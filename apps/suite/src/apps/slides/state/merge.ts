// AUTHORED-BY Claude Opus 5.6
/** Joins two people's changes to one presentation, made from the same earlier version of it. */
import { type Deck, renumber, type Slide } from "@jeswr/solid-slides";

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
 * wrote stay: where both wrote in the same place, one after the other.
 */
export function mergeText(before: string, mine: string, theirs: string): string {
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
          end = Math.max(end, last);
          grew = true;
        }
    }
    const [their, my] = wrote.map((words) => words.join("")) as [string, string];
    // One that goes on from the other: the same words, or a later save of the same typing.
    if (my.startsWith(their)) merged.push(my);
    else if (their.startsWith(my)) merged.push(their);
    else merged.push(their, /\s$/.test(their) || /^\s/.test(my) ? "" : " ", my);
    at = end;
  }
  return merged.join("") + old.slice(at).join("");
}

type Item = Record<string, unknown>;
interface Listed {
  id: string;
}
const TEXTS = new Set(["title", "body", "secondBody", "notes", "imageAlt", "text", "alt"]);
/** What something holds, however it was read: a pod leaves out what is empty. */
const content = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(content)}]`
    : value instanceof Date || typeof value !== "object" || value === null
      ? String(JSON.stringify(value))
      : `{${Object.entries(value)
          .filter(([key, held]) => key !== "position" && !empty(held))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, held]) => `${key}:${content(held)}`)}}`;
const empty = (value: unknown) =>
  value === undefined || value === "" || value === false || content(value) === "[]";
const changed = (from: unknown, to: unknown) =>
  !(empty(from) && empty(to)) && content(from) !== content(to);

/** One thing with both people's changes. Where they chose differently, `mine` stays. */
function mergeItem<T extends object>(before: T, mine: T, theirs: T): T {
  const [was, my, merged] = [before as Item, mine as Item, { ...theirs } as Item];
  for (const key of new Set([...Object.keys(was), ...Object.keys(my)])) {
    if (key === "position" || !changed(was[key], my[key])) continue;
    const [old, ours, others] = [was[key], my[key], merged[key]];
    if (TEXTS.has(key))
      merged[key] = mergeText(String(old ?? ""), String(ours ?? ""), String(others ?? ""));
    else if ([old, ours, others].some(Array.isArray))
      merged[key] = mergeList(
        (old ?? []) as Listed[],
        (ours ?? []) as Listed[],
        (others ?? []) as Listed[],
      );
    else if (ours === undefined) delete merged[key];
    else merged[key] = ours;
  }
  return merged as T;
}

const idsOf = (list: readonly Listed[]) => list.map(({ id }) => id);
/**
 * Everything in both lists, less what either person took out and the other left as it was. The
 * order is that of whoever moved something; what the other added goes after what it followed.
 */
function mergeList<T extends Listed>(
  before: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
) {
  const [old, ours, others] = [before, mine, theirs].map(
    (list) => new Map(list.map((item) => [item.id, item])),
  ) as [Map<string, T>, Map<string, T>, Map<string, T>];
  const keep = new Map<string, T>();
  for (const id of new Set([...others.keys(), ...ours.keys()])) {
    const [was, my, their] = [old.get(id), ours.get(id), others.get(id)];
    if (my && their) keep.set(id, was ? mergeItem(was, my, their) : my);
    else if (!was || changed(was, my ?? their)) keep.set(id, (my ?? their) as T);
  }
  const moved =
    idsOf(mine)
      .filter((id) => old.has(id))
      .join() !==
    idsOf(before)
      .filter((id) => ours.has(id))
      .join();
  const [lead, other] = moved ? [mine, theirs] : [theirs, mine];
  const order = idsOf(lead).filter((id) => keep.has(id));
  let after = -1;
  for (const id of idsOf(other)) {
    if (!keep.has(id)) continue;
    const at = order.indexOf(id);
    if (at < 0) order.splice(++after, 0, id);
    else after = at;
  }
  return order.map((id) => keep.get(id) as T);
}

/**
 * One presentation with both people's changes to `before`. Undefined when both gave it a different
 * name, which only they can settle. Where both chose something else for the same slide, such as its
 * layout, `mine` stays, as if it had been chosen last. A slide that one person deleted while the
 * other changed it stays too.
 */
export function mergeDecks(before: Deck, mine: Deck, theirs: Deck): Deck | undefined {
  if (mine.name !== before.name && theirs.name !== before.name && mine.name !== theirs.name)
    return undefined;
  return {
    ...mergeItem(
      { ...before, slides: undefined },
      { ...mine, slides: undefined },
      { ...theirs, slides: undefined },
    ),
    modified: new Date(Math.max(mine.modified.getTime(), theirs.modified.getTime())),
    slides: renumber(mergeList<Slide>(before.slides, mine.slides, theirs.slides)),
  };
}
