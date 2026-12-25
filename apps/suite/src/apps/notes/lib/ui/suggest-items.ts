// AUTHORED-BY Claude Opus 5.6
/** Items the person has put on lists before, offered again while they type a new one. */
import type { StoredNote } from "../model/store";
import { checklistItems } from "./checklist";

/** An item and how many times it was listed. */
export type PastItems = ReadonlyMap<string, { readonly text: string; readonly count: number }>;

/** Longer items are sentences: nobody lists the same one again. */
const LONGEST = 60;
const SHORTEST = 2;
const SHOWN = 3;
const same = (text: string) => text.trim().toLocaleLowerCase();

/** The items of these notes, read on this device from what is already open here. */
export function pastItems(notes: readonly Pick<StoredNote, "body" | "location">[]): PastItems {
  const found = new Map<string, { text: string; count: number }>();
  for (const { body, location } of notes) {
    if (location === "trashed" || !body.includes("taskItem")) continue;
    for (const { text } of checklistItems(body)) {
      const item = text.trim();
      if (item.length < SHORTEST || item.length > LONGEST || item.includes("\n")) continue;
      const known = found.get(same(item));
      if (known) known.count++;
      else found.set(same(item), { text: item, count: 1 });
    }
  }
  return found;
}

/**
 * The few most listed items that `typed` begins, or begins a word of, without those `taken` by
 * this list already.
 */
export function suggestItems(past: PastItems, typed: string, taken: readonly string[]): string[] {
  const start = same(typed);
  if (start.length < SHORTEST) return [];
  const listed = new Set(taken.map(same));
  return [...past]
    .flatMap(([key, { text, count }]) => {
      if (key === start || listed.has(key)) return [];
      const rank = key.startsWith(start) ? 0 : key.includes(` ${start}`) ? 1 : undefined;
      return rank === undefined ? [] : [{ text, count, rank }];
    })
    .sort((a, b) => a.rank - b.rank || b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, SHOWN)
    .map(({ text }) => text);
}
