// AUTHORED-BY Claude Opus 5.5
import { useStoredSetting } from "./stored-setting";
import { type CalendarView, isView } from "./view";

/**
 * The view `/calendar` opens. Kept per device rather than per account: the entry redirect
 * runs before the signed-in account is known.
 */
export const DEFAULT_VIEW_KEY = "suite:calendar:default-view";

export function parseDefaultView(raw: string | null): CalendarView {
  return raw && isView(raw) ? raw : "week";
}

export function useDefaultView(): [CalendarView, (view: string) => void] {
  return useStoredSetting(DEFAULT_VIEW_KEY, parseDefaultView);
}

/** The entry URL for a view, keeping a requested date. */
export function calendarEntryHref(view: CalendarView, date: string | null): string {
  return `/calendar/${view}${date ? `?d=${encodeURIComponent(date)}` : ""}`;
}
