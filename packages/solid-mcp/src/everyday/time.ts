// AUTHORED-BY Claude Opus 5.6
/** Civil days and clock times in a named zone, on the calendar app's own conversions. */
import { fromWallClock, validateTimeZone, wallClock } from "@jeswr/solid-scheduling/events";
import { z } from "zod";
import { EverydayToolError } from "./error.js";

export interface Clock {
  now: Date;
  timeZone: string;
  /** False when no zone was given and the server has none for this person. */
  known: boolean;
}

export const timeZoneInput = z
  .string()
  .max(64)
  .optional()
  .describe(
    'The person\'s IANA time zone, for example "Europe/London". Pass it whenever you know it: it decides what "today" means and how times are shown.',
  );
export const dayInput = z
  .string()
  .regex(/^(?:today|tomorrow|yesterday|\d{4}-\d{2}-\d{2})$/, "Use YYYY-MM-DD, today or tomorrow");
export const timeInput = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM");

export function validZone(timeZone: string): string {
  try {
    validateTimeZone(timeZone);
    return timeZone;
  } catch {
    throw new EverydayToolError(
      'That time zone is not recognised. Use an IANA name such as "Europe/London" or "America/New_York".',
    );
  }
}

export function clock(timeZone: string | undefined, fallback: string | undefined): Clock {
  const zone = timeZone ?? fallback;
  return { now: new Date(), timeZone: zone ? validZone(zone) : "UTC", known: zone !== undefined };
}

/** A clock time or a relative day means nothing without the person's zone. */
export function requireKnownZone(at: Clock, why: string): void {
  if (!at.known)
    throw new EverydayToolError(
      `Pass timeZone (for example "Europe/London"): ${why}. Ask the person if you don't know it.`,
    );
}

export const ZONE_ASSUMED =
  "No timeZone was given, so days and times are in UTC. Pass the person's IANA time zone if that is not theirs.";

const DAY = 86_400_000;

export function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
}

/** The date an instant falls on in the zone. */
export function dayOf(date: Date, timeZone: string): string {
  return wallClock(date, timeZone).toISOString().slice(0, 10);
}

/** A date that exists, written YYYY-MM-DD and nothing else. */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.length !== 10) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function resolveDay(input: string, at: Clock): string {
  const today = dayOf(at.now, at.timeZone);
  if (input === "today") return today;
  if (input === "tomorrow") return addDays(today, 1);
  if (input === "yesterday") return addDays(today, -1);
  if (!isDay(input)) throw new EverydayToolError(`${input} is not a date on the calendar.`);
  if (input < "1900-01-01" || input > "2199-12-31")
    throw new EverydayToolError("Dates must be between 1900 and 2199.");
  return input;
}

/** The first instant of a day, also where the clocks go forward at midnight. */
export function startOfDay(day: string, timeZone: string): Date {
  return fromWallClock(new Date(`${day}T00:00:00Z`), timeZone, "offset-before");
}

export function instant(day: string, time: string, timeZone: string): Date {
  try {
    return fromWallClock(new Date(`${day}T${time}:00Z`), timeZone);
  } catch {
    throw new EverydayToolError(
      `${time} on ${day} does not exist in ${timeZone}, because the clocks go forward then. Choose a time an hour later or earlier.`,
    );
  }
}

/** Local time with its offset, for example 2026-03-29T09:00:00+01:00. */
export function isoLocal(date: Date, timeZone: string): string {
  const wall = wallClock(date, timeZone);
  const offset = Math.round((+wall - +date) / 60_000);
  const size = Math.abs(offset);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${wall.toISOString().slice(0, 19)}${offset < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const WEEKDAY = "Sun Mon Tue Wed Thu Fri Sat".split(" ");

/** "Wed 23 Dec 2026" */
export function dayText(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAY[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "Wed 23 Dec 2026, 14:00 to 15:30" in the zone the result names. */
export function whenText(start: Date, end: Date | undefined, timeZone: string): string {
  const from = wallClock(start, timeZone).toISOString();
  const first = `${dayText(from.slice(0, 10))}, ${from.slice(11, 16)}`;
  if (!end || +end === +start) return first;
  const to = wallClock(end, timeZone).toISOString();
  const last =
    to.slice(0, 10) === from.slice(0, 10)
      ? to.slice(11, 16)
      : `${dayText(to.slice(0, 10))}, ${to.slice(11, 16)}`;
  return `${first} to ${last}`;
}
