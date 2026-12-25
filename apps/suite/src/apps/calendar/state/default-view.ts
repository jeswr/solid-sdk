// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { useCallback } from "react";
import { readStoredSetting, useStoredSetting, writeStoredSetting } from "./stored-setting";
import { type CalendarView, isView } from "./view";

/**
 * The view `/calendar` opens on this device: the entry redirect runs before the signed-in account
 * is known. It follows the account that Calendar was last open for (`openDefaultView`).
 */
export const DEFAULT_VIEW_KEY = "suite:calendar:default-view";
/** The view one account chose. */
export const accountViewKey = (webId: string) => `${DEFAULT_VIEW_KEY}:${webId}`;

export function parseDefaultView(raw: string | null): CalendarView {
  return raw && isView(raw) ? raw : "week";
}

/** Keeps an account's choice, and opens Calendar with it from now on. */
export function storeDefaultView(webId: string, view: string | undefined): void {
  const chosen = view && isView(view) ? view : undefined;
  writeStoredSetting(accountViewKey(webId), chosen);
  writeStoredSetting(DEFAULT_VIEW_KEY, chosen);
}
/** Calendar is open for this account: its choice, if it made one, is the device's. */
export function openDefaultView(webId: string): void {
  const chosen = readStoredSetting(accountViewKey(webId));
  if (chosen && chosen !== readStoredSetting(DEFAULT_VIEW_KEY))
    writeStoredSetting(DEFAULT_VIEW_KEY, parseDefaultView(chosen));
}

/** The view `/calendar` opens. */
export function useEntryView(): CalendarView {
  return useStoredSetting(DEFAULT_VIEW_KEY, parseDefaultView)[0];
}
export function useDefaultView(webId: string): [CalendarView, (view: string) => void] {
  const set = useCallback((view: string) => storeDefaultView(webId, view), [webId]);
  return [useEntryView(), set];
}

/** The entry URL for a view, keeping a requested date. */
export function calendarEntryHref(view: CalendarView, date: string | null): string {
  return `/calendar/${view}${date ? `?d=${encodeURIComponent(date)}` : ""}`;
}
