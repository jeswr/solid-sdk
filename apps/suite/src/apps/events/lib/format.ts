// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";

/** Dates, in the reader's own format, and counts as the Events app writes them. */

const day = (date: Date, now: Date, long: boolean, locale = dateLocale()) =>
  date
    .toLocaleDateString(locale, {
      weekday: long ? "long" : "short",
      day: "numeric",
      month: long ? "long" : "short",
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    })
    .replace(",", "");
const time = (date: Date, locale = dateLocale()) =>
  date.toLocaleTimeString(locale, { timeStyle: "short" });

/** "Saturday 9 January, 10:00", or "Sat 9 Jan, 10:00" when short. */
export function moment(date: Date, now = new Date(), long = true, locale = dateLocale()): string {
  return `${day(date, now, long, locale)}, ${time(date, locale)}`;
}
/** "Saturday 9 January, 10:00 to 15:00"; the second day is named unless it ends the same night. */
export function period(
  { startDate, endDate }: { startDate: Date; endDate?: Date | undefined },
  now = new Date(),
  long = true,
  locale = dateLocale(),
): string {
  const start = moment(startDate, now, long, locale);
  if (!endDate) return start;
  const night = +endDate - +startDate < 18 * 3_600_000 && endDate.getHours() < 6;
  return startDate.toDateString() === endDate.toDateString() || night
    ? `${start} to ${time(endDate, locale)}`
    : `${start} to ${moment(endDate, now, long, locale)}`;
}
/** "GMT+1": what a time is read by, for people elsewhere. */
export function zone(date: Date, locale = dateLocale()): string {
  return new Intl.DateTimeFormat(locale, { timeZoneName: "short" })
    .formatToParts(date)
    .filter(({ type }) => type === "timeZoneName")
    .map(({ value }) => value)
    .join("");
}
/** "1 reply", "2 replies". */
export function count(value: number, one: string, many = `${one}s`): string {
  return `${value} ${value === 1 ? one : many}`;
}
/** "Bob, Maya and 2 others". */
export function nameList(names: readonly string[], most = 3): string {
  const shown = names.length > most ? names.slice(0, most - 1) : names;
  const rest = names.length - shown.length;
  const parts = rest ? [...shown, count(rest, "other")] : shown;
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
/** The host of an address, for naming where something came from. */
export function hostOf(address: string | undefined): string | undefined {
  try {
    return new URL(address as string).host || undefined;
  } catch {
    return undefined;
  }
}
