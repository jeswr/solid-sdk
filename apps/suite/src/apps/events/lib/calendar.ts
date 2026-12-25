// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { dayKey, entities, eventDates, type Invitation, repeatOf } from "@jeswr/solid-events";
import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";

/** An event as an entry in a calendar, own or as a file. */
export function calendarEntry(event: Invitation): CalendarEntry {
  const repeats = repeatOf(event) ? event.repeats : undefined;
  const only = new Set(event.skippedDates?.map(dayKey));
  return {
    source: entities.Event.subject(event.url),
    name: event.name,
    start: event.startDate,
    end: event.endDate,
    location: [event.location, event.address].filter(Boolean).join(", ") || event.onlineUrl,
    description: event.description,
    repeats,
    ...(repeats && {
      timeZone: event.timeZone,
      // An EXDATE names the original start, even after the clocks change. Use the
      // schedule's order so the same set always gives the same calendar offer.
      exceptDate: eventDates(event, { only, skipped: true }).map(({ start }) => start),
    }),
  };
}
