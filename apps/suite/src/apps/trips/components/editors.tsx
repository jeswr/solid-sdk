// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  airports,
  type Reservation,
  type ReservationInput,
  reservationKinds,
  type Trip,
} from "@jeswr/solid-trips";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useLayoutEffect, useState } from "react";
import { zoneChoices, zoneLabel } from "@/apps/calendar/state/time-zone";
import { useDiscardQuestion } from "@/components/discard-question";
import { formatDays } from "@/lib/dates";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import {
  type BookingDraft,
  bookingOf,
  draftOf,
  KEPT,
  kindLabels,
  layouts,
  likelyZone,
  newDraft,
  type TextField,
  twoClocks,
  zoneCity,
} from "../lib/booking-form";
import { useTrips } from "../state/trips-context";
import { bookingInput } from "../state/trips-state";

/** Why the form stays open, with what was typed still in it. */
const refusals = (what: "trip" | "booking") => ({
  changed: `This ${what} was changed somewhere else while you had it open, so nothing was saved. Copy what you want to keep, then close this and edit the latest version.`,
  deleted: `This ${what} isn't in your pod any more, so nothing was saved. Copy what you want to keep before you close this.`,
});

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="tr-field">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}
export function TripEditor({
  trip,
  close,
  created,
}: {
  trip?: Trip | undefined;
  close: () => void;
  /** Called with the address of a trip that was just made. */
  created?: ((id: string) => void) | undefined;
}) {
  const { state } = useTrips();
  const [name, setName] = useState(trip?.name ?? "");
  const [destination, setDestination] = useState(trip?.destination ?? "");
  const [start, setStart] = useState(trip?.startDate ?? "");
  const [end, setEnd] = useState(trip?.endDate ?? "");
  const [notes, setNotes] = useState(trip?.notes ?? "");
  const [cover, setCover] = useState(trip?.cover ?? "");
  const [error, setError] = useState("");
  const dirty =
    name !== (trip?.name ?? "") ||
    destination !== (trip?.destination ?? "") ||
    start !== (trip?.startDate ?? "") ||
    end !== (trip?.endDate ?? "") ||
    notes !== (trip?.notes ?? "") ||
    cover !== (trip?.cover ?? "");
  useEffect(() => warnBeforeLeaving(() => dirty), [dirty]);
  const [opened] = useState(() => (trip ? state.version(trip.id) : 0));
  const discard = useDiscardQuestion(
    dirty,
    trip ? "Discard your changes?" : "Discard this trip?",
    close,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="tr-dialog" aria-describedby={undefined}>
        {discard.question}
        <DialogTitle>{trip ? "Edit trip" : "New trip"}</DialogTitle>
        <form
          className="tr-form"
          onSubmit={(event) => {
            event.preventDefault();
            const place = destination.trim();
            const title = name.trim() || (place && `Trip to ${place}`);
            if (!title) return setError("Give the trip a destination or a name.");
            if (!start || !end) return setError("Choose the dates of your trip.");
            if (start > end) return setError("The last day must be on or after the first.");
            const patch = {
              name: title,
              destination: place || undefined,
              startDate: start,
              endDate: end,
              notes: notes.trim() || undefined,
              cover: cover.trim() || undefined,
            };
            if (trip) {
              const refusal = state.refusal(trip.id, opened);
              if (refusal) return setError(refusals("trip")[refusal]);
              state.edit(trip.id, patch, opened);
            } else {
              const id = `pending:${crypto.randomUUID()}`;
              state.add({ ...patch, id, reservations: [] });
              created?.(id);
            }
            close();
          }}
        >
          <Field label="Destination">
            {(id) => (
              <Input
                id={id}
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
              />
            )}
          </Field>
          <Field label="Trip name">
            {(id) => (
              <Input
                id={id}
                value={name}
                placeholder={destination.trim() && `Trip to ${destination.trim()}`}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <div className="tr-fields">
            <Field label="First day">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={start}
                  onChange={(event) => {
                    setStart(event.target.value);
                    if (!end || end < event.target.value) setEnd(event.target.value);
                  }}
                />
              )}
            </Field>
            <Field label="Last day">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={end}
                  min={start}
                  onChange={(event) => setEnd(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Notes">
            {(id) => (
              <>
                <Textarea
                  id={id}
                  value={notes}
                  rows={4}
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => setNotes(event.target.value)}
                />
                <p id={`${id}-hint`} className="tr-hint">
                  Web addresses become links, so you can keep your packing list, costs sheet or
                  photo album to hand.
                </p>
              </>
            )}
          </Field>
          <details className="tr-more" open={!!trip?.cover}>
            <summary>Cover picture</summary>
            <Field label="Picture address">
              {(id) => (
                <Input
                  id={id}
                  type="url"
                  placeholder="https://"
                  value={cover}
                  onChange={(event) => setCover(event.target.value)}
                />
              )}
            </Field>
          </details>
          {error && (
            <p role="alert" className="tr-error">
              {error}
            </p>
          )}
          <Button type="submit">{trip ? "Save changes" : "Create trip"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const suggestions = () =>
  airports().map(({ code, name }) => <option key={code} value={`${name} (${code})`} />);

/** The zone the times are in: a sentence until someone needs to change it. */
function ZoneHint({
  draft,
  end,
  trip,
  onChange,
}: {
  draft: BookingDraft;
  end: "start" | "end";
  trip: Trip;
  onChange: (zone: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = end === "start" ? draft.startZone : draft.endZone;
  const likely = likelyZone(draft, end, trip);
  const zone = chosen ?? likely;
  const what = twoClocks(draft.kind)
    ? layouts[draft.kind][end === "start" ? "start" : "end"]?.toLowerCase()
    : undefined;
  if (!open)
    return (
      <p className="tr-zone">
        {zone === KEPT
          ? "In the time zone on the confirmation"
          : zone
            ? `${zoneCity(zone)} time`
            : "Local time, zone not known"}{" "}
        <button type="button" onClick={() => setOpen(true)}>
          Change<span className="sr-only"> time zone{what ? ` for “${what}”` : ""}</span>
        </button>
      </p>
    );
  return (
    <select
      className="tr-select"
      aria-label={`Time zone${what ? ` for “${what}”` : ""}`}
      // biome-ignore lint/a11y/noAutofocus: it takes the place of the button just pressed.
      autoFocus
      value={zone}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">Local time, zone not known</option>
      {chosen === KEPT && <option value={KEPT}>As on the confirmation</option>}
      {zoneChoices(likely).map((value) => (
        <option key={value} value={value}>
          {zoneLabel(value)}
        </option>
      ))}
    </select>
  );
}
/** The fields of one booking. The dialog around it decides what saving means. */
export function BookingForm({
  trip,
  initial,
  original,
  fixedKind = false,
  action,
  save,
  cancel,
  onDirty,
}: {
  trip: Trip;
  initial: BookingDraft;
  original?: ReservationInput | undefined;
  /** A stored booking keeps its type. */
  fixedKind?: boolean | undefined;
  action: string;
  /** Returns why it can't be saved, when it can't. */
  save: (booking: ReservationInput) => string | undefined;
  cancel?: { label: string; run: () => void } | undefined;
  /** Told whether anything here would be lost by closing. */
  onDirty?: ((dirty: boolean) => void) | undefined;
}) {
  const [first] = useState(initial);
  const [draft, setDraft] = useState(first);
  const dirty = draft !== first;
  useEffect(() => warnBeforeLeaving(() => dirty), [dirty]);
  // Before the next key press: an effect came too late for a quick Escape, which lost the text.
  useLayoutEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const [error, setError] = useState("");
  const list = useId();
  const layout = layouts[draft.kind];
  const change = (patch: Partial<BookingDraft>) => setDraft((old) => ({ ...old, ...patch }));
  const text = ([field, label]: [TextField, string]) => (
    <Field key={field} label={label}>
      {(id) => (
        <Input
          id={id}
          value={draft.text[field] ?? ""}
          autoCapitalize={field === "number" ? "characters" : undefined}
          autoComplete="off"
          {...(draft.kind === "FlightReservation" && (field === "from" || field === "to")
            ? { list, placeholder: "City or airport code" }
            : {})}
          onChange={(event) => change({ text: { ...draft.text, [field]: event.target.value } })}
        />
      )}
    </Field>
  );
  const moment = (end: "start" | "end", label: string) => {
    const day = end === "start" ? "startDay" : "endDay";
    const time = end === "start" ? "startTime" : "endTime";
    const oneClock = !twoClocks(draft.kind);
    return (
      <fieldset className="tr-moment">
        <legend>{label}</legend>
        <div className="tr-fields">
          <Input
            type="date"
            aria-label={`${label}: date`}
            value={draft[day]}
            onChange={(event) => {
              const value = event.target.value;
              // The end follows the start until it is set to a later day by hand.
              const follows = draft.endDay === draft.startDay || draft.endDay < value;
              change(
                end === "start" && follows ? { startDay: value, endDay: value } : { [day]: value },
              );
            }}
          />
          <Input
            type="time"
            aria-label={`${label}: time`}
            value={draft[time]}
            onChange={(event) => change({ [time]: event.target.value })}
          />
        </div>
        {draft[time] && (end === "start" || !oneClock) && (
          <ZoneHint
            key={end}
            draft={draft}
            end={end}
            trip={trip}
            onChange={(zone) => change(end === "start" ? { startZone: zone } : { endZone: zone })}
          />
        )}
      </fieldset>
    );
  };
  const outside =
    draft.startDay && (draft.startDay < trip.startDate || draft.startDay > trip.endDate);
  return (
    <form
      className="tr-form"
      onSubmit={(event) => {
        event.preventDefault();
        const result = bookingOf(draft, trip, original);
        setError(("error" in result ? result.error : save(result.booking)) ?? "");
      }}
    >
      {!fixedKind && (
        <fieldset className="tr-kinds">
          <legend className="sr-only">Booking type</legend>
          {reservationKinds.map((kind) => (
            <label key={kind}>
              <input
                type="radio"
                name={`${list}-kind`}
                checked={draft.kind === kind}
                onChange={() => {
                  setError("");
                  // Keep what was typed; the times start again, because each type has its own.
                  setDraft({
                    ...newDraft(kind, trip, draft.startDay || undefined),
                    text: draft.text,
                  });
                }}
              />
              <span>{kindLabels[kind]}</span>
            </label>
          ))}
        </fieldset>
      )}
      {draft.kind === "FlightReservation" && <datalist id={list}>{suggestions()}</datalist>}
      {layout.main.filter(([field]) => field !== "from" && field !== "to").map(text)}
      {layout.main.some(([field]) => field === "from") && (
        <div className="tr-fields">
          {layout.main.filter(([field]) => field === "from" || field === "to").map(text)}
        </div>
      )}
      {moment("start", layout.start)}
      {layout.end && moment("end", layout.end)}
      {outside && (
        <p className="tr-hint">
          This is outside your trip, {formatDays(trip.startDate, trip.endDate)}.
        </p>
      )}
      {text(["reservationNumber", "Confirmation number"])}
      <details className="tr-more" open={layout.more.some(([field]) => !!initial.text[field])}>
        <summary>More details</summary>
        {layout.more.map(text)}
      </details>
      {error && (
        <p role="alert" className="tr-error">
          {error}
        </p>
      )}
      <div className="tr-form-actions">
        {cancel && (
          <Button variant="ghost" onClick={cancel.run}>
            {cancel.label}
          </Button>
        )}
        <Button type="submit">{action}</Button>
      </div>
    </form>
  );
}
export function BookingEditor({
  trip,
  booking,
  day,
  close,
}: {
  trip: Trip;
  booking?: Reservation | undefined;
  /** The day whose "add" was pressed. */
  day?: string | undefined;
  close: () => void;
}) {
  const { state } = useTrips();
  const original = booking && bookingInput(booking);
  const [initial] = useState(() =>
    original ? draftOf(original, trip) : newDraft("FlightReservation", trip, day),
  );
  const record = booking ?? trip;
  const [opened] = useState(() => state.version(record.id));
  const [dirty, setDirty] = useState(false);
  const discard = useDiscardQuestion(
    dirty,
    booking ? "Discard your changes?" : "Discard this booking?",
    close,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="tr-dialog">
        {discard.question}
        <DialogTitle>{booking ? "Edit booking" : "Add a booking"}</DialogTitle>
        <DialogDescription>
          Use the times on your confirmation. Leave a time empty if you don't know it yet.
        </DialogDescription>
        <BookingForm
          trip={trip}
          initial={initial}
          original={original}
          fixedKind={!!booking}
          action={booking ? "Save changes" : "Add booking"}
          onDirty={setDirty}
          save={(input) => {
            const refusal = state.refusal(record.id, opened);
            // Adding to a trip that was renamed since writes over nothing.
            if (refusal && (booking || refusal === "deleted"))
              return refusals(booking ? "booking" : "trip")[refusal];
            // A booking typed here makes no email-markup trust claim; the owner-only manual
            // container is what makes it trusted (see isTrusted).
            if (booking) state.editBooking(booking.id, input, opened);
            else state.addBooking(trip.id, input);
            close();
            return undefined;
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
