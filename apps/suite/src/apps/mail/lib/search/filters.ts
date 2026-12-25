// AUTHORED-BY Claude Opus 5.6
/** The parts of a query as typed, with a quoted phrase in one piece. */
const parts = (query: string) =>
  query
    .replace(/(^|\s)(before|after|is|has):\s+/gi, "$1$2:")
    .match(/(?:"(?:\\.|[^"\\])*(?:"|$)|[^\s"])+/g) ?? [];

/** What `keep` leaves of each side of every OR, with `added` to all of them. */
function edited(query: string, keep: (part: string) => boolean, added: readonly string[]): string {
  const sides: string[][] = [[]];
  for (const part of parts(query))
    if (part === "OR") sides.push([]);
    else if (keep(part)) sides.at(-1)?.push(part);
  // A side that asked for nothing else would now find everything the filters let through.
  const asked = sides.filter((side) => side.length);
  return (asked.length ? asked : [[]]).map((side) => [...side, ...added].join(" ")).join(" OR ");
}
/** Whether the query has this filter, such as `is:unread`. */
export const hasFilter = (query: string, filter: string): boolean =>
  parts(query).some((part) => part.toLowerCase() === filter);
/** The query with this filter added, or taken out. */
export const withFilter = (query: string, filter: string, on: boolean): string =>
  edited(query, (part) => part.toLowerCase() !== filter, on ? [filter] : []);

const DAY_MS = 86_400_000;
const shifted = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const dateOf = (query: string, name: "before" | "after") => {
  const value = parts(query)
    .findLast((part) => part.toLowerCase().startsWith(`${name}:`))
    ?.slice(name.length + 1);
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
};
/** The first and last day the query asks for; `before:` names the day after the last one. */
export function dateRange(query: string): { first?: string; last?: string } {
  const first = dateOf(query, "after");
  const before = dateOf(query, "before");
  return { ...(first ? { first } : {}), ...(before ? { last: shifted(before, -1) } : {}) };
}
export const withDateRange = (
  query: string,
  { first, last }: { first?: string | undefined; last?: string | undefined },
): string =>
  edited(query, (part) => !/^(?:before|after):/i.test(part), [
    ...(first ? [`after:${first}`] : []),
    ...(last ? [`before:${shifted(last, 1)}`] : []),
  ]);
