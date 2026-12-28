// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * Changes to a trip in someone else's pod by a person whom its owner lets edit it. Every change is
 * made to the trip as the pod holds it when it is saved, so what others wrote meanwhile stays. Only
 * the trip's own document is written. A booking added here is kept inside it.
 */
import {
  changeSharedTrip,
  isInline,
  NotATripError,
  newInlineId,
  type Reservation,
  type ReservationInput,
  readSharedTrip,
  type SharedTrip,
  SharedTripChangedError,
  sameDetails,
  type Trip,
  TripSizeError,
} from "@jeswr/solid-trips";
import { unreachable } from "../lib/data/saved";
import { accessLost, type SharedChanges } from "../lib/data/shared-changes";
import { readNotes, type Written, writeText } from "../lib/packing";
import type { Refused, TripsView } from "./trips-state";

/** Longer text than this is shown cut off, so it can't be written back from a form. */
const SHOWN = 10_000;
class GoneError extends Error {}
class TooLongError extends Error {}
interface Change {
  apply(now: Trip): Trip;
  onRefused?: Refused | undefined;
}
const statusOf = (cause: unknown) =>
  cause instanceof Error && "status" in cause ? cause.status : undefined;
function explain(cause: unknown): string {
  const status = statusOf(cause);
  if (status === 401 || status === 403)
    return "You can't change this trip any more. Ask its owner if you still need to.";
  if (status === 404 || status === 410 || cause instanceof NotATripError)
    return "This trip isn't there any more, so your change wasn't saved.";
  if (cause instanceof GoneError)
    return "Someone removed this booking, so your change wasn't saved.";
  if (cause instanceof TripSizeError)
    return "The trip would be too large to open. Shorten your entry and try again.";
  if (cause instanceof TooLongError)
    return "These notes are too long to change here. Ask the trip's owner to shorten them.";
  if (cause instanceof SharedTripChangedError)
    return "Someone else is changing this trip just now. Try again in a moment.";
  if (cause instanceof TypeError && /ordered dates/.test(cause.message))
    return "Someone changed the dates of this trip meanwhile, and yours don't fit them. Look at the dates, then try again.";
  return "Couldn't save your change. Check your connection, then try again.";
}
const without = (trip: Trip, id: string): Trip => ({
  ...trip,
  reservations: trip.reservations.filter((entry) => entry !== id),
  inline: trip.inline?.filter((item) => item.id !== id),
});
const withBooking = (trip: Trip, item: Reservation): Trip => ({
  ...trip,
  reservations: [...new Set([...trip.reservations, item.id])],
  inline: [...(trip.inline ?? []).filter(({ id }) => id !== item.id), item],
});

