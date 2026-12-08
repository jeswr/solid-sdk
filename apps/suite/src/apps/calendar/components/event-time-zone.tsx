// AUTHORED-BY Claude Opus 5.5
"use client";
import { useMemo } from "react";
import type { CalendarDate, CalendarEvent } from "../lib/model";
import { eventZoneTime, localZone, zoneChoices, zoneInstant, zoneLabel } from "../state/time-zone";

/**
 * Editor field: the zone whose clock the event (and its repeats) follows. The start and end
 * fields are read in this zone, so picking a zone keeps the typed times and moves the event.
 */
export function EventTimeZoneField({
  event,
  start,
  end,
  onChange,
}: {
  event: CalendarEvent;
  /** The start and end fields, as typed (wall-clock time in the event's zone). */
  start: CalendarDate | undefined;
  end: CalendarDate | undefined;
  onChange: (zone: string | undefined) => void;
}) {
  const zones = useMemo(() => zoneChoices(event.timeZone), [event.timeZone]);
  const local = localZone();
  let preview: string | undefined;
  try {
    // The fields already show the event's clock, so the preview gives the viewer's own time.
    const begin = zoneInstant(start, event.timeZone);
    if (begin && event.timeZone)
      preview = eventZoneTime(
        { ...event, start: begin, end: zoneInstant(end, event.timeZone), timeZone: local },
        event.timeZone,
      );
  } catch (error) {
    preview = (error as Error).message;
  }
  return (
    <div className="cal-field">
      <label htmlFor="cal-event-zone">
        Time zone
        <select
          id="cal-event-zone"
          aria-label="Time zone"
          value={event.timeZone ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">Your time zone ({zoneLabel(local)})</option>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zoneLabel(zone)}
            </option>
          ))}
        </select>
      </label>
      {preview && <p role="status">{preview}</p>}
    </div>
  );
}

/** Event details line: the event's own clock time, shown only when it differs from yours. */
export function EventZoneLine({ event }: { event: CalendarEvent }) {
  const text = eventZoneTime(event, localZone());
  return text ? <p className="cal-zone-line">{text}</p> : null;
}
