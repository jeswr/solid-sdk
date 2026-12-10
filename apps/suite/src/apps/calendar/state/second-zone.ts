// AUTHORED-BY Claude Opus 5.5
import { secondaryZoneDisplay } from "../lib/tz";
import { useStoredSetting } from "./stored-setting";
import { localZone } from "./time-zone";

export function secondZoneKey(webId: string): string {
  return `suite:calendar:second-zone:${webId}`;
}

/** A zone the runtime knows; anything else (or nothing) means no second column. */
export function parseSecondZone(raw: string | null): string {
  if (!raw) return "";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: raw });
    return raw;
  } catch {
    return "";
  }
}

/** The second time zone shown beside the week and day grids; "" means none. */
export function useSecondZone(webId: string): [string, (zone: string) => void] {
  return useStoredSetting(secondZoneKey(webId), parseSecondZone);
}

export interface SecondZoneHour {
  /** "05:00" on the second zone's clock. */
  time: string;
  /** The second zone's date relative to the grid's day: -1, 0 or +1. */
  dayOffset: number;
}

/**
 * The second zone's clock at each of the grid's 24 hour lines on `day` (a civil date, read in
 * the viewer's zone as the grid is). Undefined when no second zone is set, when it equals the
 * viewer's zone, or when the runtime cannot convert.
 */
export function secondZoneHours(
  day: string,
  zone: string,
  viewerZone: string = localZone(),
): SecondZoneHour[] | undefined {
  if (!zone || zone === viewerZone) return undefined;
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  try {
    return Array.from({ length: 24 }, (_, hour) => {
      const shown = secondaryZoneDisplay(+new Date(year, month - 1, date, hour), viewerZone, zone);
      return { time: shown.wallTime.slice(11, 16), dayOffset: shown.dayOffset };
    });
  } catch {
    return undefined;
  }
}

/** A short name for a zone at an instant: "GMT", "BST", "GMT-5", "GMT+5:30". */
export function zoneShortName(zone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(at)
    .find((part) => part.type === "timeZoneName")?.value as string;
}
