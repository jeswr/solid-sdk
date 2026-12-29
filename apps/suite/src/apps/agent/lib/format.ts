// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "../../../lib/dates";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "always" });
const UNITS = [
  ["year", 365 * 86_400_000],
  ["month", 30 * 86_400_000],
  ["week", 7 * 86_400_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
] as const;

/** Promote rounded unit boundaries, so almost a day never displays as 24 hours. */
export function formatRelativeTime(at: number | string, now = Date.now(), expiry = false): string {
  const delta = (typeof at === "string" ? Date.parse(at) : at) - now;
  if (!Number.isFinite(delta)) return "at an unknown time";
  for (const [index, [unit, size]] of UNITS.entries()) {
    const smaller = UNITS[index + 1]?.[1] ?? 0;
    if (Math.abs(delta) >= size - smaller / 2) {
      const formatted = relative.format(Math.round(delta / size), unit);
      return expiry ? `${delta < 0 ? "Expired" : "Expires"} ${formatted}` : formatted;
    }
  }
  return "just now";
}

const year = (date: Date, now: number) =>
  date.getFullYear() === new Date(now).getFullYear() ? "" : ` ${date.getFullYear()}`;
/** A history can have thousands of rows. Keep just one formatter per part, for the
 * current language and clock, instead of allocating three for each row. */
function part(options: Intl.DateTimeFormatOptions) {
  let current: { locale: string; formatter: Intl.DateTimeFormat } | undefined;
  return (date: Date) => {
    const locale = dateLocale() ?? "en-GB";
    if (current?.locale !== locale)
      current = { locale, formatter: new Intl.DateTimeFormat(locale, options) };
    return current.formatter.format(date);
  };
}
const weekday = part({ weekday: "short" });
const monthDay = part({ day: "numeric", month: "short" });
const clock = part({ timeStyle: "short" });

/** "Fri 8 Jan" in the reader's time zone; the year appears only when it isn't this one. */
export function formatDate(at: number | string, now = Date.now()): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "an unknown date";
  return `${weekday(date)} ${monthDay(date)}${year(date, now)}`;
}
/** "09:40" in the reader's time zone. */
export function formatTime(at: number | string): string {
  const date = new Date(at);
  return Number.isFinite(date.getTime()) ? clock(date) : "an unknown time";
}
/** "Fri 8 Jan, 09:40": the one date style used across the app. */
export function formatWhen(at: number | string, now = Date.now()): string {
  return Number.isFinite(new Date(at).getTime())
    ? `${formatDate(at, now)}, ${formatTime(at)}`
    : "an unknown time";
}
/** The number of calendar days between two instants, counted on the reader's clock. */
function daysBetween(at: number | string, now: number): number {
  const midnight = (value: number | string) => {
    const date = new Date(value);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  return Math.round((midnight(at) - midnight(now)) / 86_400_000);
}
/** "Today", "Yesterday" or "Fri 8 Jan", for headings over a day's entries. */
export function formatDay(at: number | string, now = Date.now()): string {
  const days = daysBetween(at, now);
  return days === 0 ? "Today" : days === -1 ? "Yesterday" : formatDate(at, now);
}
/** A mail list's compact stamp: the time today, the date before that. */
export function formatStamp(at: number | string, now = Date.now()): string {
  return daysBetween(at, now) === 0 ? formatTime(at) : formatDate(at, now);
}
