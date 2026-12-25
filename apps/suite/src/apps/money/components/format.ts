// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";
import type { AccountSummary } from "../lib/data/accounts";
import { daysBetween } from "../lib/data/figures";

/** Civil dates are read at midday UTC, so no time zone moves them to another day. */
const at = (date: string) => new Date(`${date}T12:00:00Z`);
const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dateLocale(), { ...options, timeZone: "UTC" }).format(at(date));

/** "Sat 19 Dec", with the year when that alone could mean another one. */
export function dayText(date: string, today: string) {
  return format(date, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.slice(0, 4) === today.slice(0, 4) || Math.abs(daysBetween(date, today)) < 180
      ? {}
      : { year: "numeric" }),
  }).replace(",", "");
}
/** "Today", "Yesterday", or the day's date. */
export function dayHeading(date: string, today: string) {
  const ago = daysBetween(date, today);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return ago === -1 ? "Tomorrow" : dayText(date, today);
}
/** "today", "tomorrow" or "in 9 days", for a date to come. */
export function untilText(date: string, today: string) {
  const days = daysBetween(today, date);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}
/** "24 Dec 2026". */
export const dateText = (date: string) =>
  format(date, { day: "numeric", month: "short", year: "numeric" });
/** "Closed on 24 Dec 2026", or just "Closed" when nothing readable says when. */
export const closedText = ({ closedOn }: Pick<AccountSummary, "closedOn">) =>
  closedOn ? `Closed on ${dateText(closedOn)}` : "Closed";
export const monthName = (month: string) => format(`${month}-01`, { month: "long" });
export const shortMonth = (month: string) => format(`${month}-01`, { month: "short" });
/** "December 2026". */
export const monthTitle = (month: string) =>
  format(`${month}-01`, { month: "long", year: "numeric" });

/** Why a period can't be compared with the one before it: when Money's records start. */
export const recordsStartText = (recorded: "part" | "none", since: string, versus: string) =>
  recorded === "none"
    ? `Money has no records from ${versus}. They start on ${dateText(since)}.`
    : `Money's records start on ${dateText(since)}, partway through ${versus}.`;

/** The civil date where the person is, not in UTC. */
export function localToday(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