export function createSharedTripState(
  fetch: typeof globalThis.fetch,
  url: string,
  initial: SharedTrip,
  onFailure: (message: string) => void,
  device?: SharedChanges,
) {
  let found = initial;
  let pending: Change[] = [];
  let alive = true;
  let unavailable: unknown;
  let writing = false;
  let openedTrip = initial.trip;
  const listeners = new Set<() => void>();
  const versions = new Map<string, string>();
  const show = (): TripsView & { found: SharedTrip; unavailable: unknown } => {
    const trip = pending.reduce(
      (now, { apply }) => {
        try {
          return apply(now);
        } catch {
          // It is refused when it is saved, and its person is told then.
          return now;
        }
      },
      found.editable && device ? device.overlay(found.trip) : found.trip,
    );
    const bookings = [
      ...found.bookings.filter(({ id }) => !isInline(trip.id, id)),
      ...(trip.inline ?? []),
    ];
    return {
      trips: [trip],
      reservations: bookings,
      saving: pending.length,
      unavailable,
      found: { ...found, trip, bookings },
    };
  };
  let view = show();
  const publish = () => {
    view = show();
    if (alive) for (const listener of listeners) listener();
  };
  let reading: Promise<void> | undefined;
  /** Read the trip again. A failure leaves what is shown. */
  const stop = new AbortController();
  function refresh(retry = false): Promise<void> {
    reading ??= (device ? device.open(fetch, stop.signal, retry) : readSharedTrip(fetch, url))
      .then(
        (now) => {
          found = now;
          unavailable = undefined;
          if (!writing) publish();
        },
        (cause) => {
          if (accessLost(cause)) {
            unavailable = cause;
            found = { ...found, editable: false };
            if (!writing) publish();
          }
        },
      )
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }
  function keep(change: Change) {
    const before = view.found.trip;
    try {
      if (device?.add(before, change.apply(before))) {
        publish();
        return;
      }
      (change.onRefused ?? onFailure)(
        "This device couldn't keep your change. Check its free space, then try again.",
      );
    } catch (cause) {
      (change.onRefused ?? onFailure)(explain(cause));
    }
  }
  async function drain() {
    for (let next = pending[0]; next; next = pending[0]) {
      let message: string | undefined;
      let written: Trip | undefined;
      let denied = false;
      // Never overlay the same packing change on a read that already contains it.
      writing = true;
      try {
        if (!found.editable) throw Object.assign(new Error(), { status: 403 });
        await changeSharedTrip(fetch, url, (now) => {
          written = next.apply(now);
          return written;
        });
      } catch (cause) {
        if (
          device &&
          alive &&
          unreachable(cause) &&
          !(cause instanceof TypeError && /ordered dates/.test(cause.message))
        ) {
          const waiting = pending;
          pending = [];
          writing = false;
          publish();
          for (const each of waiting) keep(each);
          return;
        }
        denied = statusOf(cause) === 401 || statusOf(cause) === 403;
        message = explain(cause);
      }
      // An earlier read might predate our write. If the fresh read fails, keep the
      // version the pod accepted, including other people's changes.
      await reading;
      const before = found;
      if (message === undefined && written) device?.remember(written);
      await refresh();
      if (message === undefined && written && found === before) found = { ...found, trip: written };
      if (denied) {
        device?.revoke();
        found = { ...found, editable: false };
      }
      writing = false;
      pending = pending.slice(1);
      publish();
      if (message !== undefined && alive) (next.onRefused ?? onFailure)(message);
    }
  }
  function enqueue(change: Change) {
    if (device && !pending.length && (device.offline() || device.changes.read()))
      return keep(change);
    pending = [...pending, change];
    publish();
    if (pending.length === 1) void drain();
  }
  const versionOf = (id: string) => {
    const record = [...view.trips, ...view.reservations].find((item) => item.id === id);
    return record && JSON.stringify(record);
  };
  /** Numbers for the forms, which compare what they opened with what is there now. */
  const numbers = new Map<string, number>();
  function version(id: string) {
    if (id === found.trip.id) openedTrip = view.found.trip;
    const now = versionOf(id) ?? "";
    if (versions.get(id) !== now) {
      versions.set(id, now);
      numbers.set(id, (numbers.get(id) ?? 0) + 1);
    }
    return numbers.get(id) as number;
  }
  const state = {
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      alive = false;
      stop.abort();
      listeners.clear();
    },
    refresh,
    discard() {
      device?.changes.discard();
      publish();
    },
    version,
    /** Only a record that has gone stops a form: a trip is saved field by field. */
    refusal(id: string, opened: number): "changed" | "deleted" | undefined {
      if (versionOf(id) === undefined) return "deleted";
      return id === found.trip.id || version(id) === opened ? undefined : "changed";
    },
    /** Saves the fields that differ from what the person was shown, and no others. */
    edit(
      _id: string,
      patch: Partial<Omit<Trip, "id" | "etag" | "reservations" | "inline">>,
      opened?: number,
      onRefused?: Refused,
    ) {
      const shown = opened === undefined ? view.found.trip : openedTrip;
      const value = (field: string, trip: Partial<Trip>) => {
        if (field !== "notes") return trip[field as keyof Trip];
        const { text, packing } = readNotes(trip.notes);
        return JSON.stringify([text, packing.map((item) => item.text)]);
      };
      const changed = Object.fromEntries(
        Object.entries(patch).filter(([field]) => value(field, shown) !== value(field, patch)),
      );
      if (!Object.keys(changed).length) return;
      const cut = "notes" in changed && (shown.notes?.length ?? 0) > SHOWN;
      enqueue({
        onRefused,
        apply: (now) => {
          if (cut) throw new TooLongError();
          for (const field of Object.keys(changed)) {
            if (
              value(field, now) !== value(field, shown) &&
              value(field, now) !== value(field, patch)
            )
              throw new SharedTripChangedError();
          }
          if ("notes" in changed && shown.notes !== now.notes && patch.notes !== now.notes) {
            // Another editor ticked a line in the old style of list while the form was open.
            const { text, packing } = readNotes(patch.notes);
            if (packing.length !== readNotes(now.notes).packing.length)
              throw new SharedTripChangedError();
            return { ...now, ...changed, notes: writeText(now.notes, text) };
          }
          return { ...now, ...changed };
        },
      });
    },
    editWords(_id: string, change: (now: Written) => Written, onRefused?: Refused) {
      enqueue({
        onRefused,
        apply: (now) => {
          const { notes, checklist } = change({ notes: now.notes, checklist: now.checklist });
          return notes === now.notes && checklist === now.checklist
            ? now
            : { ...now, notes, checklist };
        },
      });
    },
    addBooking(_tripId: string, input: ReservationInput, onRefused?: Refused) {
      const item: Reservation = {
        ...input,
        trust: "unverified",
        modified: new Date().toISOString(),
        id: newInlineId(found.trip.id),
      };
      enqueue({ onRefused, apply: (now) => withBooking(now, item) });
    },
    /** Whether this booking is kept inside the trip, where an editor can change it. */
    editable: (item: Pick<Reservation, "id">) => isInline(found.trip.id, item.id),
    editBooking(id: string, input: ReservationInput, _opened?: number, onRefused?: Refused) {
      const modified = new Date().toISOString();
      const shown = view.found.trip.inline?.find((item) => item.id === id);
      enqueue({
        onRefused,
        apply: (now) => {
          const current = now.inline?.find((item) => item.id === id);
          if (!current || !shown) throw new GoneError();
          if (!sameDetails(current, shown)) throw new SharedTripChangedError();
          return withBooking(now, { ...input, trust: "unverified", modified, id });
        },
      });
    },
    /** Returns the way back. */
    removeBooking(id: string): () => void {
      const item = view.reservations.find((entry) => entry.id === id);
      if (!item || !isInline(found.trip.id, id)) return () => {};
      enqueue({
        apply: (now) => {
          const booking = now.inline?.find((entry) => entry.id === id);
          if (!booking) return now;
          if (!sameDetails(item, booking)) throw new SharedTripChangedError();
          return without(now, id);
        },
      });
      return () =>
        enqueue({ apply: (now) => (now.reservations.includes(id) ? now : withBooking(now, item)) });
    },
  };
  return state;
}
export type SharedTripState = ReturnType<typeof createSharedTripState>;
