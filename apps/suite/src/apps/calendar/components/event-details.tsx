// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { Copy, MapPin, Pencil, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { plainTextLinks } from "@/lib/plain-text-links";
import { useCalendarState } from "../state/calendar-context";
import { editorHref, type SeriesMode } from "../state/editing";
import { entrySource } from "../state/selection";
import { calendarHref, eventDateRange, recurrenceSummary, reminderSummary } from "../state/view";
import { useCalendarNavigation } from "./calendar-app";
import { useEventActions } from "./event-actions";
import { EventZoneLine } from "./event-time-zone";
import { SeriesScopeDialog } from "./series-scope-dialog";

/** A place opens on a map only when asked; a meeting address is a link already. */
function Location({ text }: { text: string }) {
  if (/https?:\/\//i.test(text)) return <p className="cal-description">{plainTextLinks(text)}</p>;
  const query = encodeURIComponent(text.replaceAll("\n", ", "));
  return (
    <p>
      <a
        className="cal-place"
        href={`https://www.openstreetmap.org/search?query=${query}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <MapPin size={16} aria-hidden="true" />
        {text}
        <span className="sr-only"> (opens OpenStreetMap)</span>
      </a>
    </p>
  );
}
export function EventDetails() {
  const { selected, closeEvent, session } = useCalendarState();
  const router = useRouter();
  const { date, view } = useCalendarNavigation();
  const actions = useEventActions();
  const close = useRef<HTMLButtonElement>(null);
  const [scope, setScope] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    close.current?.focus();
  }, []);
  if (!selected) return null;
  const event = selected.data;
  const { imported } = selected.calendar;
  const back = calendarHref(view, date);
  const source = entrySource(event.uid, session.storageUrl);
  const remove = async (mode: SeriesMode) => {
    setScope(false);
    setBusy(true);
    if (await actions.remove(selected, mode)) closeEvent();
    setBusy(false);
  };
  return (
    <div className="cal-details">
      <header>
        <h2>{event.name}</h2>
        <IconButton ref={close} variant="ghost" label="Close event details" onClick={closeEvent}>
          <X size={20} aria-hidden="true" />
        </IconButton>
      </header>
      <p>{eventDateRange(event)}</p>
      <EventZoneLine event={event} />
      {event.recurrence && <p>{recurrenceSummary(event.recurrence)}</p>}
      <p className="cal-calendar-name">
        <span className="cal-swatch" style={{ backgroundColor: selected.calendar.colour }} />
        {selected.calendar.title}
      </p>
      {event.location && (
        <>
          <h3>Location</h3>
          <Location text={event.location} />
        </>
      )}
      {event.description && (
        <>
          <h3>Description</h3>
          <p className="cal-description">{plainTextLinks(event.description)}</p>
        </>
      )}
      {source && (
        <p>
          <Link href={source.href}>Open {source.label}</Link>
        </p>
      )}
      <h3>Reminders</h3>
      {event.reminders?.length ? (
        <ul aria-label="Reminders">
          {event.reminders.map((reminder, index) => (
            <li key={String(index)}>{reminderSummary(reminder)}</li>
          ))}
        </ul>
      ) : (
        <p>No reminders</p>
      )}
      {imported && (
        <p className="cal-muted">
          Imported from Google. Change it there and import again, or duplicate it into a calendar of
          your own.
        </p>
      )}
      <div className="cal-details-actions">
        {!imported && (
          <Button
            onClick={() => {
              closeEvent();
              router.push(editorHref(selected.url, event.start, back));
            }}
          >
            <Pencil size={16} aria-hidden="true" />
            Edit
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            closeEvent();
            actions.duplicate(selected, back);
          }}
        >
          <Copy size={16} aria-hidden="true" />
          Duplicate
        </Button>
        {!imported && (
          <Button
            variant="ghost"
            className="cal-delete"
            disabled={busy}
            onClick={() => {
              if (event.recurrence) setScope(true);
              else void remove("all");
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
            Delete
          </Button>
        )}
      </div>
      <SeriesScopeDialog
        action={scope ? "delete" : undefined}
        onChoose={(mode) => void remove(mode)}
        onCancel={() => setScope(false)}
      />
    </div>
  );
}
