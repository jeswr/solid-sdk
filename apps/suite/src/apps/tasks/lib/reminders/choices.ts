// AUTHORED-BY Claude Opus 5.6
import { formatTime, readerLocale } from "../format/locale";
import { offsetMilliseconds, type Reminder } from "../model/reminders";
import { reminderDue } from "./scheduler";

export interface ReminderChoice {
  offset: string;
  label: string;
}
interface Due {
  due?: Date | undefined;
  allDay?: string | undefined;
}

const TIMED: Readonly<Record<string, string>> = {
  PT0S: "At due time",
  "-PT30M": "30 minutes before",
  "-PT1H": "1 hour before",
  "-P1D": "1 day before",
};
/** An all-day task is due from midnight, so its reminders are set for the morning instead. */
const ON_THE_DAY = "PT9H";
const DAY_BEFORE = "-PT15H";
const TO_ALL_DAY: Readonly<Record<string, string>> = {
  PT0S: ON_THE_DAY,
  "-PT30M": ON_THE_DAY,
  "-PT1H": ON_THE_DAY,
  "-P1D": DAY_BEFORE,
};
const TO_TIMED: Readonly<Record<string, string>> = { [ON_THE_DAY]: "PT0S", [DAY_BEFORE]: "-P1D" };

/** What a reminder says it will do. An all-day task's names the moment, never an hour count. */
export function reminderLabel(reminder: Reminder, task: Due, locale = readerLocale()): string {
  if (reminder.time)
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      reminder.time,
    );
  const offset = reminder.offset as string;
  if (!task.allDay) return TIMED[offset] ?? durationLabel(offset);
  const start = reminderDue({ ...task, url: "", title: "", reminders: [], state: "open" }) as Date;
  const at = new Date(start.getTime() + offsetMilliseconds(offset));
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(start) - day(at)) / 86400000;
  const time = formatTime(at, locale);
  if (days === 0) return `On the day at ${time}`;
  if (days === 1) return `The day before at ${time}`;
  return `${Math.abs(days)} days ${days > 0 ? "before" : "after"} at ${time}`;
}

function durationLabel(offset: string): string {
  const total = offsetMilliseconds(offset) / 60000;
  const minutes = Math.abs(total);
  const [amount, unit] =
    minutes % 1440 === 0
      ? [minutes / 1440, "day"]
      : minutes % 60 === 0
        ? [minutes / 60, "hour"]
        : [minutes, "minute"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"} ${total < 0 ? "before" : "after"}`;
}

/** The reminders offered for a task, worded for whether it has a time. */
export function reminderChoices(task: Due, locale = readerLocale()): ReminderChoice[] {
  const offsets = task.allDay ? [ON_THE_DAY, DAY_BEFORE] : Object.keys(TIMED);
  return offsets.map((offset) => ({ offset, label: reminderLabel({ offset }, task, locale) }));
}

/** Carry the offered reminders over when a task gains or loses its time, without repeats. */
export function fitReminders(reminders: readonly Reminder[], allDay: boolean): Reminder[] {
  const names = allDay ? TO_ALL_DAY : TO_TIMED;
  const seen = new Set<string>();
  return reminders.flatMap((reminder) => {
    if (reminder.time) return [reminder];
    const offset = names[reminder.offset as string];
    const next = offset ? { offset } : reminder;
    if (seen.has(next.offset as string)) return [];
    seen.add(next.offset as string);
    return [next];
  });
}
