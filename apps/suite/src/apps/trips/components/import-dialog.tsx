// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  bookingKey,
  bookingName,
  type ReservationInput,
  standsFor,
  type Trip,
} from "@jeswr/solid-trips";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { formatDays } from "@/lib/dates";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { tripFor } from "../lib/address";
import { draftOf, kindLabels } from "../lib/booking-form";
import {
  ImportError,
  type ImportResult,
  newTripFor,
  readImportFile,
  readPasted,
} from "../lib/read-import";
import { clock, localDay, shortDay } from "../lib/when";
import { useTrips } from "../state/trips-context";
import { kindIcons } from "./booking-card";
import { BookingForm } from "./editors";

const ACCEPT = ".eml,.html,.htm,.ics,.txt,message/rfc822,text/html,text/calendar,text/plain";
const NEW = "new";
interface Row {
  booking: ReservationInput;
  chosen: boolean;
  /** The trip that already has this booking, by its confirmation number. */
  already?: string | undefined;
  /**
   * That trip has a booking the person trusts under this reference, but for another journey. An
   * unverified one would stay hidden behind it (see deduplicate), so it can't be added here.
   */
  hidden?: boolean | undefined;
}
const plural = (count: number) => (count === 1 ? "1 booking" : `${count} bookings`);
/** "Fri 8 Jan at 09:30 to Mon 11 Jan". */
function when(item: ReservationInput): string {
  if (!item.start) return "No date";
  const time = clock(item.start);
  const last = item.end?.slice(0, 10);
  return [
    shortDay(item.start) + (time ? ` at ${time}` : ""),
    last && last !== item.start.slice(0, 10) && `to ${shortDay(last)}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Paste or drop a confirmation, check what was found in it, and add it to a trip. */
export function ImportDialog({
  trip,
  file,
  close,
  added,
}: {
  /** The trip on screen, which is where the bookings go unless told otherwise. */
  trip?: Trip | undefined;
  /** A file that was already chosen or dropped. */
  file?: File | undefined;
  close: () => void;
  added: (tripId: string) => void;
}) {
  const { trips, reservations, state } = useTrips();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<Row[]>();
  const [skipped, setSkipped] = useState(0);
  const [guessed, setGuessed] = useState(false);
  /** The row being edited, or the one booking guessed from plain words. */
  const [editing, setEditing] = useState<{ at: number } | { guess: ReservationInput }>();
  const [target, setTarget] = useState(NEW);
  const unsaved = !!(text.trim() || rows || editing);
  useEffect(() => warnBeforeLeaving(() => unsaved), [unsaved]);
  const discard = useDiscardQuestion(unsaved, "Discard this confirmation?", close);
  const pasted = useRef("");
  const picker = useRef<HTMLInputElement>(null);
  const today = localDay(new Date());
  const ids = useId();
  const open = trips.filter((entry) => !entry.archived);
  const chosen = rows?.filter((row) => row.chosen).map((row) => row.booking) ?? [];
  const planned: Trip = {
    ...newTripFor(chosen, today),
    id: "pending:import",
    reservations: [],
  };
  // A trip that was still being saved when it was chosen has another address since.
  const known = open.find((entry) => entry.id === state.resolveId(target));

  async function read(run: () => Promise<ImportResult>) {
    setBusy(true);
    setError("");
    try {
      const result = await run();
      setSkipped(result.skipped);
      setGuessed(!!result.guessed);
      const all = result.guess ? [result.guess] : result.bookings;
      if (!all.length) {
        setError(
          result.skipped
            ? "The events in this calendar file couldn't be read. Add the booking by hand instead."
            : "No booking found in this. Try the whole email, or add the booking by hand.",
        );
        return;
      }
      const dates = newTripFor(all, today);
      setTarget((trip && !trip.archived ? trip : tripFor(trips, dates))?.id ?? NEW);
      if (result.guess) return setEditing({ guess: result.guess });
      setRows(
        all.map((booking) => {
          const mine = { ...booking, id: "" };
          const copies = reservations.filter((item) => standsFor(item, mine));
          const already = trips.find((entry) =>
            copies.some((item) => entry.reservations.includes(item.id)),
          )?.name;
          const same = copies.some((item) => bookingKey(item) === bookingKey(mine));
          return { booking, already, hidden: !!already && !same, chosen: !already };
        }),
      );
    } catch (cause) {
      setError(
        cause instanceof ImportError
          ? cause.message
          : "This couldn't be read. Try pasting the text of the email instead.",
      );
    } finally {
      setBusy(false);
    }
  }
  const readFile = (next: File) => void read(() => readImportFile(next, today));
  // biome-ignore lint/correctness/useExhaustiveDependencies: a file handed in is read once.
  useEffect(() => {
    if (file) readFile(file);
  }, [file]);

  function add(bookings: ReservationInput[]) {
    let id = known?.id;
    if (!id) {
      id = `pending:${crypto.randomUUID()}`;
      state.add({ ...newTripFor(bookings, today), id, reservations: [] });
    }
    state.addBookings(id, bookings);
    close();
    added(id);
  }
  const where = (
    <div className="tr-field">
      <Label htmlFor={`${ids}-trip`}>Add to</Label>
      <select
        id={`${ids}-trip`}
        className="tr-select"
        value={known?.id ?? NEW}
        onChange={(event) => setTarget(event.target.value)}
      >
        {open.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name} ({formatDays(entry.startDate, entry.endDate)})
          </option>
        ))}
        <option value={NEW}>
          {rows && chosen.length ? `A new trip: ${planned.name}` : "A new trip"}
        </option>
      </select>
    </div>
  );
  const guess = editing && "guess" in editing ? editing.guess : undefined;
  const row = editing && "at" in editing ? rows?.[editing.at] : undefined;
  const form = guess ?? row?.booking;
  const formTrip = known ?? { ...planned, ...(form ? newTripFor([form], today) : {}) };
  return (
    <Dialog open onOpenChange={(next) => !next && discard.close()}>
      <DialogContent className="tr-dialog">
        {discard.question}
        {form ? (
          <>
            <DialogTitle>{guess ? "Check your booking" : "Edit booking"}</DialogTitle>
            <DialogDescription>
              {guess
                ? "This was read from the words of your confirmation, so some of it may be wrong. Check it before you add it."
                : "Change anything that isn't right."}
            </DialogDescription>
            {guess && where}
            <BookingForm
              trip={formTrip}
              initial={draftOf(form, formTrip, true)}
              original={form}
              action={guess ? "Add booking" : "Done"}
              cancel={{ label: "Back", run: () => setEditing(undefined) }}
              save={(booking) => {
                if (guess) {
                  add([booking]);
                  return undefined;
                }
                setRows((old) =>
                  old?.map((entry) =>
                    entry === row ? { ...entry, booking, chosen: true } : entry,
                  ),
                );
                setEditing(undefined);
                return undefined;
              }}
            />
          </>
        ) : rows ? (
          <>
            <DialogTitle>Check your bookings</DialogTitle>
            <DialogDescription>
              Found {plural(rows.length)}
              {guessed ? " in the words of your confirmation, so some of it may be wrong" : ""}.
              They stay marked as not verified until you've checked them.
            </DialogDescription>
            <ul className="tr-found">
              {rows.map((entry, at) => {
                const { booking } = entry;
                const Icon = kindIcons[booking.kind];
                const name = bookingName(booking);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows keep their place while open.
                  <li key={at}>
                    <Checkbox
                      id={`${ids}-${at}`}
                      checked={entry.chosen}
                      disabled={entry.hidden}
                      aria-describedby={`${ids}-${at}-about`}
                      onCheckedChange={(value) =>
                        setRows(
                          rows.map((old) =>
                            old === entry ? { ...old, chosen: value === true } : old,
                          ),
                        )
                      }
                    />
                    <Icon size={18} aria-hidden="true" />
                    <div>
                      <label htmlFor={`${ids}-${at}`}>{name}</label>
                      <p id={`${ids}-${at}-about`}>
                        {[
                          name.startsWith(kindLabels[booking.kind])
                            ? undefined
                            : kindLabels[booking.kind],
                          when(booking),
                          booking.reservationNumber,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {entry.already && (
                        <p>
                          {entry.hidden
                            ? `${entry.already} has another booking with this reference. If this is a separate journey, enter its details by hand.`
                            : `Already in ${entry.already}`}
                        </p>
                      )}
                    </div>
                    {!entry.hidden && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit ${name}`}
                        onClick={() => setEditing({ at })}
                      >
                        Edit
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {skipped > 0 && (
              <p className="tr-hint">
                {skipped === 1 ? "One event" : `${skipped} events`} couldn't be read.
              </p>
            )}
            {where}
            <div className="tr-form-actions">
              <Button variant="ghost" onClick={() => setRows(undefined)}>
                Back
              </Button>
              <Button disabled={!chosen.length} onClick={() => add(chosen)}>
                {chosen.length ? `Add ${plural(chosen.length)}` : "Choose a booking"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogTitle>Add from a confirmation</DialogTitle>
            <DialogDescription>
              Paste a confirmation email, or choose the email or calendar file. It is read on this
              device and isn't sent anywhere.
            </DialogDescription>
            <form
              className="tr-form"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                const dropped = event.dataTransfer.files[0];
                if (!dropped) return;
                event.preventDefault();
                event.stopPropagation();
                readFile(dropped);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                if (!text.trim()) return setError("Paste your confirmation first.");
                void read(() => readPasted(text, pasted.current, today));
              }}
            >
              <div className="tr-field">
                <Label htmlFor={`${ids}-text`}>Confirmation email</Label>
                <Textarea
                  dir="auto"
                  id={`${ids}-text`}
                  rows={8}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    if (!event.target.value) pasted.current = "";
                  }}
                  onPaste={(event) => {
                    // Kept as inert text for the reader; it is never put on the page.
                    pasted.current = event.clipboardData.getData("text/html");
                  }}
                />
              </div>
              {error && (
                <p role="alert" className="tr-error">
                  {error}
                </p>
              )}
              <div className="tr-form-actions">
                <input
                  ref={picker}
                  type="file"
                  hidden
                  accept={ACCEPT}
                  aria-label="Confirmation file"
                  onChange={(event) => {
                    const next = event.target.files?.[0];
                    event.target.value = "";
                    if (next) readFile(next);
                  }}
                />
                <Button variant="outline" onClick={() => picker.current?.click()} disabled={busy}>
                  <FileUp size={16} aria-hidden="true" />
                  Choose a file
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? "Reading…" : "Find bookings"}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
