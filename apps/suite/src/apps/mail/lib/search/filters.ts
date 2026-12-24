// AUTHORED-BY Claude Opus 5.6
/** The parts of a query as typed, with a quoted phrase in one piece. */
const parts = (query: string) =>
  query
    .replace(/(^|\s)(before|after|is|has):\s+/gi, "$1$2:")
    .match(/(?:"(?:\\.|[^"\\])*(?:"|$)|[^\s"])+/g) ?? [];

/** Whether the query has this filter, such as `is:unread`. */
export const hasFilter = (query: string, filter: string): boolean =>
  parts(query).some((part) => part.toLowerCase() === filter);
/** The query with this filter added at its end, or taken out. */
export function withFilter(query: string, filter: string, on: boolean): string {
  const rest = parts(query).filter((part) => part.toLowerCase() !== filter);
  return [...rest, ...(on ? [filter] : [])].join(" ");
}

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
export function withDateRange(query: string, { first, last }: { first?: string; last?: string }) {
  return [
    ...parts(query).filter((part) => !/^(?:before|after):/i.test(part)),
    ...(first ? [`after:${first}`] : []),
    ...(last ? [`before:${shifted(last, 1)}`] : []),
  ].join(" ");
}
