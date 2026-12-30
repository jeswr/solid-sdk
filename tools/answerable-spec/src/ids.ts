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
 * three or more consecutive numbers as a range. `families` gives the order of the families.
 */
export function printIds(ids: Iterable<string>, families: readonly string[]): string {
  const groups = Map.groupBy(ids, (id) => parts(id).family);
  const unknown = [...groups.keys()].filter((family) => !families.includes(family));
  if (unknown.length) throw new Error(`No order for ${unknown.join(", ")}`);
  return families
    .flatMap((family) => {
      const sorted = [...(groups.get(family) ?? [])].sort(byNumber);
      return sorted.length ? [ranges(sorted).join(", ")] : [];
    })
    .join("; ");
}

function ranges(sorted: string[]): string[] {
  const printed: string[] = [];
  for (let start = 0; start < sorted.length; ) {
    let end = start;
    while (end + 1 < sorted.length && follows(sorted[end] as string, sorted[end + 1] as string))
      end++;
    if (end - start >= 2) printed.push(`${sorted[start]} to ${sorted[end]}`);
    else printed.push(...sorted.slice(start, end + 1));
    start = end + 1;
  }
  return printed;
}

function follows(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  return !x.letter && !y.letter && y.number === x.number + 1;
}
