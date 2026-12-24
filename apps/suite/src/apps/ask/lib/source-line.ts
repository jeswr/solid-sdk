// AUTHORED-BY Claude Opus 5.6
/** The one line under a source's title: when it is, where it is or how much it was. */
import { measureText, type PodItem, type PodOccurrence, wordsLocale } from "@jeswr/pod-ask";
import { dateLocale } from "../../../lib/dates";

export interface Clock {
  now: Date;
  timeZone?: string | undefined;
}
const DAY = /^\d{4}-\d{2}-\d{2}(?:Z|[+-]\d{2}:\d{2})?$/;

/** "Fri 8 Jan, 09:30", in the clock chosen in Settings and beside sentences in English. The year is there when it is not this one or the next few months. */
export function shortWhen(value: string | undefined, { now, timeZone }: Clock, time = true) {
  const allDay = DAY.test(value ?? "");
  const at = new Date(allDay ? `${value?.slice(0, 10)}T12:00:00Z` : (value ?? ""));
  if (Number.isNaN(at.getTime())) return "";
  const months = Math.abs(at.getTime() - now.getTime()) / (30 * 86_400_000);
  const zone = allDay ? "UTC" : timeZone;
  const parts = new Intl.DateTimeFormat(wordsLocale(dateLocale()), {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(months > 9 ? { year: "numeric" } : {}),
    ...(zone ? { timeZone: zone } : {}),
  }).formatToParts(at);
  const day = parts
    .filter(({ type }) => type !== "literal")
    .map(({ value: part }) => part)
    .join(" ")
    .replace("Sept", "Sep");
  if (allDay || !time) return day;
  const clock = new Intl.DateTimeFormat(wordsLocale(dateLocale()), {
    timeStyle: "short",
    ...(zone ? { timeZone: zone } : {}),
  }).format(at);
  return `${day}, ${clock}`;
}

const factOf = (item: PodItem, label: string) =>
  item.facts?.find((fact) => fact.label === label)?.value;

/** The time of something that repeats is its next one, or its last when there is none. */
function startOf(item: PodItem, now: Date): string | undefined {
  const next = item.occurrences?.find(({ start }) => new Date(start) >= now);
  return next?.start ?? item.start;
}
function amountOf({ amount }: PodItem): string | undefined {
  if (!amount) return undefined;
  const value = Math.abs(amount.value);
  try {
    const { currency } = amount;
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
  } catch {
    return `${value} ${amount.currency}`;
  }
}
/** "73 kg", the last of a list of readings, and when it was. */
export function latestReading({ readings }: PodItem, clock: Clock): string[] {
  const last = readings?.values.at(-1);
  return last && readings
    ? [measureText(readings.unit, last.value, last.second), shortWhen(last.at, clock)]
    : [];
}
/** "3.7 km", "23 minutes". */
const effortOf = ({ effort = {} }: PodItem) => [
  effort.metres === undefined ? "" : measureText("km", effort.metres / 1000),
  effort.seconds === undefined ? "" : measureText("s", effort.seconds),
];
/** The first line that says something: not a Markdown heading that repeats the title. */
const firstLine = (text: string | undefined, title?: string) => {
  const line =
    text
      ?.split("\n")
      .map((part) => part.replace(/^#{1,6}\s+/, ""))
      .find((part) => /[\p{L}\p{N}]/u.test(part) && part.trim() !== title?.trim()) ?? "";
  return line.length > 110 ? `${line.slice(0, 110).replace(/\s+\S*$/, "")}…` : line;
};

/** `meant` is the time that the answer is about, when the item happens more than once. */
export function sourceLine(item: PodItem, clock: Clock, meant?: PodOccurrence): string {
  const expires = factOf(item, "expires");
  const parts = (() => {
    switch (item.kind) {
      case "event":
      case "booking":
      case "trip": {
        const start = meant?.start ?? startOf(item, clock.now);
        const last = (meant ?? item).end?.slice(0, 10);
        const span =
          DAY.test(start ?? "") && last && last > (start as string)
            ? `${shortWhen(start, clock)} to ${shortWhen(last, clock)}`
            : shortWhen(start, clock);
        return [span, item.location ?? factOf(item, "to")];
      }
      case "task":
        return [
          item.done ? "Done" : item.due ? `Due ${shortWhen(item.due, clock)}` : "No date",
          item.group,
        ];
      case "contact":
        return [factOf(item, "email") ?? factOf(item, "phone"), factOf(item, "organisation")];
      case "transaction":
        return [amountOf(item), shortWhen(item.date, clock, false), item.group];
      case "chat":
      case "email":
        return [item.from, shortWhen(item.date, clock)];
      case "place":
        return [shortWhen(meant?.start, clock), item.location ?? firstLine(item.text, item.title)];
      case "sheet":
        // Its first words are the name of a table, or a row that the answer is not about.
        return ["Spreadsheet"];
      case "journal":
      case "media":
        return [
          shortWhen(item.date, clock, false),
          firstLine(item.text, item.title) || item.location,
        ];
      case "health":
        return item.readings
          ? latestReading(item, clock)
          : item.effort
            ? [shortWhen(item.date, clock), ...effortOf(item)]
            : [
                factOf(item, "dose"),
                factOf(item, "repeats"),
                shortWhen(item.date, clock),
                firstLine(item.text, item.title),
              ];
      default:
        return expires
          ? [`Expires ${shortWhen(expires, clock)}`]
          : [factOf(item, "balance") ?? firstLine(item.text, item.title)];
    }
  })();
  return parts.filter(Boolean).join(" · ");
}
