// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { ArrowUpRight, Copy, MapPin, Navigation, Pencil, Trash2, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { appItemPage } from "@/lib/app-item";
import { emailSource } from "@/lib/calendar-mail";
import { plainTextLinks } from "@/lib/plain-text-links";
import { characterShortcutsEnabled } from "@/shell/lib/shortcut-settings";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useCalendarState } from "../state/calendar-context";
import { directionsTo } from "../state/directions";
import { editorHref, type SeriesMode } from "../state/editing";
import { guestInvitation } from "../state/guest-email";
import { guestInvitationDocument, hostedInvitation, invitationHref } from "../state/invitation";
import { INVITE, inviteHref, inviteNote } from "../state/invite";
import { entrySource } from "../state/selection";
import {
  calendarHref,
  eventDateRange,
  isReadOnly,
  recurrenceSummary,
  reminderSummary,
  remindsOf,
  sharedOwner,
} from "../state/view";
import { useCalendarNavigation } from "./calendar-app";
import { DeleteSharedEvent, NO_UNDO } from "./delete-shared-event";
import { useEventActions } from "./event-actions";
import { useCalendarEditing } from "./event-editor";
import { EventZoneLine } from "./event-time-zone";
import { InvitationTimePanel } from "./invitation-time";
import { SeriesScopeDialog } from "./series-scope-dialog";

