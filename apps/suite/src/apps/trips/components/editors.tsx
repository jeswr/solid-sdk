// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  airports,
  bookingName,
  includes,
  NOBODY,
  type Reservation,
  type ReservationInput,
  reservationKinds,
  type Trip,
  tripBookings,
} from "@jeswr/solid-trips";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { zoneChoices, zoneLabel } from "@/apps/calendar/state/time-zone";
import { useDiscardQuestion } from "@/components/discard-question";
import { formatDays } from "@/lib/dates";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import {
  type BookingDraft,
  bookingOf,
  canWait,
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
import { currencies, likelyCurrency } from "../lib/cost";
import { readWords, unticked, writeText } from "../lib/packing";
import { useTrips } from "../state/trips-context";
import { bookingInput, type TripsState } from "../state/trips-state";
import { TicketField } from "./tickets";

/** Takes the keyboard to a field, also when the part of the form it is in was closed. */
function goTo(form: HTMLFormElement | null, name: string) {
  const field = form?.querySelector<HTMLElement>(`[name="${name}"]`);
  const part = field?.closest("details");
  if (part) part.open = true;
  field?.focus();
}
/** Why the form stays open, with what was typed still in it. */
const viewOnly = "You can’t save changes to this trip. Copy what you want to keep before closing.";
const refusals = (what: "trip" | "booking") => ({
  changed: `This ${what} was changed somewhere else while you had it open, so nothing was saved. Copy what you want to keep, then close this and edit the latest version.`,
  deleted: `This ${what} isn't in your pod any more, so nothing was saved. Copy what you want to keep before you close this.`,
});

/** A version number only means something to the state that issued it. The form can outlive
 * that state across reconnects, including when there was no other work waiting to be sent. */
function useFormCheck(state: TripsState, record?: Trip | Reservation) {
  const [opened] = useState(() => ({
    read: state.getSnapshot,
    version: record ? state.version(record.id) : 0,
    record,
  }));
  return (id: string) => {
    const original = opened.read === state.getSnapshot ? undefined : opened.record;
    return {
      refusal: state.refusal(id, original ?? opened.version),
      version: original ? state.version(id) : opened.version,
    };
  };
}

/** What a form held when its changes were refused, and why. It opens again with this in it. */
export interface Unkept<T> {
  typed: T;
  message: string;
}
type OnRefused<T> = (unkept: Unkept<T>) => void;
function Refusal({ message, replaces }: { message: string; replaces: boolean }) {
  return (
    <p role="status" className="tr-notice">
      {message} Here is what you typed.
      {replaces && " Saving it replaces what is there now."}
    </p>
  );
}
interface TripDraft {
  name: string;
  destination: string;
  start: string;
  end: string;
  notes: string;
  cover: string;
}
const tripDraft = (trip: Trip | undefined): TripDraft => ({
  name: trip?.name ?? "",
  destination: trip?.destination ?? "",
  start: trip?.startDate ?? "",
  end: trip?.endDate ?? "",
  // The packing list in them is changed on the page itself.
  notes: readWords(trip ?? {}).text,
  cover: trip?.cover ?? "",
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
  copyOf,
  blocked,
  unkept,
  close,
  created,
  onRefused,
}: {
  trip?: Trip | undefined;
  /** Start a new trip with what this one says, for other days and without its bookings. */
  copyOf?: Trip | undefined;
  blocked?: boolean;
  unkept?: Unkept<TripDraft> | undefined;
  close: () => void;
  /** Told when the changes can't be saved after the form has closed. */
  onRefused?: OnRefused<TripDraft> | undefined;
  /** Called with the address of a trip that was just made. */
  created?: ((id: string) => void) | undefined;
}) {
  const { state } = useTrips();
  const [saved] = useState(() =>
    copyOf ? { ...tripDraft(copyOf), start: "", end: "" } : tripDraft(trip),
  );
  const [draft, setDraft] = useState(unkept?.typed ?? saved);
  const { name, destination, start, end, notes, cover } = draft;
  const change = (patch: Partial<TripDraft>) => setDraft((old) => ({ ...old, ...patch }));
  const [problem, setProblem] = useState<{ field?: keyof TripDraft; message: string }>();
  const problemId = useId();
  const form = useRef<HTMLFormElement>(null);
  /** Says what is wrong, on the field that is, and takes the keyboard there. */
  const refuse = (field: keyof TripDraft, message: string) => {
    setProblem({ field, message });
    goTo(form.current, field);
  };
  const field = (name: keyof TripDraft, hint?: string) => ({
    name,
    "aria-invalid": problem?.field === name || undefined,
    "aria-describedby":
      [hint, problem?.field === name && problemId].filter(Boolean).join(" ") || undefined,
  });
  const dirty = (Object.keys(saved) as (keyof TripDraft)[]).some(
    (field) => draft[field] !== saved[field],
  );
  useEffect(() => warnBeforeLeaving(() => dirty), [dirty]);
  const check = useFormCheck(state, trip);
  const discard = useDiscardQuestion(
    dirty,
    trip ? "Discard your changes?" : "Discard this trip?",
    close,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="tr-dialog" aria-describedby={undefined}>
        {discard.question}
        <DialogTitle>{trip ? "Edit trip" : copyOf ? "Copy trip" : "New trip"}</DialogTitle>
        {copyOf && (
          <p className="tr-hint">
            The notes and the packing list come along, with nothing ticked off. Bookings don't.
          </p>
        )}
        {unkept && <Refusal message={unkept.message} replaces={!!trip && !blocked} />}
        <form
          ref={form}
          className="tr-form"
          // The browser's own messages differ from one to the next.
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked) return;
            const place = destination.trim();
            const title = name.trim() || (place && `Trip to ${place}`);
            if (!title) return refuse("destination", "Give the trip a destination or a name.");
            if (!start || !end)
              return refuse(start ? "end" : "start", "Choose the dates of your trip.");
            if (start > end) return refuse("end", "The last day must be on or after the first.");
            if (cover.trim() && !/^https?:\/\/[^/\s]/i.test(cover.trim()))
              return refuse("cover", "The picture's address must start with https://.");
            const patch = {
              name: title,
              destination: place || undefined,
              startDate: start,
              endDate: end,
              ...(copyOf && { checklist: unticked(copyOf.checklist) }),
              notes: writeText(trip ? trip.notes : unticked(copyOf?.notes), notes),
              cover: cover.trim() || undefined,
            };
            const refused =
              onRefused && ((message: string) => onRefused({ typed: draft, message }));
            if (trip) {
              const { refusal, version } = check(trip.id);
              if (refusal) return setProblem({ message: refusals("trip")[refusal] });
              state.edit(trip.id, patch, version, refused);
            } else {
              const id = `pending:${crypto.randomUUID()}`;
              state.add({ ...patch, id, reservations: [] }, refused);
              created?.(id);
            }
            close();
          }}
        >
          <Field label="Destination">
            {(id) => (
              <Input
                dir="auto"
                id={id}
                {...field("destination")}
                value={destination}
                onChange={(event) => change({ destination: event.target.value })}
              />
            )}
          </Field>
          <Field label="Trip name">
            {(id) => (
              <Input
                dir="auto"
                id={id}
                {...field("name")}
                value={name}
                placeholder={destination.trim() && `Trip to ${destination.trim()}`}
                onChange={(event) => change({ name: event.target.value })}
              />
            )}
          </Field>
          <div className="tr-fields">
            <Field label="First day">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  {...field("start")}
                  value={start}
                  onChange={(event) => {
                    const day = event.target.value;
                    change({ start: day, end: !end || end < day ? day : end });
                  }}
                />
              )}
            </Field>
            <Field label="Last day">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  {...field("end")}
                  value={end}
                  min={start}
                  onChange={(event) => change({ end: event.target.value })}
                />
              )}
            </Field>
          </div>
          <Field label="Notes">
            {(id) => (
              <>
                <Textarea
                  dir="auto"
                  id={id}
                  value={notes}
                  rows={4}
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => change({ notes: event.target.value })}
                />
                <p id={`${id}-hint`} className="tr-hint">
                  Web addresses become links, so you can keep your costs sheet or photo album to
                  hand.
                </p>
              </>
            )}
          </Field>
          <details className="tr-more" open={!!(unkept?.typed ?? saved).cover}>
            <summary>Cover picture</summary>
            <Field label="Picture address">
              {(id) => (
                <Input
                  id={id}
                  {...field("cover")}
                  type="url"
                  placeholder="https://"
                  value={cover}
                  onChange={(event) => change({ cover: event.target.value })}
                />
              )}
            </Field>
          </details>
          {problem && (
            <p id={problemId} role="alert" className="tr-error">
              {problem.message}
            </p>
          )}
          {blocked && (
            <p role="alert" className="tr-error">
              {viewOnly}
            </p>
          )}
          <div className="tr-form-actions">
            <Button type="submit" disabled={blocked}>
              {trip ? "Save changes" : "Create trip"}
            </Button>
          </div>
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
  typed,
  original,
  fixedKind = false,
  blocked,
  action,
  more = false,
  seen = false,
  save,
  cancel,
  onDirty,
}: {
  trip: Trip;
  initial: BookingDraft;
  /** What was typed here before, when that wasn't saved. */
  typed?: BookingDraft | undefined;
  original?: ReservationInput | undefined;
  /** A stored booking keeps its type. */
  fixedKind?: boolean | undefined;
  blocked?: boolean | undefined;
  action: string;
  /** Other people can open this booking. */
  seen?: boolean | undefined;
  /** Returns why it can't be saved, when it can't. */
  save: (booking: ReservationInput, draft: BookingDraft, another: boolean) => string | undefined;
  /** Offer to save this one and go on to the next. */
  more?: boolean | undefined;
  cancel?: { label: string; run: () => void } | undefined;
  /** Told whether anything here would be lost by closing. */
  onDirty?: ((dirty: boolean) => void) | undefined;
}) {
  const [first] = useState(initial);
  const [draft, setDraft] = useState(typed ?? first);
  const dirty = draft !== first;
  useEffect(() => warnBeforeLeaving(() => dirty), [dirty]);
  // Before the next key press: an effect came too late for a quick Escape, which lost the text.
  useLayoutEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const [error, setError] = useState<{ message: string; field?: string }>();
  const form = useRef<HTMLFormElement>(null);
  /** A ticket is on its way to the pod. */
  const sending = useRef(false);
  const list = useId();
  const problemId = `${list}-problem`;
  const invalid = (field: string) =>
    error?.field === field && { "aria-invalid": true, "aria-describedby": problemId };
  const layout = layouts[draft.kind];
  const choices = useMemo(() => currencies(draft.currency), [draft.currency]);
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
            ? { list, placeholder: "City or code" }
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
        {end === "start" && (canWait(draft.kind) || draft.undated) && (
          <div className="tr-check">
            <Checkbox
              id={`${list}-undated`}
              checked={draft.undated}
              onCheckedChange={(checked) => change({ undated: checked === true })}
            />
            <Label htmlFor={`${list}-undated`}>No date yet</Label>
          </div>
        )}
        {!draft.undated && (
          <div className="tr-fields">
            <Input
              type="date"
              name={end}
              {...invalid(end)}
              aria-label={`${label}: date`}
              value={draft[day]}
              onChange={(event) => {
                const value = event.target.value;
                // The end follows the start until it is set to a later day by hand.
                const follows = draft.endDay === draft.startDay || draft.endDay < value;
                change(
                  end === "start" && follows
                    ? { startDay: value, endDay: value }
                    : { [day]: value },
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
        )}
        {!draft.undated && draft[time] && (end === "start" || !oneClock) && (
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
  const shown = typed ?? initial;
  const outside =
    !draft.undated &&
    draft.startDay &&
    (draft.startDay < trip.startDate || draft.startDay > trip.endDate);
  return (
    <form
      ref={form}
      className="tr-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked) return;
        if (sending.current)
          return setError({ message: "Wait for your ticket to be added, then save." });
        const { submitter } = event.nativeEvent as SubmitEvent;
        const another = (submitter as HTMLButtonElement | null)?.value === "another";
        const result = bookingOf(draft, trip, original);
        if ("error" in result) {
          setError({ message: result.error, field: result.field });
          goTo(form.current, result.field);
          return;
        }
        const refusal = save(result.booking, draft, another);
        setError(refusal ? { message: refusal } : undefined);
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
                  setError(undefined);
                  // Keep what was typed; the times start again, because each type has its own.
                  setDraft({
                    ...newDraft(kind, trip, draft.startDay || undefined, draft.currency),
                    text: draft.text,
                    price: draft.price,
                    notes: draft.notes,
                    tickets: draft.tickets,
                    undated: draft.undated && canWait(kind),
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
      {layout.end && !draft.undated && moment("end", layout.end)}
      {outside && (
        <p className="tr-hint">
          This is outside your trip, {formatDays(trip.startDate, trip.endDate)}.
        </p>
      )}
      {text(["reservationNumber", "Confirmation number"])}
      <TicketField
        tickets={draft.tickets}
        onBusy={(busy) => {
          sending.current = busy;
          if (!busy) setError(undefined);
        }}
        onChange={(next) => setDraft((old) => ({ ...old, tickets: next(old.tickets) }))}
      />
      <details
        className="tr-more"
        open={!!shown.price || !!shown.notes || layout.more.some(([field]) => !!shown.text[field])}
      >
        <summary>Cost, notes and more</summary>
        <div className="tr-fields">
          <Field label="Cost">
            {(id) => (
              <Input
                id={id}
                name="price"
                {...invalid("price")}
                inputMode="decimal"
                autoComplete="off"
                value={draft.price}
                onChange={(event) => change({ price: event.target.value })}
              />
            )}
          </Field>
          <Field label="Currency">
            {(id) => (
              <select
                id={id}
                className="tr-select"
                value={draft.currency}
                onChange={(event) => change({ currency: event.target.value })}
              >
                {[choices.likely, choices.others].map((group, index) => (
                  <optgroup key={index ? "other" : "likely"} label={index ? "Others" : "Common"}>
                    {group.map(({ code, label }) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Notes">
          {(id) => (
            <Textarea
              dir="auto"
              id={id}
              value={draft.notes}
              rows={3}
              maxLength={10_000}
              onChange={(event) => change({ notes: event.target.value })}
            />
          )}
        </Field>
        {seen && (
          <p className="tr-hint">
            This booking is shared, so the people who can open it see its cost and notes too.
          </p>
        )}
        {layout.more.map(text)}
      </details>
      {error && (
        <p id={problemId} role="alert" className="tr-error">
          {error.message}
        </p>
      )}
      {blocked && (
        <p role="alert" className="tr-error">
          {viewOnly}
        </p>
      )}
      <div className="tr-form-actions">
        {cancel && (
          <Button variant="ghost" onClick={cancel.run}>
            {cancel.label}
          </Button>
        )}
        {more && (
          <Button type="submit" disabled={blocked} variant="outline" name="then" value="another">
            Save and add another
          </Button>
        )}
        <Button type="submit" disabled={blocked}>
          {action}
        </Button>
      </div>
    </form>
  );
}
export function BookingEditor({
  trip,
  booking,
  day,
  idea = false,
  blocked,
  unkept,
  close,
  onRefused,
}: {
  trip: Trip;
  booking?: Reservation | undefined;
  unkept?: Unkept<BookingDraft> | undefined;
  blocked?: boolean;
  /** Told when the booking can't be saved after the form has closed. */
  onRefused?: OnRefused<BookingDraft> | undefined;
  /** The day whose "add" was pressed. */
  day?: string | undefined;
  /** Start with something that has no date yet. */
  idea?: boolean | undefined;
  close: () => void;
}) {
  const { state, reservations, store } = useTrips();
  const readers = booking && store.readers(booking.id);
  const [currency] = useState(() => likelyCurrency(tripBookings(trip, reservations)));
  const original = booking && bookingInput(booking);
  const [initial, setInitial] = useState(() =>
    original
      ? draftOf(original, trip, false, currency)
      : {
          ...newDraft(idea ? "EventReservation" : "FlightReservation", trip, day, currency),
          undated: idea,
        },
  );
  /** The bookings added so far without closing the form. */
  const [added, setAdded] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const record = booking ?? trip;
  const check = useFormCheck(state, record);
  useEffect(() => {
    if (!added.length) return;
    body.current?.scrollTo?.({ top: 0 });
    body.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [added]);
  const [dirty, setDirty] = useState(false);
  const discard = useDiscardQuestion(
    dirty,
    booking ? "Discard your changes?" : "Discard this booking?",
    close,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent ref={body} className="tr-dialog">
        {discard.question}
        <DialogTitle>{booking ? "Edit booking" : "Add a booking"}</DialogTitle>
        <DialogDescription>
          Use the times on your confirmation. Leave a time empty if you don't know it yet.
        </DialogDescription>
        {unkept && !added.length && (
          <Refusal message={unkept.message} replaces={!!booking && !blocked} />
        )}
        <p className="tr-added" role="status">
          {added.length > 0 && `Added ${added.at(-1)}. Here is an empty form for the next one.`}
        </p>
        <BookingForm
          key={added.length}
          trip={trip}
          initial={initial}
          typed={added.length ? undefined : unkept?.typed}
          more={!booking}
          blocked={blocked}
          seen={!!readers && !includes(NOBODY, readers)}
          original={original}
          fixedKind={!!booking}
          action={booking ? "Save changes" : "Add booking"}
          onDirty={setDirty}
          save={(input, typed, another) => {
            const refused = onRefused && ((message: string) => onRefused({ typed, message }));
            const { refusal, version } = check(record.id);
            // Adding to a trip that was renamed since writes over nothing.
            if (refusal && (booking || refusal === "deleted"))
              return refusals(booking ? "booking" : "trip")[refusal];
            // A booking typed here makes no email-markup trust claim; the owner-only manual
            // container is what makes it trusted (see isTrusted).
            if (booking) state.editBooking(booking.id, input, version, refused);
            else state.addBooking(trip.id, input, refused);
            if (another) {
              setAdded([...added, bookingName(input)]);
              // The next one is usually later on the same day.
              setInitial({
                ...newDraft(input.kind, trip, typed.startDay || undefined, typed.currency),
                undated: typed.undated,
              });
              return undefined;
            }
            close();
            return undefined;
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
