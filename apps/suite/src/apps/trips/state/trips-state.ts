// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  BookingChangedError,
  type Reservation,
  type ReservationInput,
  sameDetails,
  standsFor,
  type Trip,
  type TripSnapshot,
  TripsPrivacyError,
  type TripsStore,
  UnconfirmedWriteError,
} from "@jeswr/solid-trips";
import { StorageError } from "@jeswr/storage-client";

class PartialMoveError extends Error {}
/** The record is no longer what the person was looking at when they began to change it. */
class ChangedSinceOpenedError extends Error {}
/** A deleted booking has no trip to go back to. */
class NoTripError extends Error {
  /** `kept`: the booking's own document was never removed. */
  constructor(readonly kept: boolean) {
    super();
  }
}
/** What an earlier try of an undo put back can't be read just now. */
class UncheckedError extends Error {}
export interface TripsView extends TripSnapshot {
  saving: number;
  error?: string | undefined;
}
type Pending = {
  apply(snapshot: TripSnapshot): TripSnapshot;
  persist(snapshot: TripSnapshot): Promise<TripSnapshot>;
  /** This puts back something that was deleted. */
  restores?: boolean;
  onSaved?: (() => void) | undefined;
  onFailed?: ((cause: unknown) => void) | undefined;
};
/** Puts back what was deleted. It can be called again after it fails, and adds nothing twice. */
export type Undo = (onSaved?: () => void, onFailed?: () => void) => void;
/** What the undo of a deletion needs to know about it. */
interface Deletion {
  /** The records just before it, as the pod held them. */
  before: TripSnapshot;
  /** Whether only the pod can say what became of them. */
  unsure: boolean;
  /**
   * The person has asked for them back. A deletion still on its way then removes nothing more:
   * until a removed booking is written again, it exists only on this page.
   */
  undone?: boolean;
}
/** Someone (or another tab) changed the document first, so this change was refused. */
const overtaken = (cause: unknown) =>
  cause instanceof BookingChangedError ||
  cause instanceof ChangedSinceOpenedError ||
  (cause instanceof StorageError && cause.code === "precondition-failed");
/** `latest`: what is on screen is what the pod holds now. */
function explain(cause: unknown, restores: boolean, latest: boolean): string {
  if (cause instanceof PartialMoveError)
    return "Part of this move reached your pod. Check both trips before trying again.";
  if (cause instanceof NoTripError)
    return `Couldn't put this booking back because its trip has been deleted. Put the trip back first.${
      cause.kept ? " Until then you can find its details in Drive, in trips/reservations." : ""
    }`;
  if (cause instanceof TripsPrivacyError)
    return "Couldn't save this change because your Trips folder is shared or its sharing couldn't be checked. Look at its sharing in Drive, then try again.";
  if (cause instanceof UncheckedError)
    return "Couldn't put everything back yet, because some of your trips can't be read just now. Try again in a moment.";
  if (restores) return "Couldn't put everything back. Check your connection, then try again.";
  if (cause instanceof UnconfirmedWriteError)
    return "We couldn't confirm this change reached your pod. Check your itinerary before trying again.";
  if (overtaken(cause))
    return `Couldn't save this change because it was edited somewhere else. ${
      latest
        ? "The latest version is shown now."
        : "The latest version couldn't be loaded. Reload the page to try again."
    }`;
  return "Couldn't save this change. Your itinerary has been restored.";
}
const sameTrip = (a: Trip, b: Trip) =>
  (["name", "destination", "startDate", "endDate", "notes", "cover"] as const).every(
    (field) => a[field] === b[field],
  );
