// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  BookingChangedError,
  both,
  includes,
  isInline,
  isTrusted,
  NOBODY,
  type Readers,
  type Reservation,
  type ReservationInput,
  sameDetails,
  standsFor,
  type Trip,
  type TripSnapshot,
  TripsPrivacyError,
  UnconfirmedWriteError,
  viewing,
  without,
} from "@jeswr/solid-trips";
import { StorageError } from "@jeswr/storage-client";
import type { Unsaved } from "@/shell/lib/unsaved";
import { merged, onto, type TripsStoreWithLinks, withoutBookings } from "../lib/data/booking-links";
import {
  previousReaders,
  type SeenAudience,
  type SeenReaders,
  unreachable,
} from "../lib/data/saved";
import type { Written as Words } from "../lib/packing";
import type { TripAccess } from "../lib/sharing";

class PartialMoveError extends Error {}
/** The record is no longer what the person was looking at when they began to change it. */
class ChangedSinceOpenedError extends Error {}
/** The record was deleted somewhere else. */
class GoneError extends Error {}
/** A deleted booking has no trip to go back to. */
class NoTripError extends Error {
  /** `kept`: the booking's own document was never removed. */
  constructor(readonly kept: boolean) {
    super();
  }
}
/** Who can open something could not be changed as asked. The message is for the person. */
class SharingError extends Error {}
/** What an earlier try of an undo put back can't be read just now. */
class UncheckedError extends Error {}
/** Only unused files the owner has been shown are candidates for explicit cleanup. */
export interface KeptBookings {
  tripId: string;
  name: string;
  count: number;
  unused: readonly Reservation[];
  remove(id: string): Promise<boolean>;
  dismiss(): void;
}
export interface TripsView extends TripSnapshot {
  retained?: readonly KeptBookings[];
  saving: number;
  error?: string | undefined;
}
type Pending = {
  apply(snapshot: TripSnapshot): TripSnapshot;
  persist(snapshot: TripSnapshot): Promise<TripSnapshot>;
  /** What this changes, for someone who has left Trips when it fails. */
  of: Pick<Unsaved, "what" | "act">;
  /**
   * `persist` for another try once Trips has closed, when nobody sees what the first one left.
   * It gets the records read afresh, does only what is still missing and never replaces a newer
   * change. Default: `persist`.
   */
  again?(snapshot: TripSnapshot): Promise<TripSnapshot>;
  /** This puts back something that was deleted. */
  restores?: boolean;
  /** The records this changes, which decide whether the latest version of them is on screen. */
  about?(): readonly string[];
  /** Tells the person instead of the usual message, while Trips is open. */
  onRefused?: Refused | undefined;
  /** Notes a failure for a later try, also once Trips has closed. */
  failed?(cause: unknown): void;
  onSaved?: ((local?: boolean) => void) | undefined;
  onFailed?: (() => void) | undefined;
  /** Takes the result of a try made once Trips has closed. */
  settle?(unsaved?: Unsaved): void;
};
type Queued = Pending & { result: Promise<boolean>; complete(saved: boolean): void };
/** Told why a form's changes were not saved, once the form has closed. */
export type Refused = (message: string) => void;
/** Puts back what was deleted. It can be called again after it fails, and adds nothing twice. */
export type Undo = (onSaved?: (local: boolean) => void, onFailed?: () => void) => Promise<boolean>;
export type Removal = Undo & { saved: Promise<boolean> };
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
  /** Nothing was deleted: these are new, and may never have reached the pod. */
  unsaved?: boolean;
  /** Who could open each of the records, by the address it had. */
  readers?: Map<string, Readers>;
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
  if (cause instanceof SharingError) return cause.message;
  if (cause instanceof TripsPrivacyError && cause.reason === "readers")
    return "Couldn't save this change because someone can open this who couldn't before. Check who it's shared with, then try again.";
  if (cause instanceof TripsPrivacyError)
    return "Couldn't save this change because your Trips folder is shared, someone else can change this trip, or that couldn't be checked. Look at its sharing in Drive, then try again.";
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
const documentOf = (id: string) => id.split("#")[0] as string;
const bookingName = ({ title, provider }: ReservationInput) =>
  ["booking", title ?? provider].filter(Boolean).join(" ");
/** All that the form writes, so that it never saves over a newer version of any of it. */
const written = {
  name: true,
  destination: true,
  startDate: true,
  endDate: true,
  notes: true,
  checklist: true,
  cover: true,
} satisfies Record<
  keyof Omit<Trip, "id" | "reservations" | "inline" | "created" | "modified" | "archived" | "etag">,
  true
>;
const sameTrip = (a: Trip, b: Trip) =>
  (Object.keys(written) as (keyof typeof written)[]).every((field) => a[field] === b[field]);
