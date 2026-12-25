// AUTHORED-BY Claude Opus 5.6
/** Turns items into plain sentences. Text from the pod is always quoted, clipped and cleaned. */
import { clockText, daySpan, daysBetween, longDay, type Moment, onDay } from "./calendar.js";
import { type Corpus, type Entry, fact, type Span } from "./corpus.js";
import type { PodAnswer, PodItem, PodOccurrence } from "./items.js";

/** One line without control or direction-changing characters, cut at a word. */
export function clean(text: string, limit = 280): string {
  const line = text
    .slice(0, limit * 4)
    .replace(/\p{Surrogate}/gu, "\ufffd")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (line.length <= limit) return line;
  const cut = line.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "");
  return `${cut.replace(/\s+\S{0,30}$/u, "").replace(/[\s.,;:]+$/u, "")}…`;
}
/** Quoted, with any quotation marks inside turned into single ones. */
export function quote(text: string, limit?: number): string {
  return `“${clean(text, limit).replace(/[“”"]/gu, "'")}”`;
}
/** The name of a place to stay without a note in brackets after it. */
const placeName = (title: string) => clean(title, 120).replace(/\s*\([^)]*\)$/u, "");

export function join(parts: readonly string[]): string {
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
/** "Bob, Dana or Carol". */
export const either = (parts: readonly string[]): string =>
  join(parts).replace(/ and (?=[^,]*$)/u, " or ");
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export const amountOf = (count: number, one: string, many = `${one}s`) =>
  `${NUMBER_WORDS[count] ?? count} ${count === 1 ? one : many}`;
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function money(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
  } catch {
    return `${value} ${clean(currency, 10)}`;
  }
}

/** "once", "twice", "three times", "no times". */
export const timesText = (count: number): string =>
  count === 1 ? "once" : count === 2 ? "twice" : amountOf(count, "time");
/** Rounded to a whole number, 37.5 °C would read as a fever. */
const TO_A_TENTH = new Set(["kg", "km", "cm", "°C", "°F", "mmol/L", "lb", "in", "mi"]);
/** Units that people give in two parts. The value counts the smaller one. */
const IN_TWO_PARTS: Record<string, readonly [whole: string, rest: string, per: number]> = {
  st: ["st", "lb", 14],
  ft: ["ft", "in", 12],
};
/** A reading with its unit: "73.2 kg", "118/76 mmHg", or "7 hours 12 minutes" for seconds. */
export function measureText(unit: string, value: number, second?: number): string {
  if (unit === "s") {
    const minutes = Math.round(value / 60);
    const hours = Math.floor(minutes / 60);
    return (
      [
        hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "",
        minutes % 60 ? `${minutes % 60} minute${minutes % 60 === 1 ? "" : "s"}` : "",
      ]
        .filter(Boolean)
        .join(" ") || "0 minutes"
    );
  }
  const parts = IN_TWO_PARTS[unit];
  if (parts) {
    const [whole, rest, per] = parts;
    const tenths = Math.round(value * 10);
    const first = Math.floor(tenths / (per * 10));
    const left = (tenths - first * per * 10) / 10;
    return [first ? `${first} ${whole}` : "", left || !first ? `${left} ${rest}` : ""]
      .filter(Boolean)
      .join(" ");
  }
  const written = [value, ...(second === undefined ? [] : [second])]
    .map((number) =>
      new Intl.NumberFormat("en-GB", {
        maximumFractionDigits: TO_A_TENTH.has(unit) ? 1 : 0,
      }).format(number),
    )
    .join("/");
  return `${written} ${clean(unit, 20)}`;
}

export function isOver(span: Span, corpus: Corpus): boolean {
  const { now } = corpus.calendar;
  if (span.lastDay !== now.day) return span.lastDay < now.day;
  return !!span.start.time && (span.end?.at ?? span.start.at) < now.at;
}
/** A night shift, or a ferry that sails in the evening and lands in the morning. */
export const isOvernight = ({ start, end, lastDay }: Span): boolean =>
  !!start.time &&
  !!end?.time &&
  daysBetween(start.day, lastDay) === 1 &&
  end.at - start.at < 24 * 60 * 60_000;
/** "on Friday 8 January, from 09:30 to 12:15", or "from Friday 8 to Monday 11 January". */
export function whenOf(span: Span, corpus: Corpus): string {
  const { today } = corpus.calendar;
  const { start, end, lastDay } = span;
  const day = onDay(start.day, today);
  if (isOvernight(span))
    return `${day}, from ${clockText(start.time as string)} to ${clockText(end?.time as string)} the next day`;
  if (lastDay !== start.day) return `from ${daySpan(start.day, lastDay, today)}`;
  if (!start.time) return day;
  return end?.time && end.at > start.at
    ? `${day}, from ${clockText(start.time)} to ${clockText(end.time)}`
    : `${day} at ${clockText(start.time)}`;
}
/** "14:00 to 15:00 “Design review”", for a list whose day is already said. */
export function briefly(
  entry: Entry,
  span: Span,
  singleDay: boolean,
  today: string,
  on?: string,
): string {
  const { start, lastDay } = span;
  const title = quote(titleOf(entry.item), 80);
  if (lastDay !== start.day && !isOvernight(span))
    return `${title} (${daySpan(start.day, lastDay, today)})`;
  if (!start.time) return title;
  // A night shift is in the day that it ends too, but doesn't begin on it.
  if (singleDay && on && start.day < on && span.end?.time)
    return `${title} until ${clockText(span.end.time)}`;
  // Tickets show the time where it leaves from.
  const elsewhere = start.elsewhere && entry.item.kind === "booking";
  const zone = elsewhere ? " (your time)" : "";
  return singleDay
    ? `${title} at ${clockText(start.time)}${zone}`
    : `${title} (${longDay(start.day, today)}, ${clockText(start.time)}${elsewhere ? ", your time" : ""})`;
}

