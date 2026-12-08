// AUTHORED-BY Claude Opus 5.5
import { type CalendarDate, type CalendarEvent, fromWallClock, wallClock } from "../lib/model";
import { secondaryZoneDisplay } from "../lib/tz";

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * The editor's date-time fields show and accept wall-clock time in the event's zone. The
 * field holds an instant whose browser-local reading is that wall clock. Dates (all-day)
 * and events without a zone pass through unchanged.
 */
export function zoneFieldDate<T extends CalendarDate | undefined>(date: T, zone?: string): T {
  if (!(date instanceof Date) || !zone) return date;
  const wall = wallClock(date, zone);
  return new Date(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate(),
    wall.getUTCHours(),
    wall.getUTCMinutes(),
    wall.getUTCSeconds(),
  ) as T;
}

/** The error for a typed time that a clock change skips in the event's zone. */
export const SKIPPED_TIME =
  "That time is skipped by a clock change in the event's time zone. Choose another time.";

/** Read a field's wall-clock time in the event's zone; throws `SKIPPED_TIME` in a DST gap. */
export function zoneInstant<T extends CalendarDate | undefined>(field: T, zone?: string): T {
  if (!(field instanceof Date) || !zone) return field;
  const wall = new Date(
    Date.UTC(
      field.getFullYear(),
      field.getMonth(),
      field.getDate(),
      field.getHours(),
      field.getMinutes(),
      field.getSeconds(),
    ),
  );
  try {
    return fromWallClock(wall, zone) as T;
  } catch {
    throw new Error(SKIPPED_TIME);
  }
}

/**
 * Read a field on save, keeping the stored instant when neither the field nor the zone
 * changed. The field holds the wall clock as a browser-local instant, so a wall time inside
 * the browser's own clock-change gap comes back an hour later: opening and saving such an
 * event untouched must not move it (review N2).
 */
export function editedInstant<T extends CalendarDate | undefined>(
  field: T,
  zone: string | undefined,
  original: CalendarDate | undefined,
  originalZone: string | undefined,
): T {
  if (
    field instanceof Date &&
    original instanceof Date &&
    zone === originalZone &&
    +field === +zoneFieldDate(original, zone)
  )
    return original as T;
  return zoneInstant(field, zone);
}

/** The zones the runtime knows, plus the local and current ones, sorted and unique. */
export function zoneChoices(
  current: string | undefined,
  supported: readonly string[] = (
    Intl as { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf?.("timeZone") ?? [],
): string[] {
  const zones = new Set([...supported, localZone()]);
  if (current) zones.add(current);
  return [...zones].sort();
}

/** "America/New_York" -> "New York (America)"; single-part zones stay as they are. */
export function zoneLabel(zone: string): string {
  const parts = zone.split("/");
  if (parts.length === 1) return zone;
  const city = (parts.at(-1) as string).replaceAll("_", " ");
  return `${city} (${parts.slice(0, -1).join(" / ").replaceAll("_", " ")})`;
}

function differenceText(minutes: number): string {
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  const amount = [hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "", rest ? `${rest} min` : ""]
    .filter(Boolean)
    .join(" ");
  return `${amount} ${minutes > 0 ? "ahead" : "behind"}`;
}

const wallFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * The event's own clock time, when its time zone differs from the viewer's at that moment:
 * "Tue 3 Dec, 18:00–19:00 New York time (5 hours behind)". All-day events, events without
 * a zone, equal offsets and instants outside the supported range return undefined.
 */
export function eventZoneTime(event: CalendarEvent, viewerZone: string): string | undefined {
  if (!event.timeZone || !(event.start instanceof Date)) return undefined;
  try {
    const start = secondaryZoneDisplay(+event.start, viewerZone, event.timeZone);
    if (start.differenceMinutes === 0) return undefined;
    const begin = Date.parse(`${start.wallTime}Z`);
    let text = wallFormat.format(begin);
    if (event.end instanceof Date) {
      const end = secondaryZoneDisplay(+event.end, viewerZone, event.timeZone).wallTime;
      const endAt = Date.parse(`${end}Z`);
      const sameDay = end.slice(0, 10) === start.wallTime.slice(0, 10);
      text += `–${(sameDay ? timeFormat : wallFormat).format(endAt)}`;
    }
    const city = (event.timeZone.split("/").at(-1) as string).replaceAll("_", " ");
    return `${text} ${city} time (${differenceText(start.differenceMinutes)})`;
  } catch {
    return undefined;
  }
}
