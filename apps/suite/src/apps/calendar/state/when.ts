// AUTHORED-BY Claude Opus 5.6

import { asDate, durationMilliseconds } from "@jeswr/solid-scheduling/events";
import type { CalendarDate, CalendarEvent, Reminder } from "../lib/model";
import { fieldDay } from "./time-zone";

/**
 * The editor's start and end as its date and time inputs show them. The model's all-day end is
 * exclusive; people name the last day, so the fields hold that day. Timed fields hold wall-clock
 * time as a UTC instant (state/time-zone.ts). An emptied input leaves its part undefined.
 */
export interface When {
  allDay: boolean;
  startDay: string;
  startTime: string;
  endDay: string;
  endTime: string;
}
const HOUR = 3600000;
const DAY = 86400000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const timeOf = (at: number) => new Date(at).toISOString().slice(11, 16);
const addDay = (day: string, days: number) => dayOf(+asDate(day) + days * DAY);

/** `start` and `end` are field values: a day, or wall-clock time. */
export function readWhen(start: CalendarDate, end: CalendarDate | undefined): When {
  if (typeof start === "string") {
    const last = typeof end === "string" ? addDay(end, -1) : start;
    return { allDay: true, startDay: start, startTime: "09:00", endDay: last, endTime: "10:00" };
  }
  const until = end instanceof Date ? +end : +start + HOUR;
  return {
    allDay: false,
    startDay: fieldDay(start),
    startTime: timeOf(+start),
    endDay: dayOf(until),
    endTime: timeOf(until),
  };
}
const instant = (day: string, time: string) =>
  day && time ? new Date(`${day}T${time}:00.000Z`) : undefined;
/** The field values to save. Seconds an earlier version stored are dropped once a time is edited. */
export function whenFields(when: When): {
  start: CalendarDate | undefined;
  end: CalendarDate | undefined;
} {
  if (when.allDay)
    return {
      start: when.startDay || undefined,
      end: when.endDay ? addDay(when.endDay, 1) : undefined,
    };
  return {
    start: instant(when.startDay, when.startTime),
    end: instant(when.endDay, when.endTime),
  };
}
/** Change the start; the end moves with it so the event keeps its length. */
export function moveStart(when: When, change: Partial<Pick<When, "startDay" | "startTime">>): When {
  const next = { ...when, ...change };
  const before = whenFields(when);
  const after = whenFields(next);
  if (!before.start || !before.end || !after.start) return next;
  const length = +asDate(before.end) - +asDate(before.start);
  if (length <= 0) return next;
  const end = +asDate(after.start) + length;
  return next.allDay
    ? { ...next, endDay: dayOf(end - DAY) }
    : { ...next, endDay: dayOf(end), endTime: timeOf(end) };
}

const UNITS = [
  ["weeks", 604800],
  ["days", 86400],
  ["hours", 3600],
  ["minutes", 60],
] as const;
export type ReminderUnit = (typeof UNITS)[number][0];
export const REMINDER_UNITS: readonly ReminderUnit[] = ["minutes", "hours", "days", "weeks"];
/** "-PT90M" -> 90 minutes, "-P2D" -> 2 days; undefined when it is not a whole time before. */
export function reminderParts(offset: string): { amount: number; unit: ReminderUnit } | undefined {
  const seconds = -durationMilliseconds(offset) / 1000;
  if (seconds < 0) return undefined;
  const found = UNITS.find(([, scale]) => seconds > 0 && seconds % scale === 0);
  if (!found) return seconds === 0 ? { amount: 0, unit: "minutes" } : undefined;
  return { amount: seconds / found[1], unit: found[0] };
}
export function reminderOffset(amount: number, unit: ReminderUnit): string {
  const whole = Math.max(0, Math.floor(amount) || 0);
  if (!whole) return "PT0M";
  // xsd:duration has no weeks.
  if (unit === "weeks") return `-P${whole * 7}D`;
  return unit === "days" ? `-P${whole}D` : `-PT${whole}${unit === "hours" ? "H" : "M"}`;
}

/** The collapsed options in one line: "New York time · Weekly on Mon · 2 reminders". */
export function optionsSummary(
  event: Pick<CalendarEvent, "timeZone"> & { reminders?: Reminder[] | undefined },
  repeats: string,
  reminder: (reminder: Reminder) => string,
): string {
  const reminders = event.reminders ?? [];
  const [only] = reminders;
  return [
    event.timeZone
      ? `${(event.timeZone.split("/").at(-1) as string).replaceAll("_", " ")} time`
      : "",
    repeats,
    !only
      ? "No reminders"
      : reminders.length === 1
        ? `Reminder ${reminder(only).replace(/^At/, "at")}`
        : `${reminders.length} reminders`,
  ]
    .filter(Boolean)
    .join(" · ");
}
