// AUTHORED-BY Claude Opus 5.6
/**
 * Whether 03/04/2026 is 3 April or 4 March. The rows of one file agree, so the whole file decides:
 * reading each row by itself puts 3 April, 13 March and 25 March into a file from March.
 */
import { utcDate } from "./calendar-date.js";

export type DateOrder = "day-first" | "month-first";

/** The first two numbers of a date, in the order they were written, and the year. */
export interface NumericDate {
  readonly first: number;
  readonly second: number;
  readonly year: number;
}

export const otherOrder = (order: DateOrder): DateOrder =>
  order === "day-first" ? "month-first" : "day-first";

/** The order that one date shows by itself: a month is never above 12. */
export function shownOrder({ first, second }: NumericDate): DateOrder | undefined {
  if (first > 12 && second <= 12) return "day-first";
  return second > 12 && first <= 12 ? "month-first" : undefined;
}

/** Midnight UTC of a date read in one order, or undefined when there is no such day. */
export function dateIn({ first, second, year }: NumericDate, order: DateOrder): Date | undefined {
  return order === "day-first" ? utcDate(year, second, first) : utcDate(year, first, second);
}

/** Whether both orders give a day, and not the same one. */
export function readsTwoWays(date: NumericDate): boolean {
  const [one, other] = [dateIn(date, "day-first"), dateIn(date, "month-first")];
  return !!one && !!other && one.getTime() !== other.getTime();
}

/** What all the dates of a file show together. Undefined when they show nothing, or disagree. */
export function fileOrder(dates: Iterable<NumericDate>): DateOrder | undefined {
  const shown = new Set<DateOrder>();
  for (const date of dates) {
    const order = shownOrder(date);
    if (order) shown.add(order);
  }
  return shown.size === 1 ? [...shown][0] : undefined;
}

const written = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
/** Tells the person which way round the dates were read, with one of their own as the example. */
export function dateOrderWarning(raw: string, date: NumericDate, order: DateOrder): string {
  const day = dateIn(date, order) as Date;
  return `The dates in this file can be read two ways. We read ${raw} as ${written.format(day)}. If that is wrong, add a file that covers a longer time.`;
}
