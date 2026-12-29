// AUTHORED-BY Claude Opus 5.5
import type { CalendarEvent } from "../lib/model";
import { useStoredSetting } from "./stored-setting";

/** Offsets offered as the account's default reminder; "" means no default. */
export const DEFAULT_REMINDER_CHOICES = [
  ["", "None"],
  ["PT0M", "At start"],
  ["-PT5M", "5 minutes before"],
  ["-PT10M", "10 minutes before"],
  ["-PT30M", "30 minutes before"],
  ["-PT1H", "1 hour before"],
  ["-P1D", "1 day before"],
] as const;

export function defaultReminderKey(webId: string): string {
  return `suite:calendar:default-reminder:${webId}`;
}

/** Only a listed offset is accepted; anything else (or nothing) means no default. */
export function parseDefaultReminder(raw: string | null): string {
  return DEFAULT_REMINDER_CHOICES.some(([value]) => value === raw) ? (raw as string) : "";
}

/** A new event without a reminder list gets the default; an explicit empty list is kept. */
export function withDefaultReminder(event: CalendarEvent, offset: string): CalendarEvent {
  if (!offset || event.reminders !== undefined) return event;
  return { ...event, reminders: [{ triggerOffset: offset }] };
}

/** The account's default reminder offset, shared by every component and browser tab. */
export function useDefaultReminder(webId: string): [string, (offset: string) => void] {
  return useStoredSetting(defaultReminderKey(webId), parseDefaultReminder);
}
