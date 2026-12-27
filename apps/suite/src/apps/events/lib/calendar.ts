// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  dayKey,
  type EventDate,
  entities,
  eventDates,
  hasClockGap,
  type Invitation,
  lastDate,
  nextDate,
  repeatOf,
} from "@jeswr/solid-events";
import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";

/** The whole rule is copied even when the guest has picked just one meeting. */
export const calendarBlock = (event: Invitation) =>
  hasClockGap(event)
    ? "A clock change would give Calendar different dates. Add the dates by hand."
    : undefined;

/** Events moves a missing local time forward. Calendar skips it under the iCalendar rule. */
export function calendarSkips(event: Invitation, date?: EventDate): boolean {
  if (!date || date.skipped || !repeatOf(event)) return false;
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: event.timeZone, timeStyle: "medium" });
  return clock.format(date.start) !== clock.format(event.startDate);
}

/** Open an active meeting, or the series itself if the selected time isn't in Calendar. */
export function calendarDate(event: Invitation, picked?: EventDate): Date | undefined {
  const date = picked?.skipped ? (nextDate(event) ?? lastDate(event)) : picked;
  return calendarSkips(event, date) ? undefined : date?.start;
}

/** An event as an entry in a calendar, own or as a file. */
export function calendarEntry(event: Invitation): CalendarEntry {
  const repeats = repeatOf(event) ? event.repeats : undefined;
  const unavailable = calendarBlock(event);
  const only = new Set(event.skippedDates?.map(dayKey));
  return {
    source: entities.Event.subject(event.url),
    name: event.name,
    start: event.startDate,
    end: event.endDate,
    location: [event.location, event.address].filter(Boolean).join(", ") || event.onlineUrl,
    description: event.description,
    repeats,
    ...(unavailable && { unavailable }),
    ...(repeats && {
      timeZone: event.timeZone,
      // An EXDATE names the original start, even after the clocks change. Use the
      // schedule's order so the same set always gives the same calendar offer.
      exceptDate: eventDates(event, { only, skipped: true }).map(({ start }) => start),
    }),
  };
}
