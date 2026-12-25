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
  type Trip,
} from "@jeswr/solid-trips";
import type { Written } from "../lib/packing";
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
) {
  let found = initial;
  let pending: Change[] = [];
  let alive = true;
  const listeners = new Set<() => void>();
  const versions = new Map<string, string>();
  const show = (): TripsView & { found: SharedTrip } => {
    const trip = pending.reduce((now, { apply }) => {
      try {
        return apply(now);
      } catch {
        // It is refused when it is saved, and its person is told then.
        return now;
      }
    }, found.trip);
    const bookings = [
      ...found.bookings.filter(({ id }) => !isInline(trip.id, id)),
      ...(trip.inline ?? []),
    ];
    return {
      trips: [trip],
      reservations: bookings,
      saving: pending.length,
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
  function refresh(): Promise<void> {
    reading ??= readSharedTrip(fetch, url)
      .then(
        (now) => {
          found = now;
          publish();
        },
        (cause) => {
          if ([401, 403, 404, 410].includes(statusOf(cause) as number)) {
            found = { ...found, editable: false };
            publish();
          }
        },
      )
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }
  async function drain() {
    for (let next = pending[0]; next; next = pending[0]) {
      let message: string | undefined;
      try {
        await changeSharedTrip(fetch, url, next.apply);
      } catch (cause) {
        message = explain(cause);
      }
      // One that began before the change was saved doesn't show it.
      await reading;
      await refresh();
      if (message === undefined) {
        // Shown from here on even when it couldn't be read back.
        found = { ...found, trip: next.apply(found.trip) };
      }
      pending = pending.slice(1);
      publish();
      if (message !== undefined && alive) (next.onRefused ?? onFailure)(message);
    }
  }
  function enqueue(change: Change) {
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
      listeners.clear();
    },
    refresh,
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
      _opened?: number,
      onRefused?: Refused,
    ) {
      const [shown] = view.trips as [Trip];
      const changed = Object.fromEntries(
        Object.entries(patch).filter(([field, value]) => shown[field as keyof Trip] !== value),
      );
      if (!Object.keys(changed).length) return;
      const cut = "notes" in changed && (shown.notes?.length ?? 0) > SHOWN;
      enqueue({
        onRefused,
        apply: (now) => {
          if (cut) throw new TooLongError();
          return { ...now, ...changed };
        },
      });
    },
    editWords(_id: string, change: (now: Written) => Written) {
      enqueue({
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
      enqueue({
        onRefused,
        apply: (now) => {
          if (!now.inline?.some((item) => item.id === id)) throw new GoneError();
          return withBooking(now, { ...input, trust: "unverified", modified, id });
        },
      });
    },
    /** Returns the way back. */
    removeBooking(id: string): () => void {
      const item = view.reservations.find((entry) => entry.id === id);
      if (!item || !isInline(found.trip.id, id)) return () => {};
      enqueue({
        apply: (now) => (now.reservations.includes(id) ? without(now, id) : now),
      });
      return () => enqueue({ apply: (now) => withBooking(now, item) });
    },
  };
  return state;
}
export type SharedTripState = ReturnType<typeof createSharedTripState>;
