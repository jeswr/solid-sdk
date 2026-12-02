// AUTHORED-BY Claude Opus 5.5
import type { CalendarEvent } from "../lib/model";
import { secondaryZoneDisplay } from "../lib/tz";

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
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
