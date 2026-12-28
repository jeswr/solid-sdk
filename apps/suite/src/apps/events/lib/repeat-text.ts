// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type Invitation, type Repeat, repeatOf } from "@jeswr/solid-events";
import { dateLocale } from "@/lib/dates";
import { count } from "./format";

const ORDINALS = ["first", "second", "third", "fourth"];

/** The place named by the event's zone. An IANA name such as Etc/GMT+8 means GMT-8. */
export function clockName(timeZone: string): string {
  if (!/^Etc\/GMT[+-]/i.test(timeZone)) return timeZone.replace(/^.*\//, "").replaceAll("_", " ");
  return new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "shortOffset" })
    .formatToParts()
    .filter(({ type }) => type === "timeZoneName")
    .map(({ value }) => value)
    .join("");
}

/** "the second Tuesday", as `start` is in its month. */
export function monthlyWeekday(start: Date, timeZone?: string, locale = dateLocale()): string {
  const zone = timeZone ? { timeZone } : {};
  const weekday = start.toLocaleDateString(locale, { weekday: "long", ...zone });
  const date = Number(
    new Intl.DateTimeFormat("en-US", { day: "numeric", numberingSystem: "latn", ...zone }).format(
      start,
    ),
  );
  return `the ${date > 28 ? "last" : ORDINALS[Math.ceil(date / 7) - 1]} ${weekday}`;
}

/** "Every week on Thursday", "Every 2 months on the last Friday", with when it ends if `whole`. */
export function repeatText(
  event: Pick<Invitation, "startDate" | "repeats" | "timeZone">,
  whole = true,
  locale = dateLocale(),
): string | undefined {
  const repeat = repeatOf(event);
  return repeat && describeRepeat(repeat, event.startDate, event.timeZone, whole, locale);
}
export function describeRepeat(
  { every, interval, by, count: times, until }: Repeat,
  start: Date,
  timeZone?: string,
  whole = true,
  locale = dateLocale(),
): string {
  const zone = timeZone ? { timeZone } : {};
  const often = `Every ${interval === 1 ? every : `${interval} ${every}s`}`;
  const day =
    every === "week"
      ? ` on ${start.toLocaleDateString(locale, { weekday: "long", ...zone })}`
      : every === "month"
        ? ` on ${by === "weekday" ? monthlyWeekday(start, timeZone, locale) : `day ${start.toLocaleDateString(locale, { day: "numeric", ...zone })}`}`
        : "";
  if (!whole) return often + day;
  const end = until
    ? `, until ${until.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", ...zone })}`
    : times
      ? `, ${count(times, "date")} in all`
      : "";
  return often + day + end;
}
