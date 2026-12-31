// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  CalendarTimeError,
  instantToWallClock,
  wallClockToInstant,
} from "../../../calendar/lib/tz";
import type { DoseWindow, DueDose, MedicationSchedule } from "./types";
import {
  DAY,
  dateDay,
  MedicationError,
  type ScheduleBounds,
  validateSchedule,
  validateWindow,
} from "./validation";

export function wallAt(at: number, timeZone: string): string {
  try {
    return instantToWallClock(at, timeZone).wallTime;
  } catch {
    throw new MedicationError("invalid-zoned-time");
  }
}

const wallEpoch = (at: number, timeZone: string) => Date.parse(`${wallAt(at, timeZone)}Z`);

/**
 * The one instant a dose due at this clock time falls on. A time the clocks repeat is its first
 * occurrence; a time they skip is the first moment after the gap. A dose is never dropped.
 */
function resolveDue(wall: string, timeZone: string): number {
  try {
    return wallClockToInstant(wall, timeZone, "earlier");
  } catch (error) {
    if (!(error instanceof CalendarTimeError && error.code === "nonexistent-time")) throw error;
  }
  // No offset is more than 14 hours, so the end of the gap lies between these two (in seconds).
  const wanted = Date.parse(`${wall}Z`);
  let before = wanted / 1000 - 14 * 3600;
  let after = wanted / 1000 + 14 * 3600;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (wallEpoch(middle * 1000, timeZone) < wanted) before = middle;
    else after = middle;
  }
  return after * 1000;
}

/** The most doses worked out in one call. */
export const MAX_DOSES = 1024;
/** One call's conservative work allowance and reusable inverse conversions. */
export class DoseConversions {
  private reserved = 0;
  private readonly converted = new Map<string, number>();

  constructor(private readonly timeZone: string) {}

  reserve(count: number): void {
    if (this.reserved + count > MAX_DOSES) throw new MedicationError("limit-exceeded");
    this.reserved += count;
  }

  dueAt(date: string, time: string): number {
    const wall = `${date}T${time}:00`;
    const cached = this.converted.get(wall);
    if (cached !== undefined) return cached;
    try {
      const at = resolveDue(wall, this.timeZone);
      this.converted.set(wall, at);
      return at;
    } catch {
      throw new MedicationError("invalid-zoned-time");
    }
  }
}

function eligible(
  schedule: MedicationSchedule,
  bounds: ScheduleBounds,
  day: number,
): schedule is Exclude<MedicationSchedule, { kind: "as-needed" }> {
  if (day < bounds.start || day > bounds.end) return false;
  switch (schedule.kind) {
    case "daily":
      return true;
    case "month-date":
      return new Date(day * DAY).getUTCDate() === Number(schedule.startDate.slice(8));
    case "weekdays":
      return schedule.weekdays.includes(((day + 3) % 7) + 1);
    case "interval":
      return (day - bounds.start) % schedule.everyDays === 0;
    case "as-needed":
      return false;
  }
}

/**
 * Start the current rule on a day of its original cycle. A different day
 * could change the weekday, the interval phase or the date of a monthly dose.
 * For a partial first day, use the first valid time with its actual offset.
 */
export function effectiveStart(schedule: MedicationSchedule, zone: string, from: number) {
  const bounds = validateSchedule(schedule);
  const day = wallAt(Math.floor(from / 1000) * 1000, zone).slice(0, 10);
  if (day < schedule.startDate) return schedule.startDate;
  if (schedule.kind === "as-needed") return day;
  const conversions = new DoseConversions(zone);
  for (let d = dateDay(day); d <= bounds.end; d++) {
    if (!eligible(schedule, bounds, d)) continue;
    const date = new Date(d * DAY).toISOString().slice(0, 10);
    const slots = schedule.times.map((time) => conversions.dueAt(date, time)).sort((a, b) => a - b);
    const first = slots.find((at) => at >= from);
    if (first === undefined) continue;
    if (first === slots[0]) return date;
    const { wallTime, offsetMinutes } = instantToWallClock(first, zone);
    const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, "0");
    const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, "0");
    return `${wallTime}${offsetMinutes < 0 ? "-" : "+"}${hours}:${minutes}`;
  }
  return undefined;
}

/** Validates a scheduled-dose reference, including clock changes and seconds. */
export function isDue(
  schedule: MedicationSchedule,
  bounds: ScheduleBounds,
  at: number,
  timeZone: string,
  conversions: DoseConversions,
): boolean {
  const wall = wallAt(at, timeZone);
  const day = dateDay(wall.slice(0, 10));
  const on = (day: number, time: string) =>
    eligible(schedule, bounds, day) &&
    schedule.times.includes(time) &&
    conversions.dueAt(new Date(day * DAY).toISOString().slice(0, 10), time) === at;
  if (wall.endsWith(":00") && on(day, wall.slice(11, 16))) return true;
  // The first moment after skipped clock time also stands for the times that were skipped.
  const local = Date.parse(`${wall}Z`);
  const previous = wallEpoch(at - 1000, timeZone);
  if (schedule.kind === "as-needed" || local - previous <= 1000) return false;
  const first = Math.floor(previous / DAY);
  return schedule.times.some((time) => {
    for (let skipped = first; skipped <= day; skipped++) if (on(skipped, time)) return true;
    return false;
  });
}

/**
 * Wall-clock recurrence in the supplied IANA zone; never adds elapsed 24h to a
 * previous dose. Clock changes resolve as in `resolveDue`. Check the conservative local-date envelope for all supported
 * offsets (±14h), including dates briefly visited by a midnight rollback. A caller
 * matching old logs can keep all slots on those dates until matching is complete.
 */
export function generateDueDoses(
  schedule: MedicationSchedule,
  window: DoseWindow,
  timeZone: string,
  scope: "window" | "schedule-days" = "window",
): DueDose[] {
  return prepareDueDoses(schedule, window, timeZone, new DoseConversions(timeZone))(scope);
}

/** Reserve all candidate slots before any inverse conversion in the call. */
export function prepareDueDoses(
  schedule: MedicationSchedule,
  window: DoseWindow,
  timeZone: string,
  conversions: DoseConversions,
): (scope?: "window" | "schedule-days") => DueDose[] {
  const bounds = validateSchedule(schedule);
  validateWindow(window);
  wallAt(window.start, timeZone);
  if (window.start === window.end) return () => [];
  wallAt(window.end - 1000, timeZone);
  const first = Math.floor((window.start - 14 * 3600_000) / DAY);
  const last = Math.floor((window.end - 1000 + 14 * 3600_000) / DAY);
  const slots: { date: string; time: string }[] = [];
  for (let day = first; day <= last; day++) {
    if (!eligible(schedule, bounds, day)) continue;
    const date = new Date(day * DAY).toISOString().slice(0, 10);
    for (const time of schedule.times) {
      conversions.reserve(1);
      slots.push({ date, time });
    }
  }
  return (scope) => {
    // Two slots inside one gap share an instant, which identifies a single dose.
    const due = new Set<number>();
    for (const { date, time } of slots) {
      const scheduledAt = conversions.dueAt(date, time);
      if (scope === "schedule-days" || (scheduledAt >= window.start && scheduledAt < window.end))
        due.add(scheduledAt);
    }
    return [...due]
      .sort((a, b) => a - b)
      .map((scheduledAt) => ({ scheduleId: schedule.id, scheduledAt }));
  };
}
