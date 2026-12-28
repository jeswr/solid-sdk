// AUTHORED-BY Claude Opus 5.6
import type { CalendarDate, CalendarEvent } from "../lib/model";
import { dateKey, eventDateRange, localDate } from "./view";

/** Where the keyboard goes on after an event was saved, deleted or closed. */
export interface ReturnPlace {
  start: CalendarDate;
  /** The event to look for; none when it has been deleted. */
  name?: string;
}
export const placeOf = (event: Pick<CalendarEvent, "name" | "start">, deleted = false) =>
  deleted ? { start: event.start } : { start: event.start, name: event.name };

/** What the view needs to show an event that was just saved, or to say where it is. */
export interface SavedEvent extends ReturnPlace {
  name: string;
  /** The calendar it was saved in. */
  calendar: string;
  /** Its day and time in words. */
  when: string;
  at: number;
  /** The person asked to see it, so the keyboard goes there too. */
  asked?: boolean;
  /** Where people can be invited to it; only for an event that was just made. */
  invite?: string;
  /** What of it the invitation leaves out. */
  inviteNote?: string;
}
/** An event that hasn't come up by then is no longer waited for: the person has moved on. */
const WAIT = 30_000;
export const savedEventOf = (
  event: CalendarEvent & { name: string },
  calendar: string,
  now = Date.now(),
): SavedEvent => ({
  start: event.start,
  name: event.name,
  calendar,
  when: eventDateRange(event),
  at: now,
});
/** Where a saved event is, as seen from the days on show and the calendars that are hidden. */
export function savedPlace(
  { start, calendar, at }: SavedEvent,
  range: { from: string; to: string },
  hidden: readonly string[],
  now = Date.now(),
): "gone" | "hidden" | "elsewhere" | "here" {
  if (now - at > WAIT) return "gone";
  if (hidden.includes(calendar)) return "hidden";
  const day = dateKey(start);
  return day >= range.from && day < range.to ? "here" : "elsewhere";
}

const instant = (start: CalendarDate) =>
  +(typeof start === "string" && start.length === 10 ? localDate(start) : new Date(start));
/** An event's button carries its occurrence id, whose second part is the start. */
const startOf = (button: HTMLElement) =>
  instant((JSON.parse(button.dataset.occurrence as string) as [string, string])[1]);

/** The event's own button, where it is drawn. */
export function findEvent(root: ParentNode, { start, name }: ReturnPlace): HTMLElement | undefined {
  const at = instant(start);
  return [...root.querySelectorAll<HTMLElement>("button[data-occurrence]")].find(
    (button) =>
      startOf(button) === at && button.getAttribute("aria-label")?.startsWith(`${name}, `),
  );
}

/**
 * The event itself; else its time or day in the grid; else, in a list, the event after it or the
 * last one. The event's name finds it, because saving part of a series gives it a new address.
 */
export function findReturnPlace(root: ParentNode, place: ReturnPlace): HTMLElement | undefined {
  const { start, name } = place;
  const same = name !== undefined && findEvent(root, place);
  if (same) return same;
  const at = instant(start);
  const buttons = [...root.querySelectorAll<HTMLElement>("button[data-occurrence]")];
  const day = dateKey(start);
  const minutes = typeof start === "string" ? 0 : start.getHours() * 60 + start.getMinutes();
  // The small month in the sidebar names its days in the same way, and is not meant.
  const cell = root.querySelector<HTMLElement>(
    typeof start === "string"
      ? `[data-all-day="${day}"], .cal-month-day[data-day="${day}"]`
      : `[data-slot="${day}:${Math.floor(minutes / 30)}"], .cal-month-day[data-day="${day}"]`,
  );
  if (cell) return cell;
  // Saved outside the days on show: the grid's own place, which is the day it is open at.
  const grid = root.querySelector<HTMLElement>(
    '.cal-slot[tabindex="0"], .cal-month-day[tabindex="0"]',
  );
  return grid ?? buttons.find((button) => startOf(button) >= at) ?? buttons.at(-1);
}
