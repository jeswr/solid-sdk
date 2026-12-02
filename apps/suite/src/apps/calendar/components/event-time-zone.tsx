// AUTHORED-BY Claude Opus 5.5
"use client";
import { useMemo } from "react";
import type { CalendarEvent } from "../lib/model";
import { eventZoneTime, localZone, zoneChoices, zoneLabel } from "../state/time-zone";

/** Editor field: the zone whose clock the event (and its repeats) follows. */
export function EventTimeZoneField({
  event,
  onChange,
}: {
  event: CalendarEvent;
  onChange: (zone: string | undefined) => void;
}) {
  const zones = useMemo(() => zoneChoices(event.timeZone), [event.timeZone]);
  const local = localZone();
  const preview = eventZoneTime(event, local);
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
