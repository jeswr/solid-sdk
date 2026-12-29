// AUTHORED-BY Claude Opus 5.5
import { dateLocale } from "@/lib/dates";
import { instantToWallClock, secondaryZoneDisplay } from "../lib/tz";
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
  /** "05:00" on the second zone's clock; "" for an hour line the viewer's clock skips. */
  time: string;
  /** The second zone's date relative to the grid's day: -1, 0 or +1. */
  dayOffset: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function utcWall(day: string, hour = 0): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, date, hour);
}

/**
 * The instant at which `zone`'s clock reads `hour`:00 on `day`: the earlier one when the clock
 * goes back and the hour repeats, and undefined when the clock skips that hour.
 */
function instantAt(day: string, hour: number, zone: string): number | undefined {
  const wall = utcWall(day, hour);
  const target = new Date(wall).toISOString().slice(0, 19);
  const found = [wall - DAY, wall + DAY]
    .map((probe) => wall - instantToWallClock(probe, zone).offsetMinutes * 60_000)
    .filter((candidate) => instantToWallClock(candidate, zone).wallTime === target);
  return found.length ? Math.min(...found) : undefined;
}

/** About when `day` starts on `zone`'s clock (exact except within an hour of a change). */
function dayStart(day: string, zone: string): number {
  const wall = utcWall(day);
  return wall - instantToWallClock(wall, zone).offsetMinutes * 60_000;
}

/**
 * The second zone's clock at each of the grid's 24 hour lines on `day`, a civil date on the
 * viewer's clock, as the grid is. Each line is converted at its own instant, so a clock change
 * in either zone during the day shows where it happens; a line the viewer's clock skips has no
 * time. Undefined when no second zone is set, when it equals the viewer's zone, or when the
 * runtime cannot convert.
 */
export function secondZoneHours(
  day: string,
  zone: string,
  viewerZone: string = localZone(),
): SecondZoneHour[] | undefined {
  if (!zone || zone === viewerZone) return undefined;
  try {
    return Array.from({ length: 24 }, (_, hour) => {
      const instant = instantAt(day, hour, viewerZone);
      if (instant === undefined) return { time: "", dayOffset: 0 };
      const shown = secondaryZoneDisplay(instant, viewerZone, zone);
      return { time: shown.wallTime.slice(11, 16), dayOffset: shown.dayOffset };
    });
  } catch {
    return undefined;
  }
}

/** A zone's place name for plain sentences: "New York", "London", "UTC". */
export function zoneCity(zone: string): string {
  return (zone.split("/").at(-1) as string).replaceAll("_", " ");
}

const dayName = () =>
  new Intl.DateTimeFormat(dateLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export interface SecondZoneColumn {
  /** The second zone's clock at each hour line of `shown`. */
  hours: SecondZoneHour[];
  /** Short names of the second zone and the viewer's, at midday on `shown`. */
  names: [string, string];
  /** A full description for screen readers: both zones, and any clock change. */
  label: string;
  /** Present when either clock changes on a visible day: the full sentence. */
  note?: string;
  /** The same, briefly, for the narrow column header. */
  short?: string;
}

/**
 * The second time-zone column for a grid showing `days`. The column follows the selected day
 * `shown` (one of `days`). When either zone changes its clocks on a visible day, the gap
 * between the zones is not the same all week, so the result names each change.
 */
export function secondZoneColumn(
  days: string[],
  shown: string,
  zone: string,
  viewerZone: string = localZone(),
): SecondZoneColumn | undefined {
  const hours = secondZoneHours(shown, zone, viewerZone);
  if (!hours) return undefined;
  try {
    const midday = new Date(dayStart(shown, viewerZone) + 12 * HOUR);
    const names: [string, string] = [
      zoneShortName(zone, midday),
      zoneShortName(viewerZone, midday),
    ];
    const offsets = (day: string) => {
      const at = dayStart(day, viewerZone);
      return [zone, viewerZone].map((z) => instantToWallClock(at, z).offsetMinutes) as [
        number,
        number,
      ];
    };
    const changes: { zone: string; day: string }[] = [];
    for (const day of days) {
      const [secondBefore, viewerBefore] = offsets(day);
      const [secondAfter, viewerAfter] = offsets(
        new Date(utcWall(day) + DAY).toISOString().slice(0, 10),
      );
      // Both clocks moving together leaves the gap, and the column, unchanged.
      if (secondAfter - viewerAfter === secondBefore - viewerBefore) continue;
      if (secondAfter !== secondBefore) changes.push({ zone, day });
      if (viewerAfter !== viewerBefore) changes.push({ zone: viewerZone, day });
    }
    let label = `Times in ${zoneCity(zone)} (${names[0]}) and ${zoneCity(viewerZone)} (${names[1]})`;
    if (!changes.length) return { hours, names, label };
    const when = (day: string) => dayName().format(utcWall(day));
    let note = changes
      .map((change) => `${zoneCity(change.zone)} changes its clocks on ${when(change.day)}`)
      .join(". ");
    if (days.length > 1)
      note += `. The ${zoneCity(zone)} times beside the grid are for ${when(shown)}`;
    label += `. ${note}`;
    const short = `Clocks change ${[...new Set(changes.map((change) => when(change.day)))].join(", ")}`;
    return { hours, names, label, note: `${note}.`, short };
  } catch {
    return undefined;
  }
}

/** A short name for a zone at an instant: "GMT", "BST", "GMT-5", "GMT+5:30". */
export function zoneShortName(zone: string, at: Date): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(at)
    .find((part) => part.type === "timeZoneName")?.value as string;
  // Some browsers write London's winter time as "GMT+0".
  return name.replace(/^GMT[+-]0$/, "GMT");
}
