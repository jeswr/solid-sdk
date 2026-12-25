// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { exportICal } from "@/apps/calendar/lib/ics";
import { instantToWallClock } from "@/apps/calendar/lib/tz";

/** Weekdays as a calendar file names them, in the order of `Date.getDay()`. */
export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Shown on a lock screen, so it says nothing of what is in the journal. */
const TITLE = "Write in your journal";
const QUARTER = 15 * 60_000;
const DAY = 86_400_000;

/** A clock time in no particular zone: a calendar keeps it at that time all year. */
const local = (wall: number) => new Date(wall).toISOString().slice(0, 19);

/**
 * A repeating reminder to write, as a calendar file with an alarm. The calendar of a phone or
 * computer reminds with the suite closed, which a page can't.
 */
export function writingReminderFile({
  time,
  days,
  now,
  timeZone,
  address,
}: {
  /** The clock time, "HH:MM". */
  time: string;
  days: ReadonlySet<Weekday>;
  now: Date;
  timeZone: string;
  /** Where the journal opens. */
  address: string;
}): string {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RangeError("Expected a time as HH:MM");
  if (!days.size) throw new RangeError("Expected at least one day");
  const second = Math.floor(now.getTime() / 1000) * 1000;
  const { wallTime } = instantToWallClock(second, timeZone);
  // Clock times are counted as if they were UTC, where every day is 24 hours long.
  let start = Date.parse(`${wallTime.slice(0, 10)}T${time}:00Z`);
  if (start <= Date.parse(`${wallTime}Z`)) start += DAY;
  while (!days.has(WEEKDAYS[new Date(start).getUTCDay()] as Weekday)) start += DAY;
  return exportICal({
    events: [
      {
        // One series per journal, including after a change of days or time. Keep the person's
        // account and journal contents out of the file. DTSTAMP identifies the latest export.
        uid: `${address}#writing-reminder`,
        dtstamp: `${local(second)}Z`,
        name: TITLE,
        description: address,
        start: local(start),
        end: local(start + QUARTER),
        recurrence:
          days.size === WEEKDAYS.length
            ? { frequency: "DAILY" }
            : { frequency: "WEEKLY", byDay: WEEKDAYS.filter((day) => days.has(day)) },
        reminders: [{ action: "DISPLAY", triggerOffset: "PT0S", description: TITLE }],
      },
    ],
  });
}
