// AUTHORED-BY Claude Opus 5.6
import type { Context } from "./model.ts";
import { SPECS } from "./names.ts";

/** The identifiers of the numbered clauses that the documents print. */
export function printedClauses(context: Context): Set<string> {
  const ids = new Set<string>();
  for (const file of context.list(`${SPECS}/*.md`))
    for (const match of context.read(file).matchAll(/^- \*\*([A-Z][\w-]*-\d+[a-z]?)\./gm))
      ids.add(match[1] as string);
  return ids;
}

const parts = (id: string) => {
  const [, family = id, number = "0", letter = ""] = /^(.*)-(\d+)([a-z]?)$/.exec(id) ?? [];
  return { family, number: Number(number), letter };
};

/** In the order of their numbers, with a suffix after the number it belongs to. */
export function byNumber(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  return x.number - y.number || (x.letter < y.letter ? -1 : x.letter > y.letter ? 1 : 0);
}

/**
 * Identifiers as the tables print them: one family after another, separated by semicolons, and
 * three or more neighbours as a range. `families` gives the order of the families. With `known`,
 * every identifier that exists, the neighbour of UNS-8 is UNS-8a, and without it UNS-9.
 */
export function printIds(
  ids: Iterable<string>,
  families: readonly string[],
  known?: Iterable<string>,
): string {
  const groups = Map.groupBy(ids, (id) => parts(id).family);
  const unknown = [...groups.keys()].filter((family) => !families.includes(family));
  if (unknown.length) throw new Error(`No order for ${unknown.join(", ")}`);
  const follows = neighbours(known);
  return families
    .flatMap((family) => {
      const sorted = [...(groups.get(family) ?? [])].sort(byNumber);
      return sorted.length ? [ranges(sorted, follows).join(", ")] : [];
    })
    .join("; ");
}

type Follows = (a: string, b: string) => boolean;

/** Whether one identifier comes straight after another. */
export function neighbours(known?: Iterable<string>): Follows {
  if (!known)
    return (a, b) => {
      const [x, y] = [parts(a), parts(b)];
      return x.family === y.family && !x.letter && !y.letter && y.number === x.number + 1;
    };
  const next = new Map<string, string>();
  for (const ids of Map.groupBy(known, (id) => parts(id).family).values())
    ids.sort(byNumber).forEach((id, i) => {
      next.set(ids[i - 1] ?? "", id);
    });
  return (a, b) => next.get(a) === b;
}

/** Write three or more neighbours as "first to last", in the order given. */
export function ranges(ids: readonly string[], follows: Follows): string[] {
  const printed: string[] = [];
  for (let start = 0; start < ids.length; ) {
    let end = start;
    while (end + 1 < ids.length && follows(ids[end] as string, ids[end + 1] as string)) end++;
    if (end - start >= 2) printed.push(`${ids[start]} to ${ids[end]}`);
    else printed.push(...ids.slice(start, end + 1));
    start = end + 1;
  }
  return printed;
}
