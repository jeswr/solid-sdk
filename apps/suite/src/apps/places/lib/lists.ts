// AUTHORED-BY Claude Opus 5.6
import { MAX_LISTS_EACH, type PlaceData } from "@jeswr/solid-places";

/**
 * A person's own lists. A list is the name that its places hold, so it is there for as long as a
 * place is in it. The star is kept apart, as "Saved".
 */
export interface PlaceList {
  name: string;
  count: number;
}
/** Always offered, so that the most common list takes one press. */
export const WANT_TO_GO = "Want to go";
export const MAX_NAME = 60;
/** How many lists one place can be in, and how many a person can make. */
export const MAX_EACH = MAX_LISTS_EACH;
export const MAX_LISTS = 100;

const key = (name: string) => name.toLowerCase();
export const sameList = (a: string, b: string) => key(a) === key(b);
/** One line without stray spaces, short enough for a menu. */
export function cleanName(name: string): string {
  const line = name
    .normalize()
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  // By character, so that an emoji is never cut in half.
  return [...line].slice(0, MAX_NAME).join("").trim();
}
/** The lists of a place, as they are shown: another app may have written them otherwise. */
export function listNames({ lists }: Pick<PlaceData, "lists">): string[] {
  const names = new Map<string, string>();
  for (const item of [...(lists ?? [])].sort()) {
    const name = cleanName(item);
    if (name && !names.has(key(name))) names.set(key(name), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}
export const inList = (data: Pick<PlaceData, "lists">, name: string) =>
  !!data.lists?.some((item) => sameList(cleanName(item), name));

/** Every list with how many places are in it, by name. */
export function allLists(places: readonly { data: PlaceData }[]): PlaceList[] {
  const lists = new Map<string, PlaceList>();
  for (const { data } of places)
    for (const name of listNames(data)) {
      const list = lists.get(key(name)) ?? { name, count: 0 };
      list.count++;
      lists.set(key(name), list);
    }
  return [...lists.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export interface ListChange {
  add?: string | undefined;
  remove?: string | undefined;
}
/** What a place's lists become, or undefined when the change leaves them as they are. */
export function changedLists(
  data: Pick<PlaceData, "lists">,
  { add, remove }: ListChange,
): string[] | undefined {
  const before = data.lists ?? [];
  const after = before.filter((name) => !remove || !sameList(cleanName(name), remove));
  if (add && !inList({ lists: after }, add)) after.push(add);
  return after.length === before.length && after.every((name) => before.includes(name))
    ? undefined
    : after;
}
/** Why a list can't have this name, for the person to read. `renaming` is its name until now. */
export function nameProblem(
  typed: string,
  lists: readonly PlaceList[],
  renaming?: string,
): string | undefined {
  const name = cleanName(typed);
  if (!name) return "Type a name for the list.";
  if (sameList(name, "Saved")) return "“Saved” is what the star does. Choose another name.";
  const known = lists.find((list) => sameList(list.name, name));
  if (renaming === undefined)
    return !known && lists.length >= MAX_LISTS
      ? `You have ${MAX_LISTS} lists, which is as many as Places keeps. Delete one first.`
      : undefined;
  return known && !sameList(name, renaming)
    ? `You already have a list called “${known.name}”.`
    : undefined;
}
