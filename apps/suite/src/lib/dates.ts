// AUTHORED-BY Claude Opus 5.6
/** Calendar days (`yyyy-mm-dd`) in the reader's own date format. A day has no time zone. */
const DAY = { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" } as const;

function civil(day: string): Date | undefined {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Text that isn't a day is shown as it was written. */
export function formatDay(day: string, locale?: string): string {
  const date = civil(day);
  return date ? new Intl.DateTimeFormat(locale, DAY).format(date) : day;
}

/** Shares the parts both days have in common, such as "10–13 Jan 2027". */
export function formatDays(start: string, end: string, locale?: string): string {
  const from = civil(start);
  const to = civil(end);
  if (!from || !to || to < from) return `${formatDay(start, locale)} – ${formatDay(end, locale)}`;
  return new Intl.DateTimeFormat(locale, DAY).formatRange(from, to);
}