/** A place opens on a map only when asked; a meeting address is a link already. */
function Location({ text }: { text: string }) {
  if (/https?:\/\//i.test(text))
    return (
      <p dir="auto" className="cal-description">
        {plainTextLinks(text)}
      </p>
    );
  const query = encodeURIComponent(text.replaceAll("\n", ", "));
  const ways = directionsTo(text);
  return (
    <>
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
      {ways.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="cal-directions">
              <Navigation size={16} aria-hidden="true" />
              Directions
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="cal-directions-menu">
            <DropdownMenuLabel>The one you choose is told this place.</DropdownMenuLabel>
            {ways.map(({ name, href }) => (
              <DropdownMenuItem key={name} asChild>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {name}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}
export function EventDetails() {
  const { selected, closeEvent, session, prefs } = useCalendarState();
  const router = useRouter();
  const { date, view } = useCalendarNavigation();
  const actions = useEventActions();
  const editing = useCalendarEditing();
  const close = useRef<HTMLButtonElement>(null);
  const [scope, setScope] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    close.current?.focus();
  }, []);
  const keys = useRef<{ edit?: () => void; remove?: () => void }>({});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      // A question or menu on top of the details, or a field being typed in, comes first.
      if (isShortcutLayerTarget(event.target, ".cal-details")) return;
      const run =
        event.key === "Delete" || event.key === "Backspace"
          ? keys.current.remove
          : event.key.toLowerCase() === "e" && characterShortcutsEnabled()
            ? keys.current.edit
            : undefined;
      if (!run) return;
      event.preventDefault();
      run();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  if (!selected) return null;
  const event = selected.data;
  const { imported, hosted, shared } = selected.calendar;
  const readOnly = isReadOnly(selected.calendar);
  const back = calendarHref(view, date);
  // Anyone who may change a shared calendar chooses what its events say they came from.
  const source = shared ? undefined : entrySource(event.uid, session.storageUrl);
  // The event itself, and not only the app it is from.
  const entry = { url: selected.url, uid: event.uid };
  const hosting = !shared && hostedInvitation(entry, session.storageUrl);
  const page = hosted
    ? appItemPage(selected.url, session.storageUrl)
    : hosting
      ? appItemPage(hosting, session.storageUrl)
      : undefined;
  const email = shared ? undefined : emailSource(event.description);
  const invitation = shared ? undefined : invitationHref(entry, session.storageUrl);
  const invitationUrl =
    invitation && !readOnly && guestInvitationDocument(entry, session.storageUrl);
  const guests = (!shared && editing?.guestsFor(selected.url)) || [];
  // Someone else's event isn't the person's to invite others to.
  const invite =
    invitation || guests.length
      ? undefined
      : inviteHref(event, selected.calendar, session.storageUrl, { url: selected.url, back });
  const remove = async (mode: SeriesMode) => {
    setScope(false);
    setAsking(false);
    setBusy(true);
    if (await actions.remove(selected, mode)) closeEvent();
    setBusy(false);
  };
  const edit = () => {
    closeEvent();
    router.push(editorHref(selected.url, event.start, back));
  };
  const askRemove = () => {
    if (event.recurrence) setScope(true);
    else if (shared) setAsking(true);
    else void remove("all");
  };
  keys.current = readOnly ? {} : { edit, ...(busy ? {} : { remove: askRemove }) };
  return (
    <div className="cal-details">
      <header>
        <h2 dir="auto">{event.name}</h2>
        <IconButton ref={close} variant="ghost" label="Close event details" onClick={closeEvent}>
          <X size={20} aria-hidden="true" />
        </IconButton>
      </header>
      <p>{eventDateRange(event)}</p>
      <EventZoneLine event={event} />
      {invitationUrl && (
        <InvitationTimePanel
          key={JSON.stringify([selected.url, selected.etag, invitationUrl])}
          item={selected}
          address={invitationUrl}
        />
      )}
      {event.recurrence && <p>{recurrenceSummary(event.recurrence)}</p>}
      <p className="cal-calendar-name">
        <span className="cal-swatch" style={{ backgroundColor: selected.calendar.colour }} />
        {selected.calendar.title}
      </p>
      {hosted && <p>You're hosting</p>}
      {shared && (
        <p className="cal-muted">
          Shared by {sharedOwner(shared)}
          {readOnly && ". You can view it, not change it"}
        </p>
      )}
      {event.location && (
        <>
          <h3>Location</h3>
          <Location text={event.location} />
        </>
      )}
      {event.description && (
        <>
          <h3>Description</h3>
          {email?.text !== "" && (
            <p dir="auto" className="cal-description">
              {plainTextLinks(email?.text ?? event.description)}
            </p>
          )}
          {email && (
            <p>
              <Link href={email.link} prefetch={false}>
                Open the email
              </Link>
            </p>
          )}
        </>
      )}
      {source && (
        <p>
          <Link href={page?.href ?? source.href}>Open {source.label}</Link>
        </p>
      )}
      {invitation && (
        <p>
          <Link href={invitation}>Open the invitation in Events</Link>
        </p>
      )}
      {hosting && (
        <p className="cal-muted">
          Removing this entry leaves the invitation open. Cancel the event in Events to tell your
          guests.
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
      {shared && Boolean(event.reminders?.length) && !remindsOf(prefs, selected.calendar) && (
        <p className="cal-muted">
          Reminders from this calendar are off for you. Turn them on in its menu.
        </p>
      )}
      {imported && (
        <p className="cal-muted">
          Imported from Google. Change it there and import again, or duplicate it into a calendar of
          your own.
        </p>
      )}
      {guests.length > 0 && (
        <Button asChild variant="outline">
          <a href={guestInvitation(event, guests)}>Email guests</a>
        </Button>
      )}
      {invite && (
        <div className="cal-invite">
          <Button variant="outline" size="sm" className="cal-tall" asChild>
            {/* What the event says is in the address: it is asked for only when chosen. */}
            <Link href={invite} prefetch={false}>
              <UserPlus size={16} aria-hidden="true" />
              {INVITE}
            </Link>
          </Button>
          <p className="cal-muted">
            {invite.startsWith("/calendar/") ? (
              "Add guests to this event and check the invitation before sending."
            ) : (
              <>Starts a separate event in Events. This one stays as it is. {inviteNote(event)}</>
            )}
          </p>
        </div>
      )}
      <div className="cal-details-actions">
        {!readOnly && (
          <Button onClick={edit}>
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
        {!readOnly && (
          <Button variant="ghost" className="cal-delete" disabled={busy} onClick={askRemove}>
            <Trash2 size={16} aria-hidden="true" />
            Delete
          </Button>
        )}
      </div>
      <SeriesScopeDialog
        action={scope ? "delete" : undefined}
        onChoose={(mode) => void remove(mode)}
        onCancel={() => setScope(false)}
        note={shared && NO_UNDO}
      />
      <DeleteSharedEvent
        open={asking}
        name={event.name}
        calendar={selected.calendar.title}
        onDelete={() => void remove("all")}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