const sameBooking = (a: Reservation, b: Reservation) => a.trust === b.trust && sameDetails(a, b);
/** What a person may change about a booking: everything but where it is kept. */
export function bookingInput(item: Reservation): ReservationInput {
  const { id: _id, etag: _etag, origin: _origin, ...input } = item;
  return input;
}
/** One session owns this ordered journal. Confirmed state plus pending intentions governs rollback. */
export function createTripsState(
  store: TripsStoreWithLinks,
  initial: TripSnapshot,
  onFailure: (message: string) => void,
  /** Told when changes begin to wait for the pod, and when none does, even after `dispose`. */
  onBusy: (busy: boolean) => void = () => {},
  /** Told of a change that failed after `dispose`, when `onFailure` has nobody to tell. */
  onLost: (unsaved: Unsaved) => void = () => {},
  /** Changes who can view a trip or booking. Without it, nothing here does. */
  access?: TripAccess,
  {
    keepUnsent,
    prepareTickets,
    earlierReaders,
  }: {
    /**
     * Save the difference between what is already durable and what is on screen.
     * The last confirmed records are the base for displaying the whole offline queue.
     */
    keepUnsent?:
      | ((kept: TripSnapshot, now: TripSnapshot, confirmed: TripSnapshot) => boolean)
      | undefined;
    earlierReaders?: SeenReaders | undefined;
    /** Resolve files added offline before any reservation is written to the pod. */
    prepareTickets?: ((input: ReservationInput) => Promise<ReservationInput>) | undefined;
  } = {},
) {
  let confirmed = initial;
  const retained = new Map<string, KeptBookings>();
  // Revoking an editor doesn't tell us which links that person already added.
  const shared = new Set<string>();
  function rememberSharing(trip: Trip) {
    const readers = store.readers?.(trip.id);
    if (trip.inline?.length || (readers && !includes(NOBODY, readers))) shared.add(trip.id);
  }
  const wasSharedWithOthers = (readers: SeenAudience) =>
    readers.sharedBefore || !includes(NOBODY, readers);
  for (const trip of initial.trips) {
    if (wasSharedWithOthers(previousReaders(earlierReaders, trip.id))) shared.add(trip.id);
    rememberSharing(trip);
  }
  /** A booking we created for this trip stays ours to share with it only for as long
   * as it stays on it. Someone else may have put it back after it left. */
  const addedHere = new Map<string, { trip: string; file: Reservation }>();
  function confirm(snapshot: TripSnapshot) {
    confirmed = snapshot;
    snapshot.trips.forEach(rememberSharing);
    for (const [id, { trip: on }] of addedHere)
      if (!confirmed.trips.some((trip) => trip.id === on && trip.reservations.includes(id)))
        addedHere.delete(id);
  }
  let pending: Queued[] = [];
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
  /** Remembers records as they are now. The check it returns refuses once one of them changed. */
  const asSeen = (records: readonly { id: string }[]) => {
    const seen = records.map(({ id }) => [id, versionOf(id)] as const);
    return () => {
      if (seen.some(([id, version]) => version !== versionOf(id)))
        throw new ChangedSinceOpenedError();
    };
  };
  /**
   * Read the pod again. A record that can't be read now stays as it was, so that a failed
   * request never takes away what someone is reading or editing.
   */
  async function reload(attempt: TripSnapshot = confirmed) {
    const before = confirmed;
    confirm(await store.load(before));
    noteVersions(before, attempt);
  }
  function noteVersions(
    before: Pick<TripSnapshot, "trips" | "reservations">,
    attempt: TripSnapshot,
  ) {
    function compare<T extends { id: string }>(
      records: (snapshot: Pick<TripSnapshot, "trips" | "reservations">) => T[],
      same: (a: T, b: T) => boolean,
    ) {
      const find = (snapshot: Pick<TripSnapshot, "trips" | "reservations">, id: string) =>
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
  /** The order in which this page's changes were made, by the last one saved of each field. */
  const saved = new Map<string, number>();
  let order = 0;
  const wrote = (id: string, fields: readonly string[], at: number) => {
    for (const field of fields) saved.set(`${actual(id)} ${field}`, at);
  };
  /** Whether a field has not been saved again since the change made at `at`. */
  const newest = (id: string, field: string, at: number) =>
    (saved.get(`${actual(id)} ${field}`) ?? 0) <= at;
  const tripName = (id: string) =>
    `trip ${view.trips.find((trip) => is(trip, id))?.name ?? ""}`.trim();
  /** A trip that isn't there: deleted somewhere else, unless it was never saved to begin with. */
  const missing = (id: string, message: string) =>
    actual(id).startsWith("pending:") ? new Error(message) : new GoneError(message);
  /** What to tell someone who has left Trips, with the way to try again. */
  function lost(operation: Pending, cause: unknown): Unsaved {
    const unsaved: Unsaved = { app: "Trips", ...operation.of };
    if (overtaken(cause) || cause instanceof GoneError) return { ...unsaved, changed: true };
    return {
      ...unsaved,
      detail:
        cause instanceof TripsPrivacyError
          ? cause.reason === "readers"
            ? "Someone can open it who couldn't before. Check who it's shared with, then try again."
            : "Your Trips folder is shared, someone else can change this trip, or that couldn't be checked. Look at its sharing in Drive, then try again."
          : cause instanceof NoTripError
            ? "Its trip has been deleted. Put the trip back first."
            : undefined,
      retry: () =>
        new Promise((settle) => {
          enqueue({
            ...operation,
            settle,
            persist: async (before) => {
              if (!operation.restores) await reload(operation.apply(before));
              return (operation.again ?? operation.persist)(confirmed);
            },
          });
        }),
    };
  }
  const publish = (error?: string) => {
    if (!alive) return;
    view = {
      ...pending.reduce((snapshot, op) => op.apply(snapshot), confirmed),
      saving: pending.length,
      ...(retained.size && { retained: [...retained.values()] }),
      error,
    };
    for (const listener of listeners) listener();
  };
  /** A read of the pod that no change asked for. A change waits for it, and it for none. */
  let refreshing: Promise<void> | undefined;
  // A request already sent outlives the component. Reopening waits for it even after disposal.
  let writing = Promise.resolve();
  const onDevice = new WeakSet<Promise<boolean>>();
  async function drain(next: Queued) {
    if (refreshing) await refreshing;
    let error: string | undefined;
    let settled = () => next.onSaved?.();
    let unsaved: Unsaved | undefined;
    try {
      confirm(await next.persist(confirmed));
    } catch (cause) {
      // A replay already has a durable record. Queue only later typing on an
      // outage, so the original request cannot follow a newer edit or Undo.
      if (
        alive &&
        unreachable(cause) &&
        keepUnsent?.(onDevice.has(next.result) ? next.apply(confirmed) : confirmed, view, confirmed)
      ) {
        // They are safe on this device, and shown from there from now on.
        const kept = pending;
        pending = [];
        onBusy(false);
        for (const each of kept) {
          each.complete(false);
          each.onSaved?.(true);
        }
        return;
      }
      let latest = true;
      if (
        cause instanceof PartialMoveError ||
        cause instanceof UnconfirmedWriteError ||
        overtaken(cause)
      ) {
        try {
          await reload(next.apply(confirmed));
          // A record that couldn't be read keeps its last version. Others are no matter here.
          const { stale = [], incomplete, outdated } = confirmed;
          latest = next.about
            ? !next.about().some((id) => stale.includes(actual(id)))
            : !(incomplete || outdated);
        } catch {
          // Keep the last confirmed view until a reload succeeds.
          latest = false;
        }
      }
      error = explain(cause, !!next.restores, latest);
      next.failed?.(cause);
      if (alive) (next.onRefused ?? onFailure)(error);
      else unsaved = lost(next, cause);
      settled = () => next.onFailed?.();
    }
    pending = pending.slice(1);
    if (!pending.length) onBusy(false);
    publish(error);
    next.complete(error === undefined);
    if (alive) settled();
    if (next.settle) next.settle(unsaved);
    else if (unsaved) onLost(unsaved);
    const following = pending[0];
    if (following) await drain(following);
  }
  function enqueue(operation: Pending) {
    // Replay needs this request's result, even if another request is already waiting.
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const next = { ...operation, result: promise, complete: resolve };
    const start = !pending.length;
    pending.push(next);
    if (start) onBusy(true);
    publish();
    if (start) writing = drain(next);
    return promise;
  }
  /** `opened` is the `version` of the trip that the person was shown when they began. */
  function edit(
    id: string,
    patch: Partial<Omit<Trip, "id" | "etag">>,
    opened?: number,
    onRefused?: Refused,
  ) {
    const at = ++order;
    const seen = opened ?? versionOf(id);
    const save = async (snapshot: TripSnapshot, change: typeof patch, expected?: number) => {
      const trip = snapshot.trips.find((trip) => trip.id === actual(id));
      if (!trip) throw missing(id, "Trip no longer exists");
      if (expected !== undefined && expected !== versionOf(id)) throw new ChangedSinceOpenedError();
      const written = await store.saveTrip({ ...trip, ...change });
      wrote(id, Object.keys(change), at);
      return {
        ...snapshot,
        trips: snapshot.trips.map((trip) => (trip.id === actual(id) ? written : trip)),
      };
    };
    return enqueue({
      of: { what: tripName(id) },
      about: () => [id],
      onRefused,
      apply: (snapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((trip) =>
          trip.id === actual(id) || trip.id === id ? { ...trip, ...patch } : trip,
        ),
      }),
      persist: (snapshot) => save(snapshot, patch, opened),
      again: async (snapshot) => {
        // These words were made of ones without a change to them that has been saved since.
        if (Object.keys(patch).some((field) => !newest(id, `${field} line`, at)))
          throw new ChangedSinceOpenedError();
        const change = Object.fromEntries(
          Object.entries(patch).filter(([field]) => newest(id, field, at)),
        );
        return Object.keys(change).length ? save(snapshot, change, seen) : snapshot;
      },
    });
  }
  /**
   * Changes part of a trip's notes or packing list. `change` is handed the trip that the pod holds
   * when it is saved, so that whatever else was written there meanwhile stays.
   */
  function editWords(id: string, change: (now: Words) => Words, onRefused?: Refused) {
    const at = ++order;
    /** What was last sent, which may have arrived even if no answer did. */
    let sent: Words | undefined;
    let fields: (keyof Words)[] = [];
    const next = (trip: Trip): Words => {
      const { notes, checklist } = change({ notes: trip.notes, checklist: trip.checklist });
      return { notes, checklist };
    };
    const differing = (a: Words, b: Words) =>
      (["notes", "checklist"] as const).filter((field) => a[field] !== b[field]);
    const save = async (snapshot: TripSnapshot) => {
      const trip = snapshot.trips.find((trip) => trip.id === actual(id));
      if (!trip) throw missing(id, "Trip no longer exists");
      const words = next(trip);
      const changed = differing(words, trip);
      const arrived = sent && !differing(sent, trip).some((field) => fields.includes(field));
      if (!changed.length || arrived) return snapshot;
      sent = words;
      fields = changed;
      const written = await store.saveTrip({ ...trip, ...words });
      wrote(
        id,
        changed.map((field) => `${field} line`),
        at,
      );
      return {
        ...snapshot,
        trips: snapshot.trips.map((entry) => (entry === trip ? written : entry)),
      };
    };
    return enqueue({
      of: { what: tripName(id) },
      about: () => [id],
      onRefused,
      apply: (snapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((trip) => (is(trip, id) ? { ...trip, ...next(trip) } : trip)),
      }),
      persist: async (snapshot) => {
        try {
          return await save(snapshot);
        } catch (cause) {
          if (!overtaken(cause)) throw cause;
          // Once more, on the words as they are now.
          await reload();
          return save(confirmed);
        }
      },
      again: async (snapshot) => {
        // The form saved its notes since, and they were made with this change in them.
        if (fields.some((field) => !newest(id, field, at))) return snapshot;
        if (fields.some((field) => !newest(id, `${field} line`, at)))
          throw new ChangedSinceOpenedError();
        return save(snapshot);
      },
    });
  }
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
  const addedTo = (id: string, tripId?: string) => {
    const on = addedHere.get(actual(id))?.trip;
    return on !== undefined && (tripId === undefined || actual(on) === actual(tripId));
  };
  const saveLinked = (trip: Trip, links: readonly Reservation[]) =>
    store.saveLinked ? store.saveLinked(trip, links) : store.saveTrip(trip);

  /** Create new booking documents and link the ones that already exist. */
  async function saveOn(
    snapshot: TripSnapshot,
    trip: Trip,
    create: readonly Reservation[],
    link: readonly Reservation[],
    exact = false,
  ): Promise<TripSnapshot> {
    const added: Reservation[] = [];
    const written: Reservation[] = [];
    try {
      for (const item of create) {
        const input = bookingInput(item);
        const ready = prepareTickets ? await prepareTickets(input) : input;
        // A retry can find the file from its first attempt, before the trip was linked.
        // Reuse only the exact private booking. Its file was not created in this request,
        // so it cannot be removed on a refusal or automatically shared with the trip.
        const previous = exact && snapshot.reservations.find(({ id }) => id === item.id);
        if (previous) {
          const readers = store.readers(previous.id);
          if (
            !store.owns(previous) ||
            previous.origin !== "manual" ||
            !readers ||
            !includes(NOBODY, readers) ||
            snapshot.trips.some((entry) => entry.reservations.includes(previous.id)) ||
            !sameBooking(previous, { ...ready, id: item.id })
          )
            throw new BookingChangedError();
          added.push(previous);
          continue;
        }
        const saved = await (item.id.startsWith("pending:")
          ? store.addReservation(ready)
          : exact
            ? store.addReservation(ready, item.id, { exact })
            : // One that was deleted goes back where it was.
              store.addReservation(ready, item.id));
        written.push(saved);
        added.push(saved);
      }
      const saved = await saveLinked(onto(trip, [...link, ...added]), link);
      for (const [at, item] of create.entries()) moved(item.id, added[at]?.id as string);
      for (const file of written) addedHere.set(file.id, { trip: saved.id, file });
      return {
        ...snapshot,
        trips: snapshot.trips.map((entry) => (entry.id === saved.id ? saved : entry)),
        reservations: merged(snapshot.reservations, [...link, ...added]),
      };
    } catch (error) {
      // The trip PUT may have committed (link saved): deleting the bookings then
      // would leave dangling links. Compensate only on a definite refusal.
      if (!(error instanceof UnconfirmedWriteError))
        for (const reservation of written) {
          try {
            await store.deleteReservation(reservation);
          } catch {
            /* Best-effort compensation. */
          }
        }
      throw error;
    }
  }
  /** A reservation loaded from Trips must still exist after any refresh ahead of this
   * write. A result just returned by a Mail scan may not be in the trip list yet. */
  function requireBooking(snapshot: TripSnapshot, item: Reservation) {
    if (store.owns(item) && !snapshot.reservations.some((entry) => is(entry, item.id)))
      throw new GoneError();
  }
  /** Put bookings on a trip, shown at once. */
  function put(
    tripId: string,
    create: readonly Reservation[],
    link: readonly Reservation[],
    onRefused?: Refused,
  ) {
    const all = [...create, ...link];
    const known = link.filter((item) => view.reservations.some((entry) => is(entry, item.id)));
    const [first] = all;
    const withThese = (snapshot: TripSnapshot): TripSnapshot => ({
      ...snapshot,
      reservations: [...snapshot.reservations, ...create],
    });
    const lost: Deletion = { before: withThese(view), unsure: true, unsaved: true };
    return enqueue({
      of: {
        // A trip that isn't saved yet is what they wait for, so they are retried after it.
        what: actual(tripId).startsWith("pending:")
          ? tripName(tripId)
          : all.length === 1
            ? bookingName(first as Reservation)
            : `${all.length} bookings for ${tripName(tripId)}`,
      },
      about: () => [tripId],
      onRefused,
      again: () => wayBack(tripId, all, false, lost)(),
      apply: (snapshot) => showOn(snapshot, tripId, [...create, ...link]),
      persist: async (snapshot) => {
        const trip = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!trip) throw missing(tripId, "Trip no longer exists");
        for (const item of known) requireBooking(snapshot, item);
        lost.before = withThese(snapshot);
        return saveOn(snapshot, trip, create, link, true);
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
    const [first] = bookings;
    const trip = deletion.before.trips.find((item) => is(item, tripId));
    const what = whole && trip ? `trip ${trip.name}` : first ? bookingName(first) : "booking";
    return (onSaved, onFailed) => {
      deletion.undone = true;
      if (whole) retained.delete(actual(tripId));
      return enqueue({
        of: { what, act: "put back" },
        restores: true,
        onSaved: (local) => onSaved?.(!!local || "offline" in store),
        onFailed,
        failed: () => {
          deletion.unsure = true;
        },
        apply: (snapshot) => {
          const trip = deletion.before.trips.find(({ id }) => id === actual(tripId));
          return showOn(
            whole && trip && !snapshot.trips.some(({ id }) => id === actual(tripId))
              ? { ...snapshot, trips: [...snapshot.trips, trip] }
              : snapshot,
            tripId,
            bookings.map((item) => ({ ...item, id: actual(item.id) })),
          );
        },
        persist: wayBack(tripId, bookings, whole, deletion),
      });
    };
  }
  /** Writes what is missing of these, as `undoFor` says. */
  function wayBack(
    tripId: string,
    bookings: readonly Reservation[],
    whole: boolean,
    deletion: Deletion,
  ): () => Promise<TripSnapshot> {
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
      // It goes back where it was, so that a link to it works again.
      const saved = await store.saveTrip({
        ...rest,
        reservations: trip.reservations
          .map(actual)
          .filter((id) => !id.startsWith("pending:") && !missing.some((item) => item.id === id)),
      });
      moved(trip.id, saved.id);
      // What is inside the document went with it.
      for (const { id } of trip.inline ?? [])
        moved(id, `${documentOf(saved.id)}#${id.split("#")[1]}`);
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
        const pending = item.id.startsWith("pending:");
        if (pending && !deletion.unsaved) continue;
        // As it was in the pod, which can differ from what was on screen. One that had gone
        // from there before the deletion was deleted somewhere else, and stays deleted.
        const original = deletion.before.reservations.find(({ id }) => id === item.id);
        const found =
          confirmed.reservations.find(({ id }) => id === item.id) ??
          (pending || store.owns(item)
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
      if (whole) {
        const current = confirmed.trips.find((item) => item.id === actual(tripId));
        const removed = deletion.before.trips.find((item) => actual(item.id) === actual(tripId));
        if (
          current &&
          removed &&
          (!sameTrip(current, removed) ||
            (removed.created && current.created !== removed.created) ||
            current.reservations.some((id) => !removed.reservations.map(actual).includes(id)))
        ) {
          throw new SharingError(
            "The trip at this address has changed. Check it before putting any bookings back.",
          );
        }
      }
      const there = has(confirmed.trips, tripId);
      await bringTripBack(create);
      const trip = confirmed.trips.find((entry) => entry.id === actual(tripId));
      if (!trip) throw new NoTripError(link.some((item) => store.owns(item)));
      const linked = link.map((item) => ({ ...item, id: actual(item.id) }));
      return !create.length && linked.every(({ id }) => trip.reservations.includes(id))
        ? // A read since the deletion leaves out those from mail while no trip has them.
          { ...confirmed, reservations: merged(confirmed.reservations, there ? [] : linked) }
        : saveOn(confirmed, trip, create, linked);
    }
    return async () => {
      let back: TripSnapshot;
      try {
        back = await putBack();
      } catch (cause) {
        if (!overtaken(cause)) throw cause;
        // The trip was changed somewhere else, or here after leaving Trips and coming back,
        // when nobody would see this fail. Once more, on the trip as it is now.
        deletion.unsure = true;
        back = await putBack();
      }
      await shareAgain(tripId, deletion, back.reservations);
      return back;
    };
  }
  const isShared = (readers: Readers | undefined) => !!readers && !includes(NOBODY, readers);
  /** Notes who could open these, for the undo of their deletion. */
  const noteReaders = (deletion: Deletion, ids: readonly string[]) => {
    if (!access) return;
    deletion.readers ??= new Map();
    for (const id of ids) {
      const readers = store.readers(id);
      if (readers && isShared(readers)) deletion.readers.set(id, readers);
    }
  };
  /**
   * Gives back the access that a deletion ended, to the trip first. A booking gets back no more
   * than who can open the trip now, which may have been closed to someone since. Everything is
   * back already, and private, so a failure here is only told.
   */
  async function shareAgain(tripId: string, deletion: Deletion, bookings: readonly Reservation[]) {
    const before = deletion.readers;
    if (!access || !before?.size) return;
    const failed = new Set<string>();
    const trip = actual(tripId);
    const wanted = [...before].map(([id, readers]) => ({ id: actual(id), readers }));
    wanted.sort((a, b) => Number(b.id === trip) - Number(a.id === trip));
    await store.look([trip, ...wanted.map(({ id }) => id)]);
    for (const { id, readers } of wanted) {
      // Restore only named grants the booking actually had. A link allowed people to
      // read, but gave none of them a lasting grant in their own name.
      const still = store.readers(trip) ?? NOBODY;
      const allowed =
        id === trip
          ? readers
          : {
              people: readers.people.filter((webId) => still.link || still.people.includes(webId)),
              editors: [],
              link: readers.link && still.link,
            };
      try {
        const now = store.readers(id);
        if (!now || !includes(now, allowed)) {
          if (id !== trip) {
            // A surviving booking can have private changes made since the deletion.
            const item = bookings.find(
              (booking) =>
                booking.id === id &&
                deletion.before.reservations.some(
                  (previous) => actual(previous.id) === id && sameBooking(previous, booking),
                ),
            );
            if (!item) throw new Error("Booking no longer matches the one that was shared");
            await store.prepareBookingShare(item);
          }
          await access.give(documentOf(id), allowed);
          await store.look([id]);
        }
      } catch {
        // Told below, by who can open it.
      }
      const now = store.readers(id);
      if (!now || !includes(now, readers)) failed.add(id);
    }
    before.clear();
    if (!failed.size) return;
    if (alive)
      onFailure(
        failed.has(trip)
          ? "The trip is back, but not everyone who could open it can open it now. Choose Share to look at who has access."
          : "It's back, but not everyone who could open it can open it now. Look at the trip to share it again.",
      );
    else
      onLost({
        app: "Trips",
        what: `sharing of ${tripName(tripId)}`,
        act: "put back",
        detail: "It is back in your trips. Open it to share it again.",
      });
  }
  /** A trip can gain or lose a booking or a reader on another device. Only a current link
   * and a current grant can justify keeping access through that trip. */
  async function checkBookingAccess(items: readonly Reservation[]) {
    const { trips } = await store.bookingLinks();
    const on = (item: Reservation) => trips.get(item.id) ?? [];
    await store.look(items.flatMap((item) => [item.id, ...on(item)]));
    return (readers: Readers, item: Reservation) =>
      on(item).reduce(
        (rest, url) => without(rest, viewing(store.readers(url) ?? NOBODY)),
        // Nobody edits a booking, so an editor of a trip is one more who can view it.
        viewing(readers),
      );
  }
  /**
   * Bookings that have left a trip are closed to the people who could open them there, except
   * those who can open another trip that has them.
   */
  async function closeTo(from: string, items: readonly Reservation[], deletion?: Deletion) {
    if (!access) return;
    const left = store.readers(from);
    const owned = items.filter((item) => store.owns(item));
    if (!owned.length || (left && !isShared(left))) return;
    // What was read before can be old, so nothing is taken for closed on the strength of it.
    const unlisted = await checkBookingAccess(owned);
    let failed = 0;
    let unsure = false;
    for (const item of owned) {
      const before = store.readers(item.id);
      // Where it isn't known who could open the trip, anyone who can open only this may be one.
      const from = left ?? before;
      const gone = from && unlisted(from, item);
      const open = (now: Readers) => !gone || isShared(both(now, gone));
      if (gone && (!isShared(gone) || (before && !open(before)))) continue;
      if (left && gone)
        try {
          const taken = await access.take(documentOf(item.id), gone);
          if (deletion && isShared(taken)) {
            deletion.readers ??= new Map();
            deletion.readers.set(item.id, taken);
          }
        } catch {
          // Told below, by who can open it.
        }
      await store.look([item.id]);
      const now = store.readers(item.id);
      if (now && !open(now)) continue;
      failed++;
      if (!now || !left) unsure = true;
    }
    if (!failed) return;
    const what = failed === 1 ? "A booking" : `${failed} bookings`;
    const can = unsure ? "may" : "can";
    const next = "Look at the sharing of trips/reservations in Drive.";
    if (alive)
      onFailure(`${what} ${can} still be opened by people this trip was shared with. ${next}`);
    else
      onLost({
        app: "Trips",
        what: failed === 1 ? "sharing of a booking" : `sharing of ${failed} bookings`,
        detail: `People the trip was shared with ${can} still open ${failed === 1 ? "it" : "them"}. ${next}`,
      });
  }
  /** Changes who can open the bookings on a trip. The itinerary stays as it is meanwhile. */
  function changeAccess(
    tripId: string,
    bookingIds: readonly string[],
    failure: string,
    change: (trip: Trip, items: Reservation[], access: TripAccess) => Promise<void>,
  ) {
    if (!access) return;
    enqueue({
      of: { what: `sharing of ${tripName(tripId)}` },
      apply: (snapshot) => snapshot,
      persist: async (snapshot) => {
        const trip = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!trip) throw missing(tripId, "Trip no longer exists");
        const wanted = bookingIds.map(actual);
        const items = snapshot.reservations.filter(
          (item) =>
            wanted.includes(item.id) && trip.reservations.includes(item.id) && store.owns(item),
        );
        try {
          await change(trip, items, access);
        } catch (cause) {
          throw cause instanceof SharingError ? cause : new SharingError(failure);
        } finally {
          await store.look([trip.id, ...items.map(({ id }) => id)]);
        }
        return snapshot;
      },
    });
  }
  function addBookings(tripId: string, inputs: readonly ReservationInput[], onRefused?: Refused) {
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
    put(tripId, create, [], onRefused);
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
    const { ids: used, complete } = await store
      .bookingsInUse()
      .catch(() => ({ ids: new Set<string>(), complete: false }));
    if (deletion.undone) return { free: [], unsure: [] };
    const free = owned.filter((item) => !used.has(item.id));
    return complete ? { free, unsure: [] } : { free: [], unsure: free };
  }
  /** Explain which files stayed in Drive. A decision to delete one of them goes
   * through the same queue as Undo and repeats the ownership, version and usage checks. */
  function keepBookings(trip: Trip, count: number, choices: Reservation[], deletion: Deletion) {
    if (!alive || deletion.undone || "offline" in store) return;
    if (!count) {
      retained.delete(trip.id);
      return;
    }
    const current = () => alive && retained.get(trip.id) === notice;
    const notice: KeptBookings = {
      tripId: trip.id,
      name: trip.name,
      count,
      unused: choices,
      dismiss() {
        if (!current()) return;
        retained.delete(trip.id);
        publish(view.error);
      },
      async remove(id) {
        const selected = choices.find((item) => item.id === id);
        if (!selected || !current()) return false;
        let removed = false;
        await enqueue({
          of: { what: bookingName(selected), act: "delete" },
          apply: (snapshot) => snapshot,
          persist: async (snapshot) => {
            const candidates = ownedOnlyBy(snapshot, trip.id, [id]);
            const { free } = await unused(candidates, deletion);
            if (!current()) return snapshot;
            const remaining = choices.filter((item) => item !== selected);
            if (!free.length) {
              keepBookings(trip, count, remaining, deletion);
              onFailure("Kept the booking because another trip may use it.");
              return snapshot;
            }
            try {
              // removeReservation reads the file again and deletes only that version.
              await store.removeReservation(selected);
            } catch {
              deletion.unsure = true;
              keepBookings(trip, count, remaining, deletion);
              onFailure(
                "Couldn't confirm the booking was deleted. Check trips/reservations in Drive.",
              );
              return snapshot;
            }
            removed = true;
            noteReaders(deletion, [id]);
            keepBookings(trip, count - 1, remaining, deletion);
            return {
              ...snapshot,
              reservations: snapshot.reservations.filter((item) => item.id !== id),
            };
          },
        });
        return removed;
      },
    };
    retained.set(trip.id, notice);
  }
  /**
   * Take a booking off a trip. One the person added is deleted with it; one from the mail
   * connector keeps its own document. Returns the way back.
   */
  function removeBooking(reservationId: string, tripId: string, exact = false): Removal {
    const selected = view.reservations.find((item) => is(item, reservationId));
    const trip = view.trips.find((entry) => is(entry, tripId));
    // Every document that confirms the same booking: leaving one would bring it straight back.
    const same = view.reservations.filter(
      (item) =>
        selected &&
        (item === selected ||
          (!exact && trip?.reservations.includes(item.id) && standsFor(selected, item))),
    );
    const without = (entry: Trip) => {
      const drop = new Set(same.flatMap(({ id }) => [id, actual(id)]));
      return withoutBookings(entry, drop);
    };
    const deletion: Deletion = { before: view, unsure: false };
    const unchanged = asSeen(same);
    const operation: Pending = {
      of: { what: selected ? bookingName(selected) : "booking", act: "delete" },
      about: () => [tripId, ...same.map(({ id }) => id)],
      failed: (cause) => {
        deletion.unsure = cause instanceof UnconfirmedWriteError;
      },
      apply: (snapshot) => ({
        ...snapshot,
        trips: snapshot.trips.map((entry) => (is(entry, tripId) ? without(entry) : entry)),
      }),
      persist: async (snapshot) => {
        const before = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!before) throw missing(tripId, "Trip no longer exists");
        deletion.before = snapshot;
        if (deletion.undone) return snapshot;
        unchanged();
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
            noteReaders(deletion, [item.id]);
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
        const trips = snapshot.trips.map((entry) => (entry.id === saved.id ? saved : entry));
        const kept = same.flatMap(({ id }) =>
          snapshot.reservations.filter((item) => item.id === actual(id) && !removed.includes(item)),
        );
        await closeTo(saved.id, kept, deletion);
        return {
          ...snapshot,
          trips,
          reservations: snapshot.reservations.filter((item) => !removed.includes(item)),
        };
      },
    };
    const saved = enqueue(operation);
    return Object.assign(undoFor(tripId, same, false, deletion), { saved });
  }
  /** Write the copy first, then replace exactly the original links in one conditional
   * trip write. Never run an interactive "delete matching bookings" against the result. */
  function replaceBooking(tripId: string, copy: Reservation, originals: readonly Reservation[]) {
    const drop = new Set(originals.map(({ id }) => id));
    const unchanged = asSeen(originals);
    const before = new Set(view.trips.find((trip) => is(trip, tripId))?.reservations);
    const instead = (trip: Trip) => withoutBookings(trip, drop);
    return enqueue({
      of: { what: bookingName(copy) },
      about: () => [tripId],
      apply: (snapshot) =>
        showOn(
          {
            ...snapshot,
            trips: snapshot.trips.map((trip) => (is(trip, tripId) ? instead(trip) : trip)),
          },
          tripId,
          [copy],
        ),
      persist: async (snapshot) => {
        const trip = snapshot.trips.find((entry) => entry.id === actual(tripId));
        if (!trip) throw missing(tripId, "Trip no longer exists");
        // If the owner chose their copy after an original disappeared, save it.
        // If the original disappeared while this request waited, ask first.
        if (originals.some(({ id }) => before.has(id) !== trip.reservations.includes(id)))
          throw new ChangedSinceOpenedError();
        unchanged();
        return saveOn(snapshot, instead(trip), [copy], [], true);
      },
    });
  }
  return {
    getSnapshot: () => view,
    finished: () => writing,
    alreadyKept(result: Promise<boolean>) {
      onDevice.add(result);
      return result;
    },
    resolveId: actual,
    owns: store.owns,
    replaceBooking,
    /** Resume an Undo after the tab that sent the removal closed. The current list has
     * already been reloaded. Never infer sharing grants from a cached trip or booking. */
    restore(tripId: string, bookings: readonly Reservation[], trip?: Trip) {
      const before = { trips: trip ? [trip] : [], reservations: [...bookings] };
      return undoFor(tripId, bookings, !!trip, { before, unsure: false })();
    },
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
    refusal(id: string, opened: number | Trip | Reservation): "changed" | "deleted" | undefined {
      const current = [...view.trips, ...view.reservations].find((item) => is(item, id));
      if (!current) return "deleted";
      const matches =
        typeof opened === "number"
          ? opened === versionOf(id)
          : "kind" in opened
            ? "kind" in current && sameBooking(opened, current)
            : "reservations" in current && sameTrip(opened, current);
      return matches ? undefined : "changed";
    },
    edit,
    editWords,
    add(input: Trip, onRefused?: Refused) {
      // Assign it before the request so a lost reply and the copy kept here agree.
      const trip = input.created ? input : { ...input, created: new Date().toISOString() };
      const lost: Deletion = { before: view, unsure: true };
      return enqueue({
        of: { what: `trip ${trip.name}` },
        onRefused,
        again: wayBack(trip.id, [], true, lost),
        apply: (snapshot) => ({ ...snapshot, trips: [...snapshot.trips, trip] }),
        persist: async (snapshot) => {
          lost.before = { ...snapshot, trips: [...snapshot.trips, trip] };
          const saved = await store.saveTrip(trip, { exact: !trip.id.startsWith("pending:") });
          moved(trip.id, saved.id);
          return { ...snapshot, trips: [...snapshot.trips, saved] };
        },
      });
    },
    addBookings,
    /** Put bookings on a trip: `create` are new, at the address they name, and `link` are saved. */
    put,
    addBooking: (tripId: string, input: ReservationInput, onRefused?: Refused) =>
      addBookings(tripId, [input], onRefused),
    /** Put bookings that already have a document of their own (from mail) on a trip. */
    link: (tripId: string, items: readonly Reservation[]) => put(tripId, [], items),
    removeBooking,
    editBooking(
      reservationId: string,
      input: ReservationInput,
      opened?: number,
      onRefused?: Refused,
    ) {
      const at = ++order;
      const seen = opened ?? versionOf(reservationId);
      const save = async (snapshot: TripSnapshot, expected?: number) => {
        const current = snapshot.reservations.find((item) => item.id === actual(reservationId));
        if (!current) throw missing(reservationId, "Booking no longer exists");
        if (expected !== undefined && expected !== versionOf(reservationId))
          throw new ChangedSinceOpenedError();
        const written = await store.updateReservation(
          current,
          prepareTickets ? await prepareTickets(input) : input,
        );
        wrote(reservationId, ["booking"], at);
        return {
          ...snapshot,
          reservations: snapshot.reservations.map((item) => (item === current ? written : item)),
        };
      };
      return enqueue({
        of: { what: bookingName(input) },
        about: () => [reservationId],
        onRefused,
        apply: (snapshot) => ({
          ...snapshot,
          reservations: snapshot.reservations.map((item) =>
            item.id === actual(reservationId) || item.id === reservationId
              ? { ...input, id: item.id, ...(input.trust ? {} : { origin: "manual" as const }) }
              : item,
          ),
        }),
        persist: (snapshot) => save(snapshot, opened),
        again: async (snapshot) =>
          newest(reservationId, "booking", at) ? save(snapshot, seen) : snapshot,
      });
    },
    /**
     * Delete a trip and the bookings kept for it alone. Bookings from mail stay where they are.
     * Returns the way back, which gives the trip and those bookings new documents.
     */
    removeTrip(id: string, earlier?: SeenAudience, shownFiles?: readonly Reservation[]): Removal {
      if (earlier && wasSharedWithOthers(earlier)) shared.add(actual(id));
      const shown = view.trips.find((trip) => is(trip, id));
      const bookings = view.reservations.filter((item) => shown?.reservations.includes(item.id));
      const deletion: Deletion = { before: view, unsure: false };
      // Inline details live in the document being deleted. Separate files can stay
      // behind for review, even if this read is the first time we can see them.
      const unchanged = asSeen([{ id }, ...bookings.filter((item) => isInline(id, item.id))]);
      const checkRetry = asSeen(bookings);
      const known = shownFiles ?? bookings;
      const operation: Pending = {
        of: { what: tripName(id), act: "delete" },
        about: () => [id, ...bookings.map((item) => item.id)],
        failed: (cause) => {
          deletion.unsure = cause instanceof UnconfirmedWriteError;
        },
        apply: (snapshot) => ({
          ...snapshot,
          trips: snapshot.trips.filter((trip) => !is(trip, id)),
        }),
        again: async (snapshot) => {
          if (!snapshot.trips.some((trip) => is(trip, id))) return snapshot;
          checkRetry();
          return operation.persist(snapshot);
        },
        persist: async (snapshot) => {
          const trip = snapshot.trips.find((entry) => entry.id === actual(id));
          if (!trip) throw missing(id, "Trip no longer exists");
          deletion.before = snapshot;
          if (deletion.undone) return snapshot;
          // The first request can wait behind a refresh just as a retry can.
          unchanged();
          const seen = new Set(shown?.reservations.map(actual));
          if (trip.reservations.some((item) => !seen.has(item)))
            throw new ChangedSinceOpenedError();
          rememberSharing(trip);
          await store.deleteTrip(trip);
          noteReaders(deletion, [trip.id]);
          // deleteTrip has just checked the trip's readers. A private trip may own
          // bookings created in another session. After sharing, require a known addition
          // here or the owner's explicit decision about an unused file.
          const readers = store.readers?.(trip.id);
          const privateTrip =
            !shared.has(trip.id) && (!access || (!!readers && !isShared(readers)));
          const { free, unsure } = await unused(
            ownedOnlyBy(snapshot, trip.id, trip.reservations),
            deletion,
          );
          const offered: Reservation[] = [];
          const kept = new Set<Reservation>(unsure);
          const removed: Reservation[] = [];
          for (const item of free) {
            if (deletion.undone) break;
            const original = known.find((file) => is(item, file.id));
            // Undo can recreate a shown booking at a new address and version here.
            // Otherwise, automatic cleanup is limited to the version the owner saw.
            const created = addedHere.get(item.id);
            const sameVersion =
              original?.etag === item.etag && original?.modified === item.modified;
            const privateFile = privateTrip && !isShared(store.readers?.(item.id));
            if (
              !original ||
              !sameBooking(original, item) ||
              (!sameVersion && created?.file !== item) ||
              (created?.trip !== trip.id && !privateFile)
            ) {
              offered.push(item);
              continue;
            }
            try {
              await store.removeReservation(item);
              noteReaders(deletion, [item.id]);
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
          const trips = snapshot.trips.filter((entry) => entry !== trip);
          const left = snapshot.reservations.filter(
            (item) => trip.reservations.includes(item.id) && !removed.includes(item),
          );
          await closeTo(trip.id, left, deletion);
          keepBookings(trip, left.filter((item) => store.owns(item)).length, offered, deletion);
          return {
            ...snapshot,
            trips,
            reservations: snapshot.reservations.filter((item) => !removed.includes(item)),
          };
        },
      };
      const saved = enqueue(operation);
      return Object.assign(shown ? undoFor(id, bookings, true, deletion) : async () => false, {
        saved,
      });
    },
    move(reservationId: string, fromId: string, toId: string) {
      // One inside the trip's own document is copied into Trips first.
      if (fromId === toId || isInline(actual(fromId), actual(reservationId))) return;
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
      const operation: Pending = {
        of: { what: selected ? bookingName(selected) : "booking", act: "move" },
        about: () => [fromId, toId],
        apply,
        again: async (snapshot) => {
          const holds = (id: string) =>
            !!snapshot.trips
              .find((trip) => trip.id === actual(id))
              ?.reservations.some((entry) => equivalent(entry));
          // Off the first trip already: this move did it, or someone took it somewhere else.
          if (holds(fromId)) return operation.persist(snapshot);
          if (holds(toId)) return snapshot;
          throw new ChangedSinceOpenedError();
        },
        persist: async (snapshot) => {
          const from = snapshot.trips.find((trip) => trip.id === actual(fromId));
          const to = snapshot.trips.find((trip) => trip.id === actual(toId));
          if (!from || !to) throw missing(from ? toId : fromId, "Trip no longer exists");
          if (selected && !selected.id.startsWith("pending:")) requireBooking(snapshot, selected);
          const target = await store.saveTrip({
            ...to,
            reservations: [...new Set([...to.reservations, actual(reservationId)])],
          });
          try {
            const source = await store.saveTrip({
              ...from,
              reservations: from.reservations.filter((id) => !equivalent(id)),
            });
            const trips = snapshot.trips.map((trip) =>
              trip.id === source.id ? source : trip.id === target.id ? target : trip,
            );
            await closeTo(
              source.id,
              snapshot.reservations.filter((item) => equivalent(item.id)),
            );
            return { ...snapshot, trips };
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
      };
      enqueue(operation);
    },
    /** Take up what others changed, unless a change made here is on its way. */
    refresh(): Promise<void> {
      if (pending.length) return Promise.resolve();
      refreshing ??= reload()
        // A failed read leaves what is shown.
        .then(
          () => publish(view.error),
          () => {},
        )
        .finally(() => {
          refreshing = undefined;
        });
      return refreshing;
    },
    /** Whether the person put this booking on a trip on this page. */
    added: addedTo,
    wasShared: (id: string) => shared.has(id),
    /** Look again at who can open a trip and what is on it, after the Share dialog. */
    async lookAgain(tripId: string) {
      const trip = view.trips.find((entry) => is(entry, tripId));
      if (!trip || !access) return;
      await store.look([
        trip.id,
        ...view.reservations
          .filter((item) => trip.reservations.includes(item.id) && store.owns(item))
          .map(({ id }) => id),
      ]);
      // The saved copy also records who could see the trip when it was opened.
      confirm({ ...confirmed, trips: [...confirmed.trips] });
      publish(view.error);
    },
    /**
     * Let everyone who can open a trip open these bookings on it too. Refused when someone can
     * open the trip who couldn't when the person was shown who can.
     */
    shareBookings(tripId: string, bookingIds: readonly string[]) {
      const shown = store.readers(actual(tripId));
      const failure =
        "Couldn't share every booking. Check your connection, then try again, or choose Share to look at who has access.";
      changeAccess(tripId, bookingIds, failure, async (trip, items, access) => {
        await store.look([trip.id, ...items.map(({ id }) => id)]);
        const latest = store.readers(trip.id);
        if (!shown || !latest) throw new Error("Not known who can open the trip");
        // An editor of the trip only ever views its bookings.
        const now = viewing(latest);
        if (!includes(shown, latest))
          throw new SharingError(
            "Nothing was shared, because someone can open this trip who couldn't before. Check who it's shared with, then try again.",
          );
        const toShare = items.filter(({ id }) => !includes(store.readers(id) ?? NOBODY, now));
        for (const item of toShare) await store.prepareBookingShare(item);
        for (const { id } of toShare) await access.give(documentOf(id), now);
        await store.look(items.map(({ id }) => id));
        if (items.some(({ id }) => !includes(store.readers(id) ?? NOBODY, now)))
          throw new Error("Not everyone can open every booking");
      });
    },
    /** Close these bookings to whoever can open no trip that they are on. */
    closeBookings(tripId: string, bookingIds: readonly string[]) {
      const failure =
        "Couldn't close every booking. Look at the sharing of trips/reservations in Drive.";
      changeAccess(tripId, bookingIds, failure, async (_trip, items, access) => {
        const unlisted = await checkBookingAccess(items);
        for (const item of items) {
          const readers = store.readers(item.id);
          if (!readers) throw new Error("Not known who can open it");
          const gone = unlisted(readers, item);
          if (isShared(gone)) await access.take(documentOf(item.id), gone);
        }
      });
    },
    /**
     * Put a copy of a booking that Mail or another app keeps on the trip instead of it, as a
     * booking of the person's own, which can be shared and edited. The first one stays where it is
     * and the copy doesn't name it.
     */
    copyBooking(reservationId: string, tripId: string) {
      const item = view.reservations.find((entry) => is(entry, reservationId));
      const trip = view.trips.find((entry) => is(entry, tripId));
      if (!item || store.owns(item) || (trip && !trip.reservations.includes(item.id))) return;
      const { source: _source, ...details } = bookingInput(item);
      const copy: Reservation = {
        ...details,
        // What an email says is no truer for being copied.
        trust: isTrusted(item) ? "verified" : "unverified",
        modified: new Date().toISOString(),
        id: `pending:${crypto.randomUUID()}`,
      };
      const originals = view.reservations.filter(
        (entry) => entry === item || (standsFor(item, entry) && !store.owns(entry)),
      );
      return replaceBooking(tripId, copy, originals);
    },
    accept(trip: Trip, reservations: TripSnapshot["reservations"]) {
      const draft = { ...trip, id: `pending:${crypto.randomUUID()}` };
      const lost: Deletion = { before: view, unsure: true };
      enqueue({
        of: { what: `trip ${trip.name}` },
        again: wayBack(draft.id, [], true, lost),
        apply: (snapshot) => ({
          trips: [...snapshot.trips, draft],
          reservations: [
            ...new Map(
              [...snapshot.reservations, ...reservations].map((item) => [item.id, item]),
            ).values(),
          ],
        }),
        persist: async (snapshot) => {
          lost.before = { ...snapshot, trips: [...snapshot.trips, draft] };
          const saved = await saveLinked(draft, reservations);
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
