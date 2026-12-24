// AUTHORED-BY Claude Opus 5.6
import { utcDate } from "@jeswr/pod-connectors/core/calendar-date";
import { type DateOrder, dateIn, type NumericDate } from "@jeswr/pod-connectors/core/date-order";
import { measurementTime } from "../browser/measurement-time";
import { isToCome } from "../diary-time";

type Day = { fixed: Date | undefined } | NumericDate;
const fullYear = (text: string) => Number(text) + (text.length === 2 ? 2000 : 0);
let months: Map<string, number> | undefined;
/** Month names and short forms, in English and the reader's own language. */
function monthOf(name: string): number {
  if (!months) {
    months = new Map([["sept", 9]]);
    for (const locale of ["en", undefined])
      for (const month of ["long", "short"] as const)
        for (let index = 0; index < 12; index++)
          months.set(
            new Date(Date.UTC(2026, index, 1))
              .toLocaleDateString(locale, { month, timeZone: "UTC" })
              .toLowerCase()
              .replace(/\.$/, ""),
            index + 1,
          );
  }
  return months.get(name.toLowerCase()) ?? 0;
}
const SHAPES: [RegExp, (...parts: string[]) => Day][] = [
  [
    /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/,
    (year, _, month, day) => ({ fixed: utcDate(Number(year), Number(month), Number(day)) }),
  ],
  [
    /^(\d{4})(\d{2})(\d{2})(?=$|T)/,
    (year, month, day) => ({ fixed: utcDate(Number(year), Number(month), Number(day)) }),
  ],
  [
    /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/,
    (first, _, second, year = "") => ({
      first: Number(first),
      second: Number(second),
      year: fullYear(year),
    }),
  ],
  [
    /^(?:\p{L}{2,}\.?,? )?(\d{1,2})(?:st|nd|rd|th|\.)?[ -](\p{L}{3,})\.?,?[ -](\d{4}|\d{2})(?!\d)/u,
    (day, month = "", year = "") => ({
      fixed: utcDate(fullYear(year), monthOf(month), Number(day)),
    }),
  ],
  [
    /^(?:\p{L}{2,}\.?, )?(\p{L}{3,})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/u,
    (month = "", day, year) => ({ fixed: utcDate(Number(year), monthOf(month), Number(day)) }),
  ],
];
/** The day a cell starts with, and what is written after it. */
function dayIn(cell: string): { day: Day; rest: string } | undefined {
  for (const [shape, read] of SHAPES) {
    const found = shape.exec(cell);
    if (found)
      return {
        day: read(...found.slice(1)),
        rest: cell.slice(found[0].length).replace(/^(?:T(?=\d)|[\s,]+)/, ""),
      };
  }
  return undefined;
}
/** The two numbers of a date whose order the file has to show. */
export function numericDate(cell: string): NumericDate | undefined {
  const day = dayIn(cell)?.day;
  return day && "first" in day ? day : undefined;
}

const CLOCK =
  /^(\d{1,2})(?:[:.](\d{2})(?:[:.](\d{2})(?:[.,]\d+)?)?)?\s*(?:([ap])\.?m\.?)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i;
interface Clock {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  /** Minutes ahead of UTC, when the cell says so. */
  readonly offset?: number;
}
function clockIn(text: string): Clock | undefined {
  const found = CLOCK.exec(text);
  if (!found) return undefined;
  const [, hours, minutes, seconds, half, zone] = found;
  // "7" alone could be anything; "7 am" is a time.
  if (minutes === undefined && !half) return undefined;
  const written = Number(hours);
  if (half && (written < 1 || written > 12)) return undefined;
  const hour = half ? (written % 12) + (half.toLowerCase() === "p" ? 12 : 0) : written;
  const clock = { hour, minute: Number(minutes ?? 0), second: Number(seconds ?? 0) };
  if (hour > 23 || clock.minute > 59 || clock.second > 59) return undefined;
  if (!zone) return clock;
  const ahead = /([+-])(\d{2}):?(\d{2})/.exec(zone);
  const size = ahead ? Number(ahead[2]) * 60 + Number(ahead[3]) : 0;
  return { ...clock, offset: ahead?.[1] === "-" ? -size : size };
}
/** A date, alone or with a time, and nothing else. */
export function hasDate(cell: string): boolean {
  const rest = dayIn(cell)?.rest;
  return rest === "" || (rest !== undefined && clockIn(rest) !== undefined);
}
/** Such as 07:24. With a point it could as well be a weight. */
export const hasOnlyTime = (cell: string): boolean =>
  cell.includes(":") && clockIn(cell) !== undefined;

export type When =
  | {
      readonly at: Date;
      /** The moment as the file writes it, the same wherever the file is read. */
      readonly key: string;
    }
  | { readonly problem: string };
const two = (value: number) => String(value).padStart(2, "0");
/** When a row says its reading was taken. A day without a time is that day, as in the form. */
export function readWhen(date: string, time: string, order: DateOrder, now: Date): When {
  if (!date) return { problem: "There is no date." };
  const found = dayIn(date);
  const day = found && ("first" in found.day ? dateIn(found.day, order) : found.day.fixed);
  if (!found || !day) return { problem: `“${date}” isn't a date Health can read.` };
  const clockText = found.rest || time;
  const clock = clockText ? clockIn(clockText) : undefined;
  if (clockText && !clock) return { problem: `“${clockText}” isn't a time Health can read.` };
  const civil = day.toISOString().slice(0, 10);
  let at: Date;
  let key = civil;
  if (!clock) at = new Date(measurementTime({ kind: "date", date: civil }, now));
  else {
    const { hour, minute, second, offset } = clock;
    const parts = [day.getUTCMonth(), day.getUTCDate(), hour, minute, second] as const;
    at =
      offset === undefined
        ? new Date(day.getUTCFullYear(), ...parts)
        : new Date(Date.UTC(day.getUTCFullYear(), ...parts) - offset * 60_000);
    key =
      offset === undefined
        ? `${civil}T${two(hour)}:${two(minute)}:${two(second)}`
        : at.toISOString();
  }
  return isToCome(at, now) ? { problem: `${date} is still to come.` } : { at, key };
}
