// AUTHORED-BY Claude Opus 5.6

import type { Photo } from "@jeswr/solid-photos";
import { dateLocale } from "@/lib/dates";

const pad = (value: number) => String(value).padStart(2, "0");

/** What a clock on this device's wall showed at an instant, as `YYYY-MM-DDTHH:mm:ss`. */
export function localClock(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
/**
 * When a photo was taken, as the time on the clock where it was taken. A camera records that
 * time without a zone and Photos stores it as if it were UTC, so it is read back unchanged.
 * Without one, the time that the photo was added is shown in this device's zone.
 */
export function takenAt(photo: Pick<Photo, "exif" | "created">): string | undefined {
  const stored = photo.exif.dateTimeOriginal;
  if (stored && !Number.isNaN(Date.parse(stored)))
    return new Date(stored).toISOString().slice(0, 19);
  if (photo.created && !Number.isNaN(Date.parse(photo.created)))
    return localClock(new Date(photo.created));
  return undefined;
}
export const UNDATED = "undated";
export function dayOf(photo: Pick<Photo, "exif" | "created">): string {
  return takenAt(photo)?.slice(0, 10) ?? UNDATED;
}

/**
 * Date headings in the language chosen in Settings. The formatters are made once for each set, because
 * making one costs far more than using it.
 */
export function dateLabels(now = new Date()) {
  const made = new Map<string, Intl.DateTimeFormat>();
  const format = (options: Intl.DateTimeFormatOptions, clock: string) => {
    const key = JSON.stringify(options);
    let formatter = made.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(dateLocale(), { ...options, timeZone: "UTC" });
      made.set(key, formatter);
    }
    return formatter.format(new Date(clock.length === 10 ? `${clock}T12:00:00Z` : `${clock}Z`));
  };
  const today = localClock(now).slice(0, 10);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  const yesterday = localClock(before).slice(0, 10);
  const thisYear = today.slice(0, 4);
  return {
    /** "Today", or a short day; the year is in the month heading. */
    day(key: string, short = false) {
      if (key === UNDATED) return "No date";
      if (key === today) return "Today";
      if (key === yesterday) return "Yesterday";
      return format(
        { ...(short ? {} : { weekday: "short" }), day: "numeric", month: "short" },
        key,
      );
    },
    fullDay(key: string) {
      return key === UNDATED
        ? "No date"
        : format({ weekday: "long", day: "numeric", month: "long", year: "numeric" }, key);
    },
    /** "November", or "October 2025" in another year. A joined run is "July – September". */
    months(newest: string, oldest = newest) {
      if (newest === UNDATED) return "No date";
      const year = newest.startsWith(thisYear) ? {} : { year: "numeric" as const };
      const last = format({ month: "long", ...year }, `${newest}-01`);
      return newest === oldest ? last : `${format({ month: "long" }, `${oldest}-01`)} – ${last}`;
    },
    month(key: string) {
      return key === UNDATED ? "No date" : format({ month: "long", year: "numeric" }, `${key}-01`);
    },
    moment(clock: string) {
      return format({ dateStyle: "full", timeStyle: "short" }, clock);
    },
    range(newest: string, oldest: string) {
      const style = { day: "numeric", month: "short", year: "numeric" } as const;
      return newest === oldest
        ? format(style, newest)
        : newest.slice(0, 4) === oldest.slice(0, 4)
          ? `${format({ day: "numeric", month: "short" }, oldest)} – ${format(style, newest)}`
          : `${format(style, oldest)} – ${format(style, newest)}`;
    },
  };
}
export type DateLabels = ReturnType<typeof dateLabels>;

/** Photos from this day in earlier years, newest first, by the years that have passed. */
export function onThisDay<T extends Pick<Photo, "exif" | "created">>(
  photos: readonly T[],
  now = new Date(),
): { years: number; photos: T[] }[] {
  const today = localClock(now).slice(0, 10);
  const found = new Map<number, T[]>();
  for (const photo of photos) {
    const day = photo.exif.dateTimeOriginal ? dayOf(photo) : UNDATED;
    const years = Number(today.slice(0, 4)) - Number(day.slice(0, 4));
    if (day.slice(4) !== today.slice(4) || !(years > 0)) continue;
    found.set(years, [...(found.get(years) ?? []), photo]);
  }
  return [...found].sort(([a], [b]) => a - b).map(([years, items]) => ({ years, photos: items }));
}
