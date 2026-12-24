// AUTHORED-BY Claude Opus 5.6
/**
 * Dates and times as text, in the language and 12 or 24-hour clock chosen in Settings.
 * In a component use `useDateFormat()` (`@/lib/use-date-format`), which also renders again when
 * those settings change. The optional `locale` arguments are for tests and unusual cases.
 */
const DAY = { dateStyle: "medium" } as const;
const TIME = { timeStyle: "short" } as const;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const HOURS_24 = 24 * HOUR;

/** Unset until the shell has read the settings; `Intl` then uses the browser's own locale. */
let current: string | undefined;
const listeners = new Set<() => void>();

/** The shell's settings call this; apps never need to. */
export function setDateLocale(locale: string | undefined): void {
  if (locale === current) return;
  current = locale;
  for (const listener of listeners) listener();
}

/** The locale to pass to `Intl.DateTimeFormat` for a shape this file doesn't offer. */
export function dateLocale(): string | undefined {
  return current;
}

export function subscribeDateLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A moment: a `Date`, milliseconds, or an ISO date-time string. */
export type Moment = Date | number | string;
export interface MomentOptions {
  /** An IANA time zone, for a time that belongs to a place. The reader's own by default. */
  timeZone?: string | undefined;
  locale?: string | undefined;
}

function show(value: Moment, parts: Intl.DateTimeFormatOptions, options: MomentOptions): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(options.locale ?? current, {
    ...parts,
    timeZone: options.timeZone,
  }).format(date);
}

function civil(day: string): Date | undefined {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** "24 Dec 2026", from a calendar day (`yyyy-mm-dd`, no time zone) or a `Date`'s local day. */
export function formatDay(day: string | Date, locale?: string): string {
  if (day instanceof Date) return show(day, DAY, { locale });
  const date = civil(day);
  // Text that isn't a day is shown as it was written.
  return date ? show(date, DAY, { locale, timeZone: "UTC" }) : day;
}

/** "10–13 Jan 2027", from two calendar days: the parts they share are written once. */
export function formatDays(start: string, end: string, locale?: string): string {
  const from = civil(start);
  const to = civil(end);
  if (!from || !to || to < from) return `${formatDay(start, locale)} – ${formatDay(end, locale)}`;
  return new Intl.DateTimeFormat(locale ?? current, { ...DAY, timeZone: "UTC" }).formatRange(
    from,
    to,
  );
}

/** "14:05" or "2:05 pm", the time of day of a moment. */
export function formatTime(at: Moment, options: MomentOptions = {}): string {
  return show(at, TIME, options);
}

/** "24 Dec 2026, 14:05", the day and time of a moment. */
export function formatDateTime(at: Moment, options: MomentOptions = {}): string {
  return show(at, { ...DAY, ...TIME }, options);
}

/** "5 minutes ago", "yesterday" or "3 days ago" up to 7 days away, then the day. */
export function formatAge(at: Moment, now: Moment = Date.now(), locale?: string): string {
  const date = new Date(at);
  const today = new Date(now);
  const passed = date.getTime() - today.getTime();
  if (Number.isNaN(passed)) return show(at, DAY, { locale });
  const say = (amount: number, unit: Intl.RelativeTimeFormatUnit) =>
    new Intl.RelativeTimeFormat(locale ?? current, { numeric: "auto" }).format(amount, unit);
  const size = Math.abs(passed);
  // Also covers a storage clock that runs slightly ahead.
  if (size < MINUTE) return say(0, "second");
  if (size < HOUR) return say(Math.trunc(passed / MINUTE), "minute");
  if (size < HOURS_24) return say(Math.trunc(passed / HOUR), "hour");
  const midnight = (value: Date) =>
    Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const days = (midnight(date) - midnight(today)) / HOURS_24;
  return Math.abs(days) <= 7 ? say(days, "day") : show(date, DAY, { locale });
}
