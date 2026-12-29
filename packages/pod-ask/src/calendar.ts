// AUTHORED-BY Claude Opus 5.6
/** Calendar days as ISO strings, read in one time zone, and the British way of writing them. */

const DAY_MS = 86_400_000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/u;

export interface Moment {
  /** ISO calendar day in the reader's zone. */
  day: string;
  /** Local "HH:MM", or undefined for a whole day. */
  time?: string;
  /** The clock where it was written down says another time, as for a flight from another country. */
  elsewhere?: boolean;
  /** Milliseconds since the epoch; a whole day counts from its local noon, for ordering only. */
  at: number;
}

export class Calendar {
  readonly #parts: Intl.DateTimeFormat;
  readonly now: Moment;
  readonly today: string;

  readonly zone: string;
  constructor(now: Date, timeZone?: string) {
    this.zone = timeZone ?? "";
    const options: Intl.DateTimeFormatOptions = {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    };
    let parts: Intl.DateTimeFormat;
    try {
      parts = new Intl.DateTimeFormat("en-GB", { ...options, ...(timeZone ? { timeZone } : {}) });
    } catch {
      // An unknown zone name must not stop an answer.
      parts = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
    }
    this.#parts = parts;
    const safe = Number.isNaN(now.getTime()) ? new Date(0) : now;
    this.now = this.#instant(safe.getTime());
    this.today = this.now.day;
  }

  #instant(at: number): Moment {
    const read: Record<string, string> = {};
    for (const { type, value } of this.#parts.formatToParts(at)) read[type] = value;
    return {
      day: `${(read.year ?? "").padStart(4, "0")}-${read.month}-${read.day}`,
      time: `${read.hour}:${read.minute}`,
      at,
    };
  }

  /** An ISO day stays that day everywhere; an instant is placed in the reader's zone. */
  read(value: string | undefined): Moment | undefined {
    if (!value) return undefined;
    // Some stores write a day as an XML date with a zone: "2027-01-08Z".
    if (/^\d{4}-\d{2}-\d{2}(?:Z|[+-]\d{2}:\d{2})?$/u.test(value)) {
      const day = value.slice(0, 10);
      if (!isDay(day)) return undefined;
      return { day, at: Date.parse(`${day}T12:00:00Z`) };
    }
    const at = Date.parse(value);
    if (Number.isNaN(at)) return undefined;
    const moment = this.#instant(at);
    return value.startsWith(`${moment.day}T${moment.time}`)
      ? moment
      : { ...moment, elsewhere: true };
  }
}

export function isDay(day: string): boolean {
  const at = Date.parse(`${day}T12:00:00Z`);
  return ISO_DAY.test(day) && !Number.isNaN(at) && new Date(at).toISOString().startsWith(day);
}
export function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
}
/** The same day of another month, or the last day of a month that has no such day. */
export function addMonths(day: string, count: number): string {
  const first = startOfMonth(day, count);
  const last = endOfMonth(first);
  const same = `${first.slice(0, 8)}${day.slice(8, 10)}`;
  return same < last ? same : last;
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);
}
/** 0 is Monday, 6 is Sunday. */
export function weekday(day: string): number {
  return (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
}
export function startOfWeek(day: string): string {
  return addDays(day, -weekday(day));
}
export function startOfMonth(day: string, offset = 0): string {
  const date = new Date(`${day.slice(0, 7)}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}
export function endOfMonth(day: string): string {
  return addDays(startOfMonth(day, 1), -1);
}

export const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;
export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export const monthName = (day: string): string =>
  upper(MONTHS[Number(day.slice(5, 7)) - 1] as string);
export const weekdayName = (day: string): string => upper(WEEKDAYS[weekday(day)] as string);

/** How days and times are written: the British way unless the caller says otherwise. */
interface Style {
  readonly monthFirst: boolean;
  readonly clock: Intl.DateTimeFormat;
}
const styles = new Map<string, Style>();
function styleOf(locale: string): Style {
  const known = styles.get(locale);
  if (known) return known;
  let style: Style;
  try {
    const order = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" })
      .formatToParts(0)
      .map(({ type }) => type);
    style = {
      monthFirst: order.indexOf("month") < order.indexOf("day"),
      clock: new Intl.DateTimeFormat(locale, {
        timeStyle: "short",
        timeZone: "UTC",
        numberingSystem: "latn",
      }),
    };
  } catch {
    // An unknown language tag must not stop an answer.
    return styleOf("en-GB");
  }
  styles.set(locale, style);
  return style;
}
/**
 * The locale to write dates in beside English words: this one when it is English, and otherwise
 * an English one with the same 12 or 24-hour clock.
 */
export function wordsLocale(locale: string | undefined): string {
  if (!locale) return "en-GB";
  if (/^en\b/iu.test(locale)) return locale;
  try {
    const { hour12 } = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).resolvedOptions();
    return hour12 ? "en-AU" : "en-GB";
  } catch {
    return "en-GB";
  }
}
let current = styleOf("en-GB");
/** Everything that `work` writes has its dates in this locale. Answers are made in one go. */
export function writingIn<T>(locale: string | undefined, work: () => T): T {
  const before = current;
  current = styleOf(wordsLocale(locale));
  try {
    return work();
  } finally {
    current = before;
  }
}
/** "09:30" or "9:30 AM", from a local "HH:MM". */
export const clockText = (time: string): string =>
  current.clock
    .format(Date.parse(`1970-01-01T${time}:00Z`))
    // Canada's "a.m." would end a sentence with two full stops.
    .replace(/\b([ap])\.\s?m\./iu, "$1m");

/** The year is only worth saying when a reader could take the date for another year's. */
function yearSuffix(day: string, today: string): string {
  return Math.abs(daysBetween(today, day)) > 180 ? day.slice(0, 4) : "";
}
/** "8 January", "January 8, 2027". */
export function dateText(day: string, today: string): string {
  const year = yearSuffix(day, today);
  const date = Number(day.slice(8, 10));
  return current.monthFirst
    ? `${monthName(day)} ${date}${year ? `, ${year}` : ""}`
    : `${date} ${monthName(day)}${year ? ` ${year}` : ""}`;
}
/** "Friday 8 January", with the year when it is far away. */
export function longDay(day: string, today: string): string {
  return `${weekdayName(day)}${current.monthFirst ? "," : ""} ${dateText(day, today)}`;
}
/** "today", "tomorrow, Thursday 24 December" or "on Friday 8 January". */
export function onDay(day: string, today: string): string {
  const away = daysBetween(today, day);
  const long = longDay(day, today);
  if (away === 0) return `today, ${long}`;
  if (away === 1) return `tomorrow, ${long}`;
  if (away === -1) return `yesterday, ${long}`;
  return `on ${long}`;
}
/** "Friday 8 to Monday 11 January". */
export function daySpan(from: string, to: string, today: string): string {
  if (from === to) return longDay(from, today);
  const start =
    from.slice(0, 7) === to.slice(0, 7) && !current.monthFirst
      ? `${weekdayName(from)} ${Number(from.slice(8, 10))}`
      : longDay(from, today);
  return `${start} to ${longDay(to, today)}`;
}
