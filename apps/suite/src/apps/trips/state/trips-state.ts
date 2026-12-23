// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  BookingChangedError,
  type Reservation,
  type ReservationInput,
  standsFor,
  type Trip,
  type TripSnapshot,
  TripsPrivacyError,
  type TripsStore,
  UnconfirmedWriteError,
} from "@jeswr/solid-trips";
import { StorageError } from "@jeswr/storage-client";

class PartialMoveError extends Error {}
export interface TripsView extends TripSnapshot {
  saving: number;
  error?: string | undefined;
}
type Pending = {
  apply(snapshot: TripSnapshot): TripSnapshot;
  persist(snapshot: TripSnapshot): Promise<TripSnapshot>;
};
/** Someone (or another tab) changed the document first, so this change was refused. */
const overtaken = (cause: unknown) =>
  cause instanceof BookingChangedError ||
  (cause instanceof StorageError && cause.code === "precondition-failed");
function explain(cause: unknown): string {
  if (cause instanceof PartialMoveError)
    return "Part of this move reached your pod. Check both trips before trying again.";
  if (cause instanceof UnconfirmedWriteError)
    return "We couldn't confirm this change reached your pod. Check your itinerary before trying again.";
  if (overtaken(cause))
    return "Couldn't save this change because it was edited somewhere else. The latest version is shown now.";
  if (cause instanceof TripsPrivacyError)
    return "Couldn't save this change because your Trips folder is shared or its sharing couldn't be checked. Look at its sharing in Drive, then try again.";
  return "Couldn't save this change. Your itinerary has been restored.";
}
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
  const moved = (from: string, to: string) => {
    // What lives at an address now has not moved on from it, even if a server reuses the address.
    ids.delete(to);
    if (from !== to) ids.set(from, to);
  };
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
    try {
      confirmed = await next.persist(confirmed);
    } catch (cause) {
      if (
        cause instanceof PartialMoveError ||
        cause instanceof UnconfirmedWriteError ||
        overtaken(cause)
      ) {
        try {
          confirmed = await store.load();
        } catch {
          /* Keep the last confirmed view until a reload succeeds. */
        }
      }
      error = explain(cause);
      if (alive) onFailure(error);
    }
    pending = pending.slice(1);
    publish(error);
    const following = pending[0];
    if (following) void drain(following);
  }
  function enqueue(operation: Pending) {
    const start = !pending.length;
    pending.push(operation);
    publish();
    if (start) void drain(operation);
  }
  function edit(id: string, patch: Partial<Omit<Trip, "id" | "etag">>) {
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
        const saved = await store.saveTrip(draft);
        return {
          ...snapshot,
          trips: snapshot.trips.map((trip) => (trip.id === actual(id) ? saved : trip)),
        };
      },
    });
  }
  const merged = (all: readonly Reservation[], more: readonly Reservation[]) => [
    ...new Map([...all, ...more].map((item) => [item.id, item])).values(),
  ];
  /**
   * Put bookings on a trip: `shown` at once, then whatever `plan` says once earlier changes have
   * settled. `create` gives a booking its own new document; `link` only points at one that exists.
   */
  function put(
    tripId: string,
    shown: readonly Reservation[],
    plan: () => { create: readonly Reservation[]; link: readonly Reservation[] },
  ) {
    const onto = (trip: Trip, items: readonly Reservation[]) => ({
      ...trip,
      reservations: [...new Set([...trip.reservations, ...items.map(({ id }) => id)])],
    });
    enqueue({
      apply: (snapshot) => ({
        ...snapshot,
        reservations: merged(snapshot.reservations, shown),
        trips: snapshot.trips.map((trip) =>
          trip.id === actual(tripId) || trip.id === tripId ? onto(trip, shown) : trip,
        ),
      }),
      persist: async (snapshot) => {
        const trip = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!trip) throw new Error("Trip no longer exists");
        const { create, link } = plan();
        if (!create.length && !link.length) return snapshot;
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
      },
    });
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
    put(tripId, create, () => ({ create, link: [] }));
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
   * `unsure` are those that nobody can tell about, which are kept.
   */
  async function unused(
    owned: readonly Reservation[],
  ): Promise<{ free: Reservation[]; unsure: Reservation[] }> {
    if (!owned.length) return { free: [], unsure: [] };
    const { ids: used, complete } = await store.bookingsInUse();
    const free = owned.filter((item) => !used.has(item.id));
    return complete ? { free, unsure: [] } : { free: [], unsure: free };
  }
  /**
   * Take a booking off a trip. One the person added is deleted with it; one from the mail
   * connector keeps its own document. Returns the way back.
   */
  function removeBooking(reservationId: string, tripId: string): () => void {
    const selected = view.reservations.find((item) => item.id === actual(reservationId));
    const trip = view.trips.find((entry) => entry.id === actual(tripId));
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
    let removed: Reservation[] | undefined;
    enqueue({
      apply: (snapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((entry) =>
          entry.id === actual(tripId) ? without(entry) : entry,
        ),
      }),
      persist: async (snapshot) => {
        const before = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!before) throw new Error("Trip no longer exists");
        const saved = await store.saveTrip(without(before));
        const { free: doomed, unsure } = await unused(
          ownedOnlyBy(
            snapshot,
            before.id,
            same.map(({ id }) => actual(id)),
          ),
        );
        if (unsure.length && alive)
          onFailure(
            "The booking is off this trip, but its details are still in your pod because we couldn't check whether another trip uses them. You can find them in Drive, in trips/reservations.",
          );
        for (const [at, item] of doomed.entries()) {
          try {
            await store.removeReservation(item);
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
        removed = doomed;
        return {
          ...snapshot,
          trips: snapshot.trips.map((entry) => (entry.id === saved.id ? saved : entry)),
          reservations: snapshot.reservations.filter((item) => !doomed.includes(item)),
        };
      },
    });
    return () =>
      put(tripId, same, () => ({
        // Nothing to put back if the removal itself failed.
        create: removed ?? [],
        link: removed
          ? same.filter((item) => !removed?.some(({ id }) => id === actual(item.id)))
          : [],
      }));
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
    link: (tripId: string, items: readonly Reservation[]) =>
      put(tripId, items, () => ({ create: [], link: items })),
    removeBooking,
    editBooking(reservationId: string, input: ReservationInput) {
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
    removeTrip(id: string): () => void {
      const shown = view.trips.find((trip) => trip.id === actual(id));
      const bookings = view.reservations.filter((item) => shown?.reservations.includes(item.id));
      let removed: Reservation[] = [];
      enqueue({
        apply: (snapshot) => ({
          ...snapshot,
          trips: snapshot.trips.filter((trip) => trip.id !== actual(id) && trip.id !== id),
        }),
        persist: async (snapshot) => {
          const trip = snapshot.trips.find((entry) => entry.id === actual(id));
          if (!trip) throw new Error("Trip no longer exists");
          await store.deleteTrip(trip);
          const { free: doomed, unsure } = await unused(
            ownedOnlyBy(snapshot, trip.id, trip.reservations),
          );
          const kept = new Set<Reservation>(unsure);
          for (const item of doomed) {
            try {
              await store.removeReservation(item);
            } catch {
              kept.add(item);
            }
          }
          if (kept.size && alive)
            onFailure(
              `The trip was deleted, but ${kept.size === 1 ? "one of its bookings" : `${kept.size} of its bookings`} couldn't be. You can find ${kept.size === 1 ? "it" : "them"} in Drive, in trips/reservations.`,
            );
          removed = doomed.filter((item) => !kept.has(item));
          return {
            ...snapshot,
            trips: snapshot.trips.filter((entry) => entry !== trip),
            reservations: snapshot.reservations.filter((item) => !removed.includes(item)),
          };
        },
      });
      return () => {
        if (!shown) return;
        const there = (snapshot: TripSnapshot) =>
          snapshot.trips.some((trip) => trip.id === actual(id));
        enqueue({
          apply: (snapshot) =>
            there(snapshot) ? snapshot : { ...snapshot, trips: [...snapshot.trips, shown] },
          persist: async (snapshot) => {
            // Nothing to put back if the deletion itself failed.
            if (there(snapshot)) return snapshot;
            const gone = new Set(removed.map((item) => item.id));
            const { etag: _etag, ...trip } = shown;
            const saved = await store.saveTrip({
              ...trip,
              reservations: trip.reservations
                .map(actual)
                .filter((link) => !gone.has(link) && !link.startsWith("pending:")),
            });
            moved(actual(id), saved.id);
            return { ...snapshot, trips: [...snapshot.trips, saved] };
          },
        });
        put(id, bookings, () => ({ create: removed, link: [] }));
      };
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
