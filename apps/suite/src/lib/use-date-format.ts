// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo, useSyncExternalStore } from "react";
import {
  dateLocale,
  formatAge,
  formatDateTime,
  formatDay,
  formatDays,
  formatTime,
  type Moment,
  type MomentOptions,
  subscribeDateLocale,
} from "./dates";

/**
 * Draws the component, and what it renders itself, again when the language or clock changes.
 * Each app's own context hook calls it, because its pages reach the app as `children` that React
 * does not draw again with the app's root.
 */
export function useDateRefresh(): void {
  useSyncExternalStore(subscribeDateLocale, dateLocale, () => undefined);
}

/** The formatters of `@/lib/dates`; the component renders again when the language or clock changes. */
export function useDateFormat() {
  // The server and the hydration render don't know the reader's settings: both write English.
  const locale = useSyncExternalStore(subscribeDateLocale, dateLocale, () => "en");
  return useMemo(
    () => ({
      locale,
      formatDay: (day: string | Date) => formatDay(day, locale),
      formatDays: (start: string, end: string) => formatDays(start, end, locale),
      formatTime: (at: Moment, options?: MomentOptions) => formatTime(at, { locale, ...options }),
      formatDateTime: (at: Moment, options?: MomentOptions) =>
        formatDateTime(at, { locale, ...options }),
      formatAge: (at: Moment, now?: Moment) => formatAge(at, now, locale),
    }),
    [locale],
  );
}
