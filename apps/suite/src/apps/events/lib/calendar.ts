// AUTHORED-BY Claude Opus 5.6
import { entities, type Invitation } from "@jeswr/solid-events";
import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";

/** An event as an entry in a calendar, own or as a file. */
export function calendarEntry(event: Invitation): CalendarEntry {
  return {
    source: entities.Event.subject(event.url),
    name: event.name,
    start: event.startDate,
    end: event.endDate,
    location: [event.location, event.address].filter(Boolean).join(", ") || event.onlineUrl,
    description: event.description,
  };
}
