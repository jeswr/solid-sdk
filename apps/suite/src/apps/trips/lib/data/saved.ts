// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * The trips last read from the pod, kept on this device so that they can be read with no
 * connection. Pending edits are kept separately, so clearing this copy leaves them intact.
 */
import {
  isTripsDocument,
  NOBODY,
  type Readers,
  type TripSnapshot,
  type TripsStore,
} from "@jeswr/solid-trips";
import { SAVED_TRIPS_PREFIX } from "./offline-key";

/** More text than this is not kept: a browser gives a site about 5 MB for everything. */
export const MAX_SAVED = 1024 * 1024;
export const savedTripsKey = (webId: string, storageUrl: string) =>
  `${SAVED_TRIPS_PREFIX}${webId}\u0000${storageUrl}`;

/** A revoked editor may have attached a booking. Remember only that sharing happened.
 * The current audience alone determines whether replay requires consent. */
export type SeenAudience = Readers & { sharedBefore?: true };
export type SeenReaders = Record<string, SeenAudience>;
export function previousReaders(seen: SeenReaders | undefined, id: string): SeenAudience {
  const before = seen?.[id];
  return before &&
    Array.isArray(before.people) &&
    Array.isArray(before.editors) &&
    typeof before.link === "boolean"
    ? before
    : NOBODY;
}

/** The audience when these records were shown. Unknown permissions never imply consent. */
export function seenReaders(
  { trips, reservations }: TripSnapshot,
  store: Pick<TripsStore, "readers">,
  wasShared?: (id: string) => boolean,
): SeenReaders {
  return Object.fromEntries(
    [...trips, ...reservations].map(({ id }) => {
      const current = store.readers(id) ?? NOBODY;
      return [id, wasShared?.(id) ? { ...current, sharedBefore: true } : current];
    }),
  );
}
export interface SavedTrips {
  snapshot: TripSnapshot;
  readers?: SeenReaders;
  /** When they were read, in milliseconds. */
  at: number;
}
type Store = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function forgetTrips(storage: Store, key: string): void {
  try {
    storage().removeItem(key);
  } catch {
    // Storage may be blocked, and then holds nothing.
  }
}
/** Replaces the copy. A read that missed something never replaces one that didn't. */
export function keepTrips(
  storage: Store,
  key: string,
  snapshot: TripSnapshot,
  at: number,
  readers?: SeenReaders,
): void {
  if (snapshot.incomplete || snapshot.outdated || snapshot.notice?.skipped) return;
  const { trips, reservations } = snapshot;
  const text = JSON.stringify({ at, trips, reservations, readers });
  try {
    if (text.length > MAX_SAVED) throw new RangeError("Too long to keep");
    storage().setItem(key, text);
  } catch {
    // The copy before it would pass for the latest.
    forgetTrips(storage, key);
  }
}
const texts = (value: unknown, fields: readonly string[]) =>
  !!value && fields.every((field) => typeof (value as Record<string, unknown>)[field] === "string");
export function recallTrips(storage: Store, key: string): SavedTrips | undefined {
  try {
    const { at, trips, reservations, readers } = JSON.parse(storage().getItem(key) ?? "null") ?? {};
    if (typeof at !== "number" || !Array.isArray(trips) || !Array.isArray(reservations))
      return undefined;
    return {
      at,
      ...(readers && { readers }),
      snapshot: {
        trips: trips.filter(
          (trip) =>
            texts(trip, ["id", "name", "startDate", "endDate"]) && Array.isArray(trip.reservations),
        ),
        reservations: reservations.filter((item) => texts(item, ["id", "kind"])),
      },
    };
  } catch {
    return undefined;
  }
}
/** Whether opening failed because the pod couldn't be reached, rather than by its answer. */
export function unreachable(error: unknown): boolean {
  for (let cause = error, depth = 0; cause && depth < 5; depth++) {
    const { name, code } = cause as { name?: unknown; code?: unknown };
    if (cause instanceof TypeError || name === "TimeoutError" || code === "network") return true;
    cause = (cause as { cause?: unknown }).cause;
  }
  return false;
}
const refuse = async (): Promise<never> => {
  throw new TypeError("Saved trips can only be read");
};
const pending = { status: "pending" } as const;
/** Stands in for the pod's own store while saved trips are shown. It refuses every request. */
export function savedStore(storageUrl: string): TripsStore {
  const base = new URL("trips/", storageUrl).href;
  const own = new URL("reservations/", base).href;
  // Written out in full, so that a member added to the store has to be answered here too.
  return {
    base,
    owns: ({ id }) => id.endsWith("#it") && isTripsDocument(own, id.slice(0, -3)),
    // Who can open them can't be looked up now.
    readers: () => undefined,
    look: async () => {},
    registration: pending,
    registered: Promise.resolve(pending),
    sharedFolders: [],
    initialise: refuse,
    load: refuse,
    scan: refuse,
    saveTrip: refuse,
    addReservation: refuse,
    updateReservation: refuse,
    removeReservation: refuse,
    deleteReservation: refuse,
    deleteTrip: refuse,
    bookingsInUse: refuse,
    bookingLinks: refuse,
    sharedElsewhere: refuse,
    prepareBookingShare: refuse,
    retryRegistration: refuse,
    ownsTicket: (url) => {
      const folder = new URL("tickets/", base).href;
      return isTripsDocument(folder, url);
    },
    addTicket: refuse,
    readTicket: refuse,
    removeUnusedTickets: refuse,
  };
}
