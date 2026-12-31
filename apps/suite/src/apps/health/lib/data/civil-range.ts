// AUTHORED-BY GPT-6.3 Astra
import {
  CalendarTimeError,
  instantToWallClock,
  wallClockToInstant,
} from "../../../calendar/lib/tz";
import { DoseConversions } from "../medication/schedule";
import type { Range } from "../model";

/** A clock can pass midnight, return to yesterday and pass midnight again.
 * Read the whole span and distinguish those dates by the actual local clock. */
export interface CivilRange extends Range {
  onDates?: (at: Date) => boolean;
}
export function onDates(range: CivilRange, at: Date) {
  return !range.onDates || range.onDates(at);
}
export function civilToday(now: Date, zone: string) {
  return instantToWallClock(Math.floor(+now / 1000) * 1000, zone).wallTime.slice(0, 10);
}

function midnight(date: string, zone: string) {
  const time = `${date}T00:00:00`;
  try {
    const first = wallClockToInstant(time, zone, "earlier");
    const last = wallClockToInstant(time, zone, "later");
    return { first, last };
  } catch (error) {
    if (!(error instanceof CalendarTimeError && error.code === "nonexistent-time")) throw error;
    // The gap may include a whole civil date. Use the same first valid
    // instant as the prescription scheduler.
    const first = new DoseConversions(zone).dueAt(date, "00:00");
    return { first, last: first };
  }
}
export function civilRange(from: string, until: string, zone: string): CivilRange {
  const first = midnight(from, zone);
  const last = midnight(until, zone);
  const range = { start: new Date(first.first), end: new Date(last.last) };
  if (first.first === first.last && last.first === last.last) return range;
  return {
    ...range,
    onDates: (at) => {
      const day = civilToday(at, zone);
      return day >= from && day < until;
    },
  };
}

/** Compare reader dates without assuming that an earlier instant is yesterday. */
export const localDate = (at: Date) =>
  at.getFullYear() * 10000 + (at.getMonth() + 1) * 100 + at.getDate();

function repeatedMidnight(at: Date) {
  if (at.getHours() !== 0) return undefined;
  // Local Date setters select the first occurrence. The export date picker
  // may already have supplied the second occurrence as the exclusive end.
  if (new Date(at).setHours(0) !== +at) return at;
  const noon = new Date(+at + 12 * 3600000);
  const difference = noon.getTimezoneOffset() - at.getTimezoneOffset();
  if (difference <= 0) return undefined;
  const repeated = new Date(+at + difference * 60000);
  return repeated.getHours() === 0 ? repeated : undefined;
}
export function readerDays(start: Date, end: Date): CivilRange {
  const last = repeatedMidnight(end);
  if (!last && !repeatedMidnight(start)) return { start, end };
  const from = localDate(start);
  const until = localDate(end);
  return {
    start,
    end: last ?? end,
    onDates: (at) => localDate(at) >= from && localDate(at) < until,
  };
}