export function titleOf(item: PodItem): string {
  return clean(item.title, 160) || "Untitled";
}
/** ", at Northbank Studio", unless the title already says so. */
export function placeOf(item: PodItem): string {
  const place = clean(item.location ?? "", 120);
  if (!place || item.title.toLowerCase().includes(place.toLowerCase())) return "";
  return `, at ${place}`;
}

const APP_NAMES: Record<string, string> = { whiteboard: "Whiteboard" };
export const appName = (slug: string) => APP_NAMES[slug] ?? capital(slug);

export function bookingType(item: PodItem): string {
  return (fact(item, "type")?.value ?? "").toLowerCase();
}
const reference = (item: PodItem) => {
  const value = fact(item, "booking reference")?.value;
  return value ? `, booking ${clean(value, 60)}` : "";
};

/** One sentence that says what an item with a time is and when it is. */
export function happening(entry: Entry, span: Span, corpus: Corpus): string {
  const { item } = entry;
  const over = isOver(span, corpus);
  const when = whenOf(span, corpus);
  const { today } = corpus.calendar;
  if (item.kind === "booking") {
    const type = bookingType(item);
    const to = clean(fact(item, "to")?.value ?? "", 80);
    const from = clean(fact(item, "from")?.value ?? "", 80);
    const number = fact(item, "flight number", "train number")?.value;
    const leaving = `${onDay(span.start.day, today)}${span.start.time ? ` at ${clockText(span.start.time)}` : ""}`;
    // Tickets show the time at the airport. This is the reader's own, so say so when they differ.
    const zone = span.start.elsewhere || span.end?.elsewhere ? " (your time)" : "";
    const next =
      span.end && span.end.day !== span.start.day ? ` ${onDay(span.end.day, today)}` : "";
    const arriving =
      span.end?.time && span.end.at > span.start.at
        ? `, arriving${next} at ${clockText(span.end.time)}${zone}`
        : zone;
    if (type === "flight" && to)
      return `You ${over ? "flew" : "fly"}${from ? ` from ${from}` : ""} to ${to} ${leaving}${arriving}${number ? `, on flight ${clean(number, 20)}` : ""}${reference(item)}.`;
    if (/^(?:train|ferry|bus|coach|boat)$/u.test(type) && to)
      return `You ${over ? "took" : "take"} the ${type}${from ? ` from ${from}` : ""} to ${to} ${leaving}${arriving}${reference(item)}.`;
    if (type === "stay") {
      const place = clean(item.location ?? "", 120);
      return `You ${over ? "stayed" : "are staying"} at ${placeName(item.title)}${place ? `, ${place},` : ""} ${when}${reference(item)}.`;
    }
    return `${quote(titleOf(item))} ${over ? "was" : "is"} ${when}${placeOf(item)}${reference(item)}.`;
  }
  if (item.kind === "trip")
    return `Your trip ${quote(titleOf(item))} ${over ? "was" : "is"} ${when}.`;
  if (item.kind === "place") return `You were at ${clean(item.title, 120)} ${when}.`;
  return `${quote(titleOf(item))} ${over ? "was" : "is"} ${when}${placeOf(item)}.`;
}

/** Who a task is for, when it is someone else. */
export function assignee(item: PodItem, corpus: Corpus): string | undefined {
  const name = fact(item, "assigned to")?.value;
  return name && !corpus.isOwner(name) ? clean(name, 80) : undefined;
}
export function dueOf(entry: Entry, corpus: Corpus): string {
  const { due } = entry;
  if (!due) return "with no date";
  const { today } = corpus.calendar;
  const away = daysBetween(today, due.day);
  const day =
    away === 0
      ? "today"
      : away === 1
        ? "tomorrow"
        : away === -1
          ? "yesterday"
          : longDay(due.day, today);
  return `due ${day}${due.time ? ` at ${clockText(due.time)}` : ""}`;
}

export function result(
  kind: PodAnswer["kind"],
  text: string,
  entries: readonly Entry[],
  understood?: string,
  meant: readonly { entry: Entry; span: Span }[] = [],
): PodAnswer {
  const times: Record<string, PodOccurrence> = {};
  for (const { entry, span } of meant)
    if (entry.item.occurrences)
      times[entry.item.url] ??= {
        start: written(span.start),
        ...(span.end ? { end: written(span.end) } : {}),
      };
  return {
    kind,
    text,
    sources: [...new Set(entries.map(({ item }) => item))].slice(0, 100),
    ...(Object.keys(times).length ? { times } : {}),
    ...(understood ? { understood } : {}),
  };
}
const written = ({ day, time, at }: Moment) => (time ? new Date(at).toISOString() : day);
/** Up to `limit` descriptions, then how many more there are. */
export function listed(parts: readonly string[], limit = 4): string {
  const shown = parts.length > limit + 1 ? parts.slice(0, limit) : parts;
  const more = parts.length - shown.length;
  return join(more ? [...shown, `${more} more`] : shown);
}
