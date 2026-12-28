// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * An editor's offline copy contains only the trip document. Bookings that live in other
 * documents have their own permissions and aren't part of this copy or any queued write.
 */
import {
  changeSharedTrip,
  isInline,
  NotATripError,
  readSharedTrip,
  type SharedTrip,
  type Trip,
  TripSizeError,
} from "@jeswr/solid-trips";
import {
  apply,
  keptChanges,
  type OfflineChanges,
  type Operation,
  type Records,
  standing,
} from "./offline-changes";
import { tripChangesKey } from "./offline-key";
import { forgetTrips, keepTrips, recallTrips, savedTripsKey, unreachable } from "./saved";

type Reason = NonNullable<OfflineChanges["paused"]>;
const records = ({ inline, ...trip }: Trip): Records => ({
  trips: [trip],
  reservations: inline ?? [],
});
/** Each change is scoped to the one shared document, including its inline bookings. */
function belongs(op: Operation, id: string) {
  if (op.kind === "booking") return isInline(id, op.id);
  if (op.kind === "new trip" || op.kind === "delete trip") return false;
  return op.id === id && (!("item" in op) || isInline(id, op.item.id));
}
class Pause extends Error {
  constructor(readonly reason: Reason) {
    super(reason);
  }
}
function merge(now: Trip, waiting: Operation[], mine: boolean) {
  let latest = records(now);
  let changed = false;
  for (const op of waiting) {
    if (!belongs(op, now.id)) throw new Pause("missing");
    const status = standing(op, latest);
    if (status === "done") continue;
    if (status === "gone") throw new Pause("missing");
    if (status === "both" && !mine) throw new Pause("conflict");
    latest = apply(latest, op);
    changed = true;
  }
  if (!changed) return now;
  const [trip] = latest.trips as [Trip];
  return {
    ...trip,
    inline: latest.reservations.filter((item) => trip.reservations.includes(item.id)),
  };
}
export function accessLost(cause: unknown) {
  return (
    cause instanceof NotATripError ||
    (cause instanceof Error &&
      "status" in cause &&
      [401, 403, 404, 410].includes(cause.status as number))
  );
}

export function sharedChanges(
  device: Parameters<typeof keptChanges>[0],
  webId: string,
  storageUrl: string,
  url: string,
  mode: () => { keep: boolean; offline: boolean; active: boolean },
) {
  const key = savedTripsKey(webId, storageUrl) + "\u0000" + url;
  const changes = keptChanges(device, tripChangesKey(webId, storageUrl) + "\u0000" + url);
  let disconnected = false;
  const forget = () => forgetTrips(device, key);
  const remember = (trip: Trip) => {
    if (mode().keep && mode().active)
      keepTrips(device, key, { trips: [trip], reservations: [] }, Date.now());
  };
  const revoke = () => {
    forget();
    changes.pause("access");
  };
  const offline = () => mode().offline || disconnected;
  const copy = (cause: unknown): SharedTrip => {
    const saved = mode().keep && mode().active ? recallTrips(device, key) : undefined;
    const trip = saved?.snapshot.trips[0];
    if (!trip || trip.id !== url + "#it") throw cause;
    disconnected = true;
    return { trip, bookings: trip.inline ?? [], editable: true, unread: [], elsewhere: 0 };
  };
  async function open(fetch: typeof globalThis.fetch, signal?: AbortSignal, retry = false) {
    if (mode().offline) return copy(new TypeError("Offline"));
    let denied = false;
    while (mode().active) {
      const changesToSend = changes.read();
      if (!changesToSend || (changesToSend.paused && !retry)) break;
      const { waiting, paused } = changesToSend;
      // A shared trip is a single document. Finish an interrupted write before
      // applying any edits appended by another tab since it went out.
      const request = waiting[0]?.sending;
      const batch = changes.begin(waiting.filter((op) => op.sending === request));
      if (!batch) break;
      try {
        // changeSharedTrip rechecks write access and the document version on every attempt.
        let accepted!: Trip;
        await changeSharedTrip(
          fetch,
          url,
          (now) => {
            accepted = merge(now, batch, retry && paused === "conflict");
            return accepted;
          },
          signal,
        );
        // A successful change has always run the callback. The next read might fail.
        remember(accepted);
        if (!batch.every((op) => changes.settle(op))) break;
      } catch (cause) {
        signal?.throwIfAborted();
        if (cause instanceof Pause) changes.pause(cause.reason);
        if (cause instanceof TripSizeError) changes.pause("size");
        if (accessLost(cause)) {
          denied = true;
          revoke();
        }
        break;
      }
    }
    try {
      const shared = await readSharedTrip(fetch, url, signal);
      signal?.throwIfAborted();
      disconnected = false;
      if (denied || !shared.editable) {
        revoke();
        return { ...shared, editable: false };
      }
      remember(shared.trip);
      return shared;
    } catch (cause) {
      signal?.throwIfAborted();
      if (accessLost(cause)) revoke();
      else if (unreachable(cause)) return copy(cause);
      throw cause;
    }
  }
  return {
    open,
    offline,
    changes,
    forget,
    remember,
    revoke,
    add(before: Trip, after: Trip) {
      if (!mode().active || !mode().keep) return false;
      return changes.add(records(before), records(after));
    },
    overlay(trip: Trip) {
      const waiting = changes.read();
      if (!waiting || waiting.paused) return trip;
      try {
        return merge(trip, waiting.waiting, false);
      } catch {
        // A competing edit is offered for a decision when the pod confirms it.
        return trip;
      }
    },
  };
}
export type SharedChanges = ReturnType<typeof sharedChanges>;
