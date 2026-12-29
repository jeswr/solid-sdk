// AUTHORED-BY Claude Fable 5.2
/** The UTC instant of a calendar date and clock time, or undefined when no such date or time
 * exists. `Date.UTC` rolls 30 February into March and month 13 into the next year; this
 * refuses them instead, so a parser never stores a date its source did not state. */
export function utcDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date | undefined {
  const date = new Date(0);
  // setUTCFullYear takes years 0-99 literally, where Date.UTC maps them to 1900-1999.
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
    ? date
    : undefined;
}