const sameBooking = (a: Reservation, b: Reservation) => a.trust === b.trust && sameDetails(a, b);
/** What a person may change about a booking: everything but where it is kept. */
export function bookingInput(item: Reservation): ReservationInput {
  const { id: _id, etag: _etag, origin: _origin, ...input } = item;
  return input;
}
/** One session owns this ordered journal. Confirmed state plus pending intentions governs rollback. */
export function createTripsState(
  store: TripsStore,
  initial: TripSnapshot,
  onFailure: (message: string) => void,
  /** Told when changes begin to wait for the pod, and when none does, even after `dispose`. */
  onBusy: (busy: boolean) => void = () => {},
) {
  let confirmed = initial;
  let pending: Pending[] = [];
  let view: TripsView = { ...initial, saving: 0 };
  let alive = true;
  const listeners = new Set<() => void>();
  const ids = new Map<string, string>();
  /** Where a trip or booking is now. One that was deleted and put back has moved more than once. */
  const actual = (id: string) => {
    let at = id;
    for (let next = ids.get(at); next !== undefined; next = ids.get(at)) at = next;
    return at;
  };
  /** Whether `item` is the one called `id`. The view can still hold the address it had before. */
  const is = (item: { id: string }, id: string) => item.id === actual(id) || item.id === id;
  const moved = (from: string, to: string) => {
    // What lives at an address now has not moved on from it, even if a server reuses the address.
    ids.delete(to);
    if (from !== to) ids.set(from, to);
  };
  /** How many times a reload has brought a version of a record that this page did not write. */
  const versions = new Map<string, number>();
  const versionOf = (id: string) => versions.get(actual(id)) ?? 0;
  /**
   * Read the pod again. A record that can't be read now stays as it was, so that a failed
   * request never takes away what someone is reading or editing.
   */
  async function reload(attempt: TripSnapshot = confirmed) {
    const before = confirmed;
    confirmed = await store.load(before);
    function compare<T extends { id: string }>(
      records: (snapshot: TripSnapshot) => T[],
      same: (a: T, b: T) => boolean,
    ) {
      const find = (snapshot: TripSnapshot, id: string) =>
        records(snapshot).find((item) => item.id === id);
      for (const now of records(confirmed)) {
        const was = find(before, now.id);
        const tried = find(attempt, now.id);
        // Holding what this page tried to save is no news either.
        if (was && !same(was, now) && !(tried && same(tried, now)))
          versions.set(now.id, versionOf(now.id) + 1);
      }
    }
    compare(({ trips }) => trips, sameTrip);
    compare(({ reservations }) => reservations, sameBooking);
  }
  const publish = (error?: string) => {
    if (!alive) return;
    view = {
      ...pending.reduce((snapshot, op) => op.apply(snapshot), confirmed),
      saving: pending.length,
      error,
    };
    for (const listener of listeners) listener();
  };
  async function drain(next: Pending) {
    let error: string | undefined;
    let settled = () => next.onSaved?.();
    try {
      confirmed = await next.persist(confirmed);
    } catch (cause) {
      let latest = true;
      if (
        cause instanceof PartialMoveError ||
        cause instanceof UnconfirmedWriteError ||
        overtaken(cause)
      ) {
        try {
          await reload(next.apply(confirmed));
          latest = !(confirmed.incomplete || confirmed.outdated);
        } catch {
          // Keep the last confirmed view until a reload succeeds.
          latest = false;
        }
      }
      error = explain(cause, !!next.restores, latest);
      if (alive) onFailure(error);
      settled = () => next.onFailed?.(cause);
    }
    pending = pending.slice(1);
    if (!pending.length) onBusy(false);
    publish(error);
    if (alive) settled();
    const following = pending[0];
    if (following) void drain(following);
  }
  function enqueue(operation: Pending) {
    const start = !pending.length;
    pending.push(operation);
    if (start) onBusy(true);
    publish();
    if (start) void drain(operation);
  }
  /** `opened` is the `version` of the trip that the person was shown when they began. */
  function edit(id: string, patch: Partial<Omit<Trip, "id" | "etag">>, opened?: number) {
    const apply = (snapshot: TripSnapshot): TripSnapshot => ({
      ...snapshot,
      trips: snapshot.trips.map((trip) =>
        trip.id === actual(id) || trip.id === id ? { ...trip, ...patch } : trip,
      ),
    });
    enqueue({
      apply,
      persist: async (snapshot) => {
        const draft = apply(snapshot).trips.find((trip) => trip.id === actual(id));
        if (!draft) throw new Error("Trip no longer exists");
        if (opened !== undefined && opened !== versionOf(id)) throw new ChangedSinceOpenedError();
        const saved = await store.saveTrip(draft);
        return {
          ...snapshot,
          trips: snapshot.trips.map((trip) => (trip.id === actual(id) ? saved : trip)),
        };
      },
    });
  }
  /** `all`, and those of `more` that it doesn't have yet. */
  const merged = (all: readonly Reservation[], more: readonly Reservation[]) => [
    ...all,
    ...more.filter((item) => !all.some(({ id }) => id === item.id)),
  ];
  const onto = (trip: Trip, items: readonly Reservation[]) => ({
    ...trip,
    reservations: [...new Set([...trip.reservations, ...items.map(({ id }) => id)])],
  });
  const showOn = (
    snapshot: TripSnapshot,
    tripId: string,
    items: readonly Reservation[],
  ): TripSnapshot => ({
    ...snapshot,
    reservations: merged(snapshot.reservations, items),
    trips: snapshot.trips.map((trip) =>
      trip.id === actual(tripId) || trip.id === tripId ? onto(trip, items) : trip,
    ),
  });
  /** Save bookings on a trip. `create` get a new document each; `link` have one already. */
  async function saveOn(
    snapshot: TripSnapshot,
    trip: Trip,
    create: readonly Reservation[],
    link: readonly Reservation[],
  ): Promise<TripSnapshot> {
    const added: Reservation[] = [];
    try {
      for (const item of create) added.push(await store.addReservation(bookingInput(item)));
      const saved = await store.saveTrip(onto(trip, [...link, ...added]));
      for (const [at, item] of create.entries()) moved(item.id, added[at]?.id as string);
      return {
        ...snapshot,
        trips: snapshot.trips.map((entry) => (entry.id === saved.id ? saved : entry)),
        reservations: merged(snapshot.reservations, [...link, ...added]),
      };
    } catch (error) {
      // The trip PUT may have committed (link saved): deleting the bookings then
      // would leave dangling links. Compensate only on a definite refusal.
      if (!(error instanceof UnconfirmedWriteError))
        for (const reservation of added) {
          try {
            await store.deleteReservation(reservation);
          } catch {
            /* Best-effort compensation. */
          }
        }
      throw error;
    }
  }
  /** Put bookings on a trip, shown at once. */
  function put(tripId: string, create: readonly Reservation[], link: readonly Reservation[]) {
    enqueue({
      apply: (snapshot) => showOn(snapshot, tripId, [...create, ...link]),
      persist: async (snapshot) => {
        const trip = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!trip) throw new Error("Trip no longer exists");
        return saveOn(snapshot, trip, create, link);
      },
    });
  }
  /**
   * The way back from a deletion: `tripId` gets `bookings` again, after the trip itself if `whole`.
   * Only what is missing is added. A try that failed may still have reached the pod, so the next
   * one reads the pod first and takes up what it finds there.
   */
  function undoFor(
    tripId: string,
    bookings: readonly Reservation[],
    whole: boolean,
    deletion: Deletion,
  ): Undo {
    const has = (records: readonly { id: string }[], id: string) =>
      records.some((record) => record.id === actual(id));
    /** One that an earlier try made: it looks right and wasn't there before the deletion. */
    const made = <T extends { id: string }>(
      records: readonly T[],
      before: readonly T[],
      fits: (record: T) => boolean,
    ) =>
      deletion.unsure
        ? records.find((item) => fits(item) && !before.some(({ id }) => id === item.id))
        : undefined;
    const shown = () => bookings.map((item) => ({ ...item, id: actual(item.id) }));
    const deletedTrip = () => deletion.before.trips.find(({ id }) => id === actual(tripId));
    async function bringTripBack(missing: readonly Reservation[]) {
      const trip = deletedTrip();
      if (!whole || !trip || has(confirmed.trips, tripId)) return;
      const again = made(
        confirmed.trips,
        deletion.before.trips,
        (other) => (!trip.created || other.created === trip.created) && sameTrip(other, trip),
      );
      if (again) return moved(trip.id, again.id);
      const { etag: _etag, ...rest } = trip;
      const saved = await store.saveTrip({
        ...rest,
        reservations: trip.reservations
          .map(actual)
          .filter((id) => !id.startsWith("pending:") && !missing.some((item) => item.id === id)),
      });
      moved(trip.id, saved.id);
      // Back already, whatever becomes of its bookings.
      confirmed = { ...confirmed, trips: [...confirmed.trips, saved] };
    }
    async function putBack(): Promise<TripSnapshot> {
      if (deletion.unsure) {
        await reload();
        // Adding now could make a second copy of what this read missed.
        if (confirmed.incomplete) throw new UncheckedError();
      }
      const create: Reservation[] = [];
      const link: Reservation[] = [];
      for (const item of shown()) {
        // One that never reached the pod has nothing to go back to.
        if (item.id.startsWith("pending:")) continue;
        // As it was in the pod, which can differ from what was on screen. One that had gone
        // from there before the deletion was deleted somewhere else, and stays deleted.
        const original = deletion.before.reservations.find(({ id }) => id === item.id);
        const found =
          confirmed.reservations.find(({ id }) => id === item.id) ??
          (store.owns(item)
            ? original &&
              made(
                confirmed.reservations.filter((other) => !link.includes(other)),
                deletion.before.reservations,
                (other) => store.owns(other) && sameDetails(other, original),
              )
            : item);
        if (found) {
          moved(item.id, found.id);
          link.push(found);
        } else if (original) create.push(original);
      }
      const there = has(confirmed.trips, tripId);
      await bringTripBack(create);
      const trip = confirmed.trips.find((entry) => entry.id === actual(tripId));
      if (!trip) throw new NoTripError(link.some((item) => store.owns(item)));
      return !create.length && link.every(({ id }) => trip.reservations.includes(id))
        ? // A read since the deletion leaves out those from mail while no trip has them.
          { ...confirmed, reservations: merged(confirmed.reservations, there ? [] : link) }
        : saveOn(confirmed, trip, create, link);
    }
    return (onSaved, onFailed) => {
      deletion.undone = true;
      enqueue({
        restores: true,
        onSaved,
        onFailed: () => {
          deletion.unsure = true;
          onFailed?.();
        },
        apply: (snapshot) => {
          const trip = deletedTrip();
          return showOn(
            whole && trip && !has(snapshot.trips, tripId)
              ? { ...snapshot, trips: [...snapshot.trips, trip] }
              : snapshot,
            tripId,
            shown(),
          );
        },
        persist: async () => {
          try {
            return await putBack();
          } catch (cause) {
            if (!overtaken(cause)) throw cause;
            // The trip was changed somewhere else, or here after leaving Trips and coming back,
            // when nobody would see this fail. Once more, on the trip as it is now.
            deletion.unsure = true;
            return putBack();
          }
        },
      });
    };
  }
  function addBookings(tripId: string, inputs: readonly ReservationInput[]) {
    // Mirror the store's result: a booking in the owner-only manual container that
    // claims no email trust is trusted (isTrusted), so the pending copy must not show
    // the unverified badge or rank below a trusted duplicate while it saves.
    const create = inputs.map(
      (input): Reservation => ({
        ...input,
        id: `pending:${crypto.randomUUID()}`,
        ...(input.trust === undefined ? { origin: "manual" as const } : {}),
      }),
    );
    put(tripId, create, []);
  }
  /** The bookings among `linked` that Trips keeps for this trip alone, so nothing else needs them. */
  const ownedOnlyBy = (snapshot: TripSnapshot, tripId: string, linked: readonly string[]) =>
    snapshot.reservations.filter(
      (item) =>
        linked.includes(item.id) &&
        store.owns(item) &&
        !snapshot.trips.some((trip) => trip.id !== tripId && trip.reservations.includes(item.id)),
    );
  /**
   * Which of `owned` may be deleted, once their trip no longer points at them. The view can be
   * old: another tab or device may have put one on a second trip, so the trips are read again.
   * `unsure` are those that nobody can tell about, which are kept. None may go once `deletion`
   * has been undone.
   */
  async function unused(
    owned: readonly Reservation[],
    deletion: Deletion,
  ): Promise<{ free: Reservation[]; unsure: Reservation[] }> {
    if (!owned.length || deletion.undone) return { free: [], unsure: [] };
    const { ids: used, complete } = await store.bookingsInUse();
    if (deletion.undone) return { free: [], unsure: [] };
    const free = owned.filter((item) => !used.has(item.id));
    return complete ? { free, unsure: [] } : { free: [], unsure: free };
  }
  /**
   * Take a booking off a trip. One the person added is deleted with it; one from the mail
   * connector keeps its own document. Returns the way back.
   */
  function removeBooking(reservationId: string, tripId: string): Undo {
    const selected = view.reservations.find((item) => is(item, reservationId));
    const trip = view.trips.find((entry) => is(entry, tripId));
    // Every document that confirms the same booking: leaving one would bring it straight back.
    const same = view.reservations.filter(
      (item) =>
        selected &&
        standsFor(selected, item) &&
        (item === selected || trip?.reservations.includes(item.id)),
    );
    const without = (entry: Trip) => {
      const drop = new Set(same.flatMap(({ id }) => [id, actual(id)]));
      return { ...entry, reservations: entry.reservations.filter((id) => !drop.has(id)) };
    };
    const deletion: Deletion = { before: view, unsure: false };
    enqueue({
      onFailed: (cause) => {
        deletion.unsure = cause instanceof UnconfirmedWriteError;
      },
      apply: (snapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((entry) => (is(entry, tripId) ? without(entry) : entry)),
      }),
      persist: async (snapshot) => {
        const before = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!before) throw new Error("Trip no longer exists");
        deletion.before = snapshot;
        if (deletion.undone) return snapshot;
        const saved = await store.saveTrip(without(before));
        const { free: doomed, unsure } = await unused(
          ownedOnlyBy(
            snapshot,
            before.id,
            same.map(({ id }) => actual(id)),
          ),
          deletion,
        );
        if (unsure.length && alive)
          onFailure(
            "The booking is off this trip, but its details are still in your pod because we couldn't check whether another trip uses them. You can find them in Drive, in trips/reservations.",
          );
        const removed: Reservation[] = [];
        for (const [at, item] of doomed.entries()) {
          if (deletion.undone) break;
          try {
            await store.removeReservation(item);
            removed.push(item);
          } catch (error) {
            // One document is gone already, or this one may be: only a reload can tell.
            if (at || error instanceof UnconfirmedWriteError)
              throw new UnconfirmedWriteError(error);
            try {
              await store.saveTrip({ ...before, etag: saved.etag });
            } catch (failure) {
              throw new UnconfirmedWriteError(failure);
            }
            throw error;
          }
        }
        return {
          ...snapshot,
          trips: snapshot.trips.map((entry) => (entry.id === saved.id ? saved : entry)),
          reservations: snapshot.reservations.filter((item) => !removed.includes(item)),
        };
      },
    });
    return undoFor(tripId, same, false, deletion);
  }
  return {
    getSnapshot: () => view,
    resolveId: actual,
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
    /** Which version of a trip or booking is on screen: hand it to `edit` or `editBooking`. */
    version: versionOf,
    /** Why a change to a trip or booking can't be saved, before it is even tried. */
    refusal(id: string, opened: number): "changed" | "deleted" | undefined {
      const there = [...view.trips, ...view.reservations].some(
        (item) => item.id === actual(id) || item.id === id,
      );
      if (!there) return "deleted";
      return opened === versionOf(id) ? undefined : "changed";
    },
    edit,
    add(trip: Trip) {
      enqueue({
        apply: (snapshot) => ({ ...snapshot, trips: [...snapshot.trips, trip] }),
        persist: async (snapshot) => {
          const saved = await store.saveTrip(trip);
          moved(trip.id, saved.id);
          return { ...snapshot, trips: [...snapshot.trips, saved] };
        },
      });
    },
    addBookings,
    addBooking: (tripId: string, input: ReservationInput) => addBookings(tripId, [input]),
    /** Put bookings that already have a document of their own (from mail) on a trip. */
    link: (tripId: string, items: readonly Reservation[]) => put(tripId, [], items),
    removeBooking,
    editBooking(reservationId: string, input: ReservationInput, opened?: number) {
      enqueue({
        apply: (snapshot) => ({
          ...snapshot,
          reservations: snapshot.reservations.map((item) =>
            item.id === actual(reservationId) || item.id === reservationId
              ? { ...input, id: item.id, ...(input.trust ? {} : { origin: "manual" as const }) }
              : item,
          ),
        }),
        persist: async (snapshot) => {
          const current = snapshot.reservations.find((item) => item.id === actual(reservationId));
          if (!current) throw new Error("Booking no longer exists");
          if (opened !== undefined && opened !== versionOf(reservationId))
            throw new ChangedSinceOpenedError();
          const saved = await store.updateReservation(current, input);
          return {
            ...snapshot,
            reservations: snapshot.reservations.map((item) => (item === current ? saved : item)),
          };
        },
      });
    },
    /**
     * Delete a trip and the bookings kept for it alone. Bookings from mail stay where they are.
     * Returns the way back, which gives the trip and those bookings new documents.
     */
    removeTrip(id: string): Undo {
      const shown = view.trips.find((trip) => is(trip, id));
      const bookings = view.reservations.filter((item) => shown?.reservations.includes(item.id));
      const deletion: Deletion = { before: view, unsure: false };
      enqueue({
        onFailed: (cause) => {
          deletion.unsure = cause instanceof UnconfirmedWriteError;
        },
        apply: (snapshot) => ({
          ...snapshot,
          trips: snapshot.trips.filter((trip) => !is(trip, id)),
        }),
        persist: async (snapshot) => {
          const trip = snapshot.trips.find((entry) => entry.id === actual(id));
          if (!trip) throw new Error("Trip no longer exists");
          deletion.before = snapshot;
          if (deletion.undone) return snapshot;
          await store.deleteTrip(trip);
          const { free: doomed, unsure } = await unused(
            ownedOnlyBy(snapshot, trip.id, trip.reservations),
            deletion,
          );
          const kept = new Set<Reservation>(unsure);
          const removed: Reservation[] = [];
          for (const item of doomed) {
            if (deletion.undone) break;
            try {
              await store.removeReservation(item);
              removed.push(item);
            } catch {
              kept.add(item);
              // It may have gone all the same.
              deletion.unsure = true;
            }
          }
          if (kept.size && alive)
            onFailure(
              `The trip was deleted, but ${kept.size === 1 ? "one of its bookings" : `${kept.size} of its bookings`} couldn't be. You can find ${kept.size === 1 ? "it" : "them"} in Drive, in trips/reservations.`,
            );
          return {
            ...snapshot,
            trips: snapshot.trips.filter((entry) => entry !== trip),
            reservations: snapshot.reservations.filter((item) => !removed.includes(item)),
          };
        },
      });
      return shown ? undoFor(id, bookings, true, deletion) : () => {};
    },
    move(reservationId: string, fromId: string, toId: string) {
      if (fromId === toId) return;
      const selected = view.reservations.find((item) => item.id === reservationId);
      const equivalents = new Set([
        reservationId,
        ...view.reservations
          .filter((item) => selected && standsFor(selected, item))
          .map((item) => item.id),
      ]);
      const equivalent = (id: string) => equivalents.has(id) || id === actual(reservationId);
      const apply = (snapshot: TripSnapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((trip) =>
          trip.id === actual(fromId)
            ? { ...trip, reservations: trip.reservations.filter((id) => !equivalent(id)) }
            : trip.id === actual(toId)
              ? {
                  ...trip,
                  reservations: [...new Set([...trip.reservations, actual(reservationId)])],
                }
              : trip,
        ),
      });
      enqueue({
        apply,
        persist: async (snapshot) => {
          const from = snapshot.trips.find((trip) => trip.id === actual(fromId));
          const to = snapshot.trips.find((trip) => trip.id === actual(toId));
          if (!from || !to) throw new Error("Trip no longer exists");
          const target = await store.saveTrip({
            ...to,
            reservations: [...new Set([...to.reservations, actual(reservationId)])],
          });
          try {
            const source = await store.saveTrip({
              ...from,
              reservations: from.reservations.filter((id) => !equivalent(id)),
            });
            return {
              ...snapshot,
              trips: snapshot.trips.map((trip) =>
                trip.id === source.id ? source : trip.id === target.id ? target : trip,
              ),
            };
          } catch (error) {
            // The source PUT may have committed (booking already removed from it): rolling
            // the target back then would leave the booking in neither trip. Reload instead.
            if (error instanceof UnconfirmedWriteError) throw error;
            try {
              await store.saveTrip({ ...to, etag: target.etag });
            } catch {
              throw new PartialMoveError();
            }
            throw error;
          }
        },
      });
    },
    accept(trip: Trip, reservations: TripSnapshot["reservations"]) {
      const draft = { ...trip, id: `pending:${crypto.randomUUID()}` };
      enqueue({
        apply: (snapshot) => ({
          trips: [...snapshot.trips, draft],
          reservations: [
            ...new Map(
              [...snapshot.reservations, ...reservations].map((item) => [item.id, item]),
            ).values(),
          ],
        }),
        persist: async (snapshot) => {
          const saved = await store.saveTrip(draft);
          moved(draft.id, saved.id);
          return {
            ...snapshot,
            trips: [...snapshot.trips, saved],
            reservations: [
              ...new Map(
                [...snapshot.reservations, ...reservations].map((item) => [item.id, item]),
              ).values(),
            ],
          };
        },
      });
    },
  };
}
export type TripsState = ReturnType<typeof createTripsState>;
