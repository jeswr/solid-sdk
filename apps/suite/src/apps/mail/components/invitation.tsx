// AUTHORED-BY Claude Opus 5.6
"use client";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { type CalendarEvent, importICal } from "@/apps/calendar/lib/model";
import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";
import { addDays } from "@/apps/calendar/state/view";
import { formatDateTime, formatDay, formatDays, formatTime } from "@/lib/dates";
import type { AttachmentView } from "../lib/client";
import { useMail } from "../state/mail-context";
import { MailText } from "./mail-text";

/** The first event of an invitation; undefined for an answer to one, or one that was called off. */
export function invitedEvent(text: string): CalendarEvent | undefined {
  if (/^METHOD:(?!REQUEST|PUBLISH)/im.test(text)) return undefined;
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return importICal(text, timeZone).events[0];
}
/** "24 Dec 2026, 14:00 – 15:00", or the days of an event without times. */
export function eventTime({ start, end }: CalendarEvent): string {
  if (typeof start === "string") {
    const last = typeof end === "string" ? addDays(end, -1) : start;
    return last > start ? formatDays(start, last) : formatDay(start);
  }
  if (!(end instanceof Date)) return formatDateTime(start);
  const sameDay = start.toDateString() === end.toDateString();
  return `${formatDateTime(start)} – ${sameDay ? formatTime(end) : formatDateTime(end)}`;
}
function entryOf(event: CalendarEvent, attachment: AttachmentView): CalendarEntry {
  const { name, start, end, location, description, uid } = event;
  return {
    // The same invitation sent again brings the earlier event up to date.
    source: uid ? `mail:${uid}` : attachment.url,
    name,
    start,
    end: typeof end === "string" ? addDays(end, -1) : end,
    location,
    description,
  };
}

/** What a calendar file in a message invites to. The file itself stays among the attachments. */
export function Invitation({ attachment }: { attachment: AttachmentView }) {
  const { client, session } = useMail();
  const [event, setEvent] = useState<CalendarEvent>();
  useEffect(() => {
    let live = true;
    client
      .binaryFetch(attachment.url)
      .then(async (response) => (response.ok ? invitedEvent(await response.text()) : undefined))
      .then(
        (found) => live && setEvent(found),
        () => {
          // It is still there to download.
        },
      );
    return () => {
      live = false;
    };
  }, [attachment.url, client]);
  if (!event) return null;
  return (
    <section className="mail-invitation" aria-label="Invitation">
      <CalendarDays size={20} aria-hidden="true" />
      <div>
        <p>
          <strong dir="auto">{event.name.trim() || "Untitled event"}</strong>
        </p>
        <p>{eventTime(event)}</p>
        {event.location && (
          <p>
            <MailText text={event.location} />
          </p>
        )}
        {event.recurrence ? (
          <p className="mail-muted">
            This event repeats. To add all of it, import the file in Calendar.
          </p>
        ) : (
          <AddToCalendar
            session={session}
            entries={[entryOf(event, attachment)]}
            label="Add to Calendar"
          />
        )}
      </div>
    </section>
  );
}
