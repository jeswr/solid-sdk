// AUTHORED-BY Codex GPT-6
import {
  EVENT_STATUS,
  type EventData,
  entities,
  lastDate,
  nextDate,
  onDate,
  repeatOf,
} from "@jeswr/solid-events";
import type { DatasetCore } from "@rdfjs/types";
import { period } from "./format";

/** Home and search also see ordinary calendar events, which have their own recurrence model. */
export function invitationData(subject: string, dataset: DatasetCore): EventData | undefined {
  if (!subject.endsWith("#it")) return undefined;
  return entities.Event.parse(subject.slice(0, -3), dataset);
}

/** One date for a summary. Don't count forward again from the projected start, or move the
 * exceptions with it. An entirely called-off series has no meeting to show. */
export function scheduledEvent(event: EventData, now = new Date()): EventData | undefined {
  if (event.eventStatus === EVENT_STATUS.cancelled) return undefined;
  if (!repeatOf(event)) return event;
  const date = nextDate(event, now) ?? lastDate(event);
  const { repeats: _rule, timeZone: _zone, skippedDates: _exceptions, ...once } = event;
  return date && onDate(once, date);
}

/** Search can keep the same pod document for days. Only the date in the index goes stale. */
export function meetingWords(event: EventData, now = new Date()) {
  const meeting = scheduledEvent(event, now);
  if (!meeting) return { text: "", through: Infinity };
  const end = +(meeting.endDate ?? meeting.startDate);
  return { text: period(meeting, now), through: event.repeats && end >= +now ? end : Infinity };
}
