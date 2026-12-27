// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * 1. Keep a sent edit intact. Append later edits to the same record, including Undo,
 *    after it and wait for its result.
 * 2. Settle only the edit whose write or fresh read confirmed its result.
 * 3. Before deleting a trip, wait for earlier writes to its bookings to be confirmed.
 * 4. Delete only unchanged booking files shown at Delete, even after a refresh or
 *    offline replay. Report the other files and leave them for review.
 */
import {
  includes,
  type Reservation,
  type ReservationInput,
  sameDetails,
  standsFor,
  type Trip,
  type TripsStore,
} from "@jeswr/solid-trips";
import type { TripsState } from "../../state/trips-state";
import { kindLabels } from "../booking-form";
import { addItems, removeItem, tickItem, writeText } from "../packing";
import { merged, onto, type TripsStoreWithLinks, withoutBookings } from "./booking-links";
import {
  byId,
  changesBetween,
  compact,
  type Edit,
  FIELDS,
  type Field,
  keyOf,
  like,
  type OfflineChanges,
  type Operation,
  packingChanges,
  type Records,
  readChanges,
  type Value,
  valueIn,
} from "./edit-log";
import { previousReaders, type SeenReaders, savedStore } from "./saved";

export type { OfflineChanges, Operation, Records } from "./edit-log";
export { keyOf } from "./edit-log";

const patchFor = (trip: Trip, field: Field, to: Value): Partial<Trip> => {
  if (field === "dates") {
    const [startDate, endDate] = (to as string).split(" ") as [string, string];
    return { startDate, endDate };
  }
  if (field === "notes") return { notes: writeText(trip.notes, (to as string | undefined) ?? "") };
  return { [field]: to };
};
const sameBooking = (a: Reservation, b: Reservation) => a.trust === b.trust && sameDetails(a, b);

/** A copy replaces its original links in the same write, including old queues
 * where the addition and removals were recorded separately. */
function replacements(ops: Operation[]): Operation[] {
  const paired = new Set<Operation>();
  return ops
    .map((op) => {
      if (op.sending || op.kind !== "put" || !op.create || !op.item.trust || op.replaces) return op;
      const replaces = ops.flatMap((other) => {
        if (other.sending || other.kind !== "take off" || other.id !== op.id || paired.has(other))
          return [];
        const old = other.item;
        if (
          old.origin ||
          !(standsFor(op.item, old) || sameDetails(op.item, { ...old, source: undefined }))
        )
          return [];
        paired.add(other);
        return [old];
      });
      return replaces.length ? { ...op, replaces } : op;
    })
    .filter((op) => !paired.has(op));
}
export const differences = (base: Records, now: Records): Operation[] =>
  replacements(changesBetween(base, now, sameBooking, sameDetails));

/** A trip with one change to its details, notes or packing list made. */
function change(trip: Trip, op: Edit): Trip {
  if (op.kind === "field") return { ...trip, ...patchFor(trip, op.field, op.to) };
  const { text, done } = op;
  const items = like(trip, text);
  const item = items[op.nth];
  if (op.kind === "pack") return item ? trip : { ...trip, ...addItems(trip, [{ text, done }]) };
  if (!item) return trip;
  const { field } = item;
  const ref = { field, text, nth: items.slice(0, op.nth).filter((i) => i.field === field).length };
  return { ...trip, ...(op.kind === "tick" ? tickItem(trip, ref, done) : removeItem(trip, ref)) };
}
type Removal = Extract<Operation, { kind: "delete trip" | "take off" }>;
export const restoring = (op: Operation): op is Removal & { restore: true } =>
  (op.kind === "delete trip" || op.kind === "take off") && !!op.restore;

/** The records with a change made. One that was made already changes nothing. */
export function apply(records: Records, op: Operation): Records {
  const { trips, reservations } = records;
  const onTrip = (next: (trip: Trip) => Trip) =>
    trips.map((trip) => (trip.id === op.id ? next(trip) : trip));
  if (restoring(op)) {
    if (op.kind === "take off")
      return apply(records, { kind: "put", id: op.id, item: op.item, create: false });
    const current = byId(trips, op.id);
    return {
      trips: current ? trips : [...trips, op.trip],
      reservations: [
        ...reservations,
        ...op.bookings.filter((item) => !byId(reservations, item.id)),
      ],
    };
  }
  switch (op.kind) {
    case "new trip":
      return byId(trips, op.id) ? records : { trips: [...trips, op.trip], reservations };
    case "delete trip":
      return { trips: trips.filter(({ id }) => id !== op.id), reservations };
    case "booking":
      return {
        trips,
        reservations: reservations.map((item) =>
          item.id === op.id ? { ...op.to, etag: item.etag } : item,
        ),
      };
    case "put": {
      const drop = new Set(op.replaces?.map((item) => item.id));
      return {
        trips: onTrip((trip) => onto(withoutBookings(trip, drop), [op.item])),
        reservations: byId(reservations, op.item.id) ? reservations : [...reservations, op.item],
      };
    }
    case "take off":
      return {
        trips: onTrip((trip) => withoutBookings(trip, new Set([op.item.id]))),
        reservations,
      };
    default:
      return { trips: onTrip((trip) => change(trip, op)), reservations };
  }
}

const samePlan = (a: Trip, b: Trip) =>
  FIELDS.every((field) => valueIn(a, field) === valueIn(b, field)) &&
  packingChanges(a, b).length === 0;

const missingFile = (op: Operation, latest: Records, owns?: TripsStore["owns"]) =>
  op.kind === "put" && !op.create && owns?.(op.item) && !byId(latest.reservations, op.item.id);

/**
 * How a change stands against what the pod holds now.
 * "done": the pod has it. "gone": what it is about was deleted. "both": that changed there too.
 */
export function standing(op: Operation, latest: Records, owns?: TripsStore["owns"]) {
  const trip = byId(latest.trips, op.id);
  if (restoring(op)) return op.kind === "take off" && !trip ? "gone" : "ready";
  switch (op.kind) {
    case "new trip":
      return trip ? "done" : "ready";
    case "delete trip": {
      if (!trip) return "done";
      const was = op.trip;
      const seen = new Set(was.reservations);
      // Inline bookings disappear with the trip. Their IDs survive an editor's changes.
      const changed = trip.inline?.some((item) => {
        const original = byId(was.inline ?? op.bookings, item.id);
        return !original || !sameBooking(original, item);
      });
      // Cleanup can remove the trip's unused manual bookings as well.
      const changedFile = op.bookings.some((item) => {
        if (!owns?.(item) || !trip.reservations.includes(item.id)) return false;
        const current = byId(latest.reservations, item.id);
        return !current || !sameBooking(item, current);
      });
      return changed ||
        changedFile ||
        !samePlan(was, trip) ||
        trip.reservations.some((id) => !seen.has(id))
        ? "both"
        : "ready";
    }
    case "booking": {
      const item = byId(latest.reservations, op.id);
      if (!item) return "gone";
      if (sameBooking(item, op.to)) return "done";
      return sameBooking(item, op.from) ? "ready" : "both";
    }
    case "put":
      if (!trip) return "gone";
      if (missingFile(op, latest, owns)) return "gone";
      if (op.replaces && !trip.reservations.includes(op.item.id)) {
        for (const old of op.replaces) {
          const current = byId(latest.reservations, old.id);
          if (!current || !trip.reservations.includes(old.id) || !sameBooking(old, current))
            return "both";
        }
      }
      return trip.reservations.includes(op.item.id) ? "done" : "ready";
    case "take off": {
      if (!trip?.reservations.includes(op.item.id)) return "done";
      const item = byId(latest.reservations, op.item.id);
      return item && !sameBooking(item, op.item) ? "both" : "ready";
    }
    case "field": {
      if (!trip) return "gone";
      const value = valueIn(trip, op.field);
      return value === op.to ? "done" : value === op.from ? "ready" : "both";
    }
    default: {
      if (!trip) return "gone";
      const item = like(trip, op.text)[op.nth];
      if (op.kind === "pack") return item ? "done" : "ready";
      return !item || (op.kind === "tick" && item.done === op.done) ? "done" : "ready";
    }
  }
}
/** What a new record was saved as, if the pod gave it an address other than the one it had here. */
export function savedElsewhere(op: Operation, latest: Records): string | undefined {
  if (op.kind === "new trip" && !byId(latest.trips, op.id))
    return latest.trips.find(
      (trip) =>
        !op.known?.includes(trip.id) &&
        !!op.trip.created &&
        trip.created === op.trip.created &&
        samePlan(op.trip, trip),
    )?.id;
  if (op.kind === "put" && op.create && !byId(latest.reservations, op.item.id))
    return byId(latest.trips, op.id)?.reservations.find((id) => {
      const item = byId(latest.reservations, id);
      return (
        item &&
        !op.known?.includes(id) &&
        !op.replaces?.some((old) => old.id === id) &&
        sameDetails(item, op.item)
      );
    });
  return undefined;
}
const readdressed = ({ trips, reservations }: Records, from: string, to: string): Records => {
  const at = (id: string) => (id === from ? to : id);
  return {
    trips: trips.map((trip) => ({
      ...trip,
      id: at(trip.id),
      reservations: trip.reservations.map(at),
    })),
    reservations: reservations.map((item) => ({ ...item, id: at(item.id) })),
  };
};

/** Gives records that were never saved the address they are to have, so that they are saved once. */
export function addressed(records: Records, storageUrl: string): Records {
  const base = new URL("trips/", storageUrl).href;
  const fresh = (all: readonly { id: string }[], folder: string) =>
    all
      .filter(({ id }) => id.startsWith("pending:"))
      .map(({ id }) => [id, `${folder}${crypto.randomUUID()}.ttl#it`] as const);
  const created = new Date().toISOString();
  const addresses = [
    ...fresh(records.trips, base),
    ...fresh(records.reservations, `${base}reservations/`),
  ];
  return addresses.reduce<Records>((all, [from, to]) => readdressed(all, from, to), {
    ...records,
    trips: records.trips.map((trip) => ({ created, ...trip })),
  });
}

/** The old and new values of one packing line. Missing means it wasn't in the list. */
type PackingEdit = Extract<Edit, { text: string }>;
const beforeLine = (op: PackingEdit) =>
  op.kind === "pack" ? undefined : op.kind === "tick" ? !op.done : op.done;
const afterLine = (op: PackingEdit) => (op.kind === "unpack" ? undefined : op.done);
function line(op: PackingEdit, from: boolean | undefined, to: boolean | undefined): Operation[] {
  if (from === to) return [];
  if (to === undefined) return [{ ...op, kind: "unpack", done: from as boolean }];
  return [{ ...op, kind: from === undefined ? "pack" : "tick", done: to }];
}
const targetOf = (op: Operation) =>
  keyOf(
    "text" in op
      ? { ...op, kind: "tick" }
      : op.kind === "put"
        ? { kind: "take off", id: op.id, item: op.item }
        : op,
  );
const order = (op: Operation) => {
  if (op.sending) return -2;
  if (restoring(op)) return -1;
  switch (op.kind) {
    case "new trip":
      return 0;
    case "booking":
      return 2;
    case "put":
      return op.create ? 3 : 4;
    case "take off":
      return 5;
    case "delete trip":
      return 6;
    default:
      return 1;
  }
};
const sorted = (ops: Operation[]) => ops.sort((a, b) => order(a) - order(b));

/** Work back to the trip as last read, so that deleting an edited trip still checks
 * the pod against the original. Reversing the order preserves repeated packing lines. */
function original(
  op: Extract<Operation, { kind: "delete trip" }>,
  previous: Operation[],
): Operation {
  let trip = op.trip;
  const bookings = new Map(op.bookings.map((item) => [item.id, item]));
  for (const earlier of previous.reverse()) {
    if (earlier.kind === "field") trip = change(trip, { ...earlier, to: earlier.from });
    else if ("text" in earlier) {
      const reverse = line(earlier, afterLine(earlier), beforeLine(earlier))[0] as PackingEdit;
      trip = change(trip, reverse);
    } else if ("item" in earlier) {
      if (earlier.kind === "put") bookings.delete(earlier.item.id);
      const old = earlier.kind === "put" ? (earlier.replaces ?? []) : [earlier.item];
      for (const item of old) bookings.set(item.id, item);
      trip = onto(withoutBookings(trip, new Set([earlier.item.id])), old);
    }
  }
  return { ...op, trip, bookings: [...bookings.values()] };
}

/** Only unsent edits can be combined. A removal that may have reached the pod
 * needs a separate restore, even if the sending tab closes before the response. */
function restoreOf({ sending: _request, ...removal }: Removal): Removal {
  return { ...removal, restore: true };
}
const moves = (link: Operation, unlink: Operation) =>
  link.kind === "put" && unlink.kind === "take off" && link.item.id === unlink.item.id;

function append(waiting: Operation[], next: Operation, sent: Operation[]): Operation[] {
  const same = waiting.filter((op) => op.id === next.id);
  const rest = waiting.filter((op) => op.id !== next.id);
  const fresh = same.find((op) => op.kind === "new trip");
  if (next.kind === "delete trip") {
    if (same.some((op) => op.kind === "delete trip" && !op.restore)) return waiting;
    // Keep both halves of a move until its destination is confirmed. If it is
    // declined, the source still has a link that wasn't shown at Delete.
    if (
      same.some(
        (op) =>
          (op.kind === "put" && !op.create) ||
          [...sent, ...waiting].some((other) => moves(other, op)),
      )
    )
      return [...waiting, next];
    if (fresh || sent.some((op) => op.id === next.id && op.kind === "delete trip" && !op.restore))
      return rest;
    return [...rest, original(next, same)];
  }
  if (next.kind === "new trip") {
    const removal = [...same, ...sent].find(
      (op) => op.id === next.id && op.kind === "delete trip" && !op.restore,
    );
    if (removal?.kind === "delete trip") {
      const reservations = removal.bookings;
      return [
        ...rest,
        ...(removal.sending ? [restoreOf(removal)] : []),
        ...differences(
          { trips: [removal.trip], reservations },
          { trips: [next.trip], reservations },
        ),
      ];
    }
  }
  if (fresh && (next.kind === "field" || "text" in next))
    return waiting.map((op) => (op === fresh ? { ...fresh, trip: change(fresh.trip, next) } : op));
  if (
    next.kind === "booking" &&
    waiting.some((op) => op.kind === "put" && op.create && op.item.id === next.id)
  )
    return waiting.map((op) =>
      op.kind === "put" && op.item.id === next.id ? { ...op, item: next.to } : op,
    );
  const earlier = same.find((op) => targetOf(op) === targetOf(next));
  if (!earlier) {
    const removing = sent.find((op) => targetOf(op) === targetOf(next));
    if (next.kind === "put" && removing?.kind === "take off" && !removing.restore)
      return [...waiting, restoreOf(removing)];
    return [...waiting, next];
  }
  const others = waiting.filter((op) => op !== earlier);
  if (earlier.kind === "field" && next.kind === "field")
    return earlier.from === next.to ? others : [...others, { ...next, from: earlier.from }];
  if (earlier.kind === "booking" && next.kind === "booking")
    return sameBooking(earlier.from, next.to)
      ? others
      : [...others, { ...next, from: earlier.from }];
  if ("text" in earlier && "text" in next)
    return [...others, ...line(next, beforeLine(earlier), afterLine(next))];
  if (earlier.kind === "put" && next.kind === "take off") {
    // A new booking may have been moved before its first save.
    const remaining = others.map((op) =>
      earlier.create && op.kind === "put" && op.item.id === next.item.id
        ? { ...op, create: true }
        : op,
    );
    for (const item of earlier.replaces ?? [])
      remaining.push({ kind: "take off", id: next.id, item });
    return remaining;
  }
  if (earlier.kind === "take off" && next.kind === "put") return others;
  return waiting;
}

/** A response covers exactly the values that were sent. Rebase later typing on them. */
function afterSave(sent: Operation, pending: Operation): Operation[] {
  if (sent.kind === "field" && pending.kind === "field")
    return sent.to === pending.to ? [] : [{ ...pending, from: sent.to }];
  if (sent.kind === "booking" && pending.kind === "booking")
    return sameBooking(sent.to, pending.to) ? [] : [{ ...pending, from: sent.to }];
  if ("text" in sent && "text" in pending)
    return line(pending, afterLine(sent), afterLine(pending));
  if (sent.kind === "new trip" && pending.kind === "new trip")
    return differences(
      { trips: [sent.trip], reservations: [] },
      { trips: [pending.trip], reservations: [] },
    );
  if (
    sent.kind === "put" &&
    pending.kind === "put" &&
    sent.create &&
    !sameBooking(sent.item, pending.item)
  )
    return [{ kind: "booking", id: sent.item.id, from: sent.item, to: pending.item }];
  return [];
}

type Device = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** The changes kept for one account. Every tab reads and writes the same ones. */
export function keptChanges(device: Device, key: string) {
  const read = (): OfflineChanges | undefined => {
    try {
      const edits = readChanges(device(), key);
      if (!edits) return;
      // Older versions recorded the submitted trip separately, folding later
      // typing into its draft. Recover the two entries in their original order.
      const { creating, ...rest } = edits;
      const waiting = replacements(edits.waiting).flatMap((op): Operation[] => {
        const trip = creating?.find((item) => item.id === op.id);
        if (!trip || op.kind !== "new trip") return [op];
        const original = { ...op, trip, sending: true as const };
        return [original, ...afterSave(original, op)];
      });
      return { ...rest, waiting };
    } catch {
      return undefined;
    }
  };
  const write = (changes: OfflineChanges): boolean => {
    try {
      if (changes.waiting.length) device().setItem(key, JSON.stringify(compact(changes)));
      else device().removeItem(key);
      return true;
    } catch {
      return false;
    }
  };
  return {
    read,
    pause(reason: NonNullable<OfflineChanges["paused"]>) {
      const kept = read();
      if (kept) write({ ...kept, paused: reason });
    },
    add(before: Records, after: Records, at = Date.now(), readers?: SeenReaders): boolean {
      const kept = read();
      const sent = kept?.waiting.filter((op) => op.sending) ?? [];
      let tail = kept?.waiting.filter((op) => !op.sending) ?? [];
      for (const op of differences(before, after)) tail = append(tail, op, sent);
      const waiting = [...sent, ...sorted(tail)];
      return write({ ...kept, waiting, at, readers: { ...readers, ...kept?.readers } });
    },
    /** Claim the exact values about to be sent. The request ID also prevents an
     * old response from settling a later edit with the same field or booking ID. */
    begin(ops: readonly Operation[]): Operation[] | undefined {
      const kept = read();
      if (!kept) return;
      const sending = crypto.randomUUID();
      const batch: Operation[] = [];
      for (const op of ops) {
        const index = kept.waiting.findIndex((other) => targetOf(other) === targetOf(op));
        if (JSON.stringify(kept.waiting[index]) !== JSON.stringify(op)) return;
        const sent = { ...op, sending };
        kept.waiting[index] = sent;
        batch.push(sent);
      }
      if (write(kept)) return batch;
    },
    settle(op: Operation, decision: "sent" | "declined" = "sent") {
      const kept = read();
      const first = kept?.waiting.find((other) => targetOf(other) === targetOf(op));
      if (!kept || !first || first.sending !== op.sending) return false;
      const waiting = kept.waiting.flatMap((other) => {
        // A declined move must never send just the removal.
        if (decision === "declined" && !other.sending && moves(op, other)) return [];
        if (other !== first) return [other];
        return first.sending ? [] : afterSave(op, first);
      });
      return write({ ...kept, waiting: sorted(waiting) });
    },
    readdress(from: string, to: string) {
      const kept = read();
      if (!kept) return;
      const at = (id: string) => (id === from ? to : id);
      const move = <T extends { id: string }>(record: T) => ({ ...record, id: at(record.id) });
      const trip = (item: Trip) => ({ ...move(item), reservations: item.reservations.map(at) });
      const waiting = kept.waiting.map((op): Operation => {
        if (op.kind === "delete trip")
          return { ...move(op), trip: trip(op.trip), bookings: op.bookings.map(move) };
        if (op.kind === "new trip") return { ...move(op), trip: trip(op.trip) };
        if ("item" in op) return { ...move(op), item: move(op.item) };
        if (op.kind === "booking") return { ...move(op), from: move(op.from), to: move(op.to) };
        return move(op);
      });
      const readers = { ...kept.readers };
      if (readers[from]) readers[to] ??= readers[from];
      return write({ ...kept, waiting, readers });
    },
    discard() {
      write({ waiting: [], at: 0 });
    },
  };
}
export type KeptChanges = ReturnType<typeof keptChanges>;

/** A pending Undo supersedes the removal on screen. Both stay in the journal
 * so the sender can still account for the removal's result. */
const visible = (waiting: Operation[]) => {
  const reversed = new Set(waiting.filter(restoring).map(keyOf));
  return waiting.filter((op) => restoring(op) || !reversed.has(keyOf(op)));
};

export const over = (changes: OfflineChanges | undefined, saved: Records): Records =>
  changes ? visible(changes.waiting).reduce(apply, saved) : saved;

/** Tickets that are still needed by a pending booking must survive upload cleanup. */
export const waitingBookings = (changes: OfflineChanges | undefined) =>
  changes?.waiting.flatMap((op) =>
    op.kind === "booking" ? [op.to] : op.kind === "put" ? [op.item] : [],
  ) ?? [];

const plain = (records: Records): Records => ({
  trips: records.trips,
  reservations: records.reservations,
});
/**
 * Stands in for the pod's store while there is no connection: it takes every change to a trip or
 * booking at once and hands `kept` the records before and after. What needs the pod is refused.
 */
export function offlineStore(
  storageUrl: string,
  shown: Records,
  kept: (before: Records, after: Records) => boolean,
): TripsStoreWithLinks & { offline: true } {
  const store = savedStore(storageUrl);
  let held = plain(shown);
  /** The records at the last change handed over: a booking is new until its trip has it too. */
  let told = held;
  const take = (next: Records, before = told) => {
    if (differences(before, next).length) {
      // Saying it is saved when the device is full would lose it.
      if (!kept(before, next)) throw new Error("This device couldn't keep the change");
      told = next;
    }
    held = next;
  };
  const addressIn = (folder: string, id?: string) =>
    id && !id.startsWith("pending:") ? id : `${folder}${crypto.randomUUID()}.ttl#it`;
  const drop = async ({ id }: { id: string }) =>
    take({ ...held, reservations: held.reservations.filter((item) => item.id !== id) });
  async function saveLinked(trip: Trip, items: readonly Reservation[]) {
    // An external result already has a document. Only its link is new.
    const existing = items.filter((item) => !store.owns(item));
    const now = new Date().toISOString();
    const saved = {
      ...trip,
      id: addressIn(store.base, trip.id),
      created: trip.created ?? now,
      modified: now,
    };
    take(
      {
        reservations: merged(held.reservations, existing),
        trips: byId(held.trips, saved.id)
          ? held.trips.map((entry) => (entry.id === saved.id ? saved : entry))
          : [...held.trips, saved],
      },
      { ...told, reservations: merged(told.reservations, existing) },
    );
    return saved;
  }
  return {
    ...store,
    offline: true,
    load: async () => held,
    saveLinked,
    saveTrip: (trip) => saveLinked(trip, []),
    async addReservation(input: ReservationInput, id?: string) {
      const item: Reservation = {
        ...input,
        id: addressIn(`${store.base}reservations/`, id),
        ...(input.trust === undefined ? { origin: "manual" as const } : {}),
      };
      take({ ...held, reservations: [...held.reservations, item] });
      return item;
    },
    async updateReservation(current, input) {
      const { id, etag, origin } = current;
      const item: Reservation = { ...input, id, etag, ...(input.trust ? {} : { origin }) };
      take({
        ...held,
        reservations: held.reservations.map((entry) => (entry.id === id ? item : entry)),
      });
      return item;
    },
    removeReservation: drop,
    deleteReservation: drop,
    async deleteTrip({ id }) {
      take({ ...held, trips: held.trips.filter((trip) => trip.id !== id) });
    },
    bookingsInUse: async () => ({
      ids: new Set(held.trips.flatMap(({ reservations }) => reservations)),
      complete: true,
    }),
  };
}

/** The part of the Trips state that saving the changes later needs. */
export type Target = Pick<
  TripsState,
  | "getSnapshot"
  | "finished"
  | "alreadyKept"
  | "version"
  | "resolveId"
  | "edit"
  | "editWords"
  | "add"
  | "put"
  | "editBooking"
  | "owns"
  | "replaceBooking"
  | "removeTrip"
  | "restore"
  | "removeBooking"
>;
const inputOf = ({ id: _id, etag: _etag, origin: _origin, ...input }: Reservation) => input;
const isWords = (op: Operation) => "text" in op || (op.kind === "field" && op.field === "notes");

/** Changes to one trip that take one request together. */
const together = (a: Operation, b: Operation) =>
  a.id === b.id &&
  (isWords(a) ? isWords(b) : a.kind === "field" && b.kind === "field" && !isWords(b));

/** Sends changes that take one request together. Answers whether the pod has them. */
export async function send(
  ops: readonly Operation[],
  state: Target,
  signal: AbortSignal,
  /** The person has chosen this over what was written somewhere else. */
  chosen = false,
  kept?: KeptChanges,
) {
  const batch = kept ? kept.begin(ops) : ops;
  if (!batch) return false;
  const [op] = batch as [Operation];
  const trip = byId(state.getSnapshot().trips, op.id);
  let overtaken = false;
  let saved: Promise<boolean>;
  if (op.kind === "new trip") saved = state.add(op.trip);
  else if (restoring(op))
    saved =
      op.kind === "delete trip"
        ? state.restore(op.id, op.bookings, op.trip)
        : state.restore(op.id, [op.item]);
  else if (op.kind === "delete trip" || op.kind === "take off") {
    if (!kept) return false;
    const undo =
      op.kind === "delete trip"
        ? state.removeTrip(op.id, previousReaders(kept.read()?.readers, op.id), op.bookings)
        : state.removeBooking(op.item.id, op.id, true);
    const removed = await state.alreadyKept(undo.saved);
    if (signal.aborted) return false;
    const pending = kept
      .read()
      ?.waiting.find((other) => restoring(other) && keyOf(other) === keyOf(op));
    if (!pending) return removed && kept.settle(op);
    // The request has ended. Undo uses the exact files and grants removed here.
    // If that fails, only the separate restoration is still pending.
    if (!kept.settle(op)) return false;
    const [restore] = kept.begin([pending]) ?? [];
    if (!restore || !(await state.alreadyKept(undo())) || signal.aborted) return false;
    return kept.settle(restore);
  } else if (op.kind === "booking")
    saved = state.editBooking(op.id, inputOf(op.to), state.version(op.id));
  else if (op.kind === "put") {
    if (op.replaces) saved = state.replaceBooking(op.id, op.item, op.replaces);
    else if (op.create) saved = state.put(op.id, [op.item], []);
    else {
      const item = byId(state.getSnapshot().reservations, op.item.id);
      if (!item && state.owns(op.item)) return false;
      saved = state.put(op.id, [], [item ?? op.item]);
    }
  } else if (isWords(op))
    saved = state.editWords(op.id, (now) =>
      (ops as readonly Edit[]).reduce(
        (words, each) => {
          if (each.kind === "field" && !chosen) {
            const value = valueIn(words, each.field);
            // Written somewhere else since this was asked: that stays, and this waits.
            if (value !== each.from && value !== each.to) {
              overtaken = true;
              return words;
            }
          }
          return change(words, each);
        },
        { ...trip, ...now } as Trip,
      ),
    );
  else
    saved = state.edit(
      op.id,
      (ops as readonly Extract<Operation, { kind: "field" }>[]).reduce(
        (patch, { field, to }) => Object.assign(patch, patchFor(trip as Trip, field, to)),
        {},
      ),
      state.version(op.id),
    );
  if (!(await (kept ? state.alreadyKept(saved) : saved)) || signal.aborted || overtaken)
    return false;
  return !kept || batch.every((op) => kept.settle(op));
}
const ABOUT: Record<Exclude<Field, "notes">, string> = {
  name: "name",
  destination: "destination",
  dates: "dates",
  cover: "cover",
  archived: "place in the archive",
};
/** What a change is about, in words that stand in a sentence. */
export function aboutOf(op: Operation, { trips }: Records, newName?: string): string {
  const booking = ({ title, provider, kind }: Reservation) =>
    `“${title ?? provider ?? (kind === "LodgingReservation" ? "Stay" : "Booking")}”`;
  if (op.kind === "booking") return `the booking ${booking(op.to)}`;
  if (op.kind === "put" || op.kind === "take off") return `the booking ${booking(op.item)}`;
  const title = "trip" in op ? op.trip.name : (byId(trips, op.id)?.name ?? newName);
  const name = `“${title ?? "a trip"}”`;
  if ("text" in op) return `the packing list of ${name}`;
  if (op.kind !== "field") return `the trip ${name}`;
  return `the ${op.field === "notes" ? "notes" : ABOUT[op.field]} of ${name}`;
}
/** The changes that wait, as the shell lists them. */
export const queued = (changes: OfflineChanges | undefined) => {
  const names = new Map(
    changes?.waiting.flatMap((op) =>
      op.kind === "field" && op.field === "name" ? [[op.id, op.to as string] as const] : [],
    ),
  );
  return changes
    ? visible(changes.waiting).map((op) => ({
        id: `trips ${keyOf(op)}`,
        label: `${restoring(op) ? "Restore" : op.kind === "new trip" || (op.kind === "put" && op.create) ? "Add" : op.kind === "delete trip" ? "Delete" : op.kind === "take off" ? "Remove" : "Change"} ${aboutOf(op, { trips: [], reservations: [] }, names.get(op.id))}`,
        where: "Trips",
        queuedAt: new Date(changes.at),
        state: "pending" as const,
      }))
    : [];
};
export interface Replayed {
  /** Changed in the pod as well: the pod's version stands until the person has chosen. */
  both: Operation[];
  /** More people can now see the change than the owner saw when making it. */
  wider?: Operation[];
  /** About a trip or booking that was deleted somewhere else. */
  gone: Operation[];
  /** Changes that the pod didn't take. They are kept, for the next time Trips opens. */
  failed: Operation[];
}

/** A move writes its destination before it unlinks the source. A whole-trip removal
 * can include that unlink, so the original links still determine which writes it needs. */
function recordsOf(op: Operation) {
  if (op.kind === "delete trip") return [op.id, ...op.trip.reservations];
  if (op.kind === "put") return [op.id, op.item.id, ...(op.replaces ?? []).map(({ id }) => id)];
  if (op.kind === "take off") return [op.id, op.item.id];
  return [op.id];
}
const overlaps = (before: Operation, after: Operation) => {
  const affected = new Set(recordsOf(before));
  return recordsOf(after).some((id) => affected.has(id));
};

/** Saves the changes kept, each once, over what the pod holds now. */
export async function replay(
  kept: KeptChanges,
  state: Target,
  signal: AbortSignal,
  options?: { readers: TripsStore["readers"]; retainMissing: boolean },
): Promise<Replayed> {
  const result: Replayed = { both: [], gone: [], failed: [] };
  const passed = new Set<string>();
  const pass = (list: Operation[], op: Operation) => {
    passed.add(keyOf(op));
    list.push(op);
  };
  while (!signal.aborted) {
    // A view with pending writes is optimistic. It cannot confirm any queued edit.
    if (state.getSnapshot().saving) {
      await state.finished();
      continue;
    }
    const changes = kept.read();
    if (!changes) break;
    const ops = changes.waiting.filter((op) => !passed.has(keyOf(op)));
    const [op] = ops;
    if (!op) break;
    const latest = state.getSnapshot();
    const earlier = changes.waiting.slice(0, changes.waiting.indexOf(op));
    // An incomplete list is no evidence of deletion. A booking also depends on its trip
    // having been created. Keep the whole addition together after a refusal.
    if (
      latest.incomplete ||
      latest.outdated ||
      latest.notice?.skipped ||
      earlier.some(
        (other) => (other.sending || op.kind === "delete trip") && overlaps(other, op),
      ) ||
      result.failed.some((failed) => failed.kind === "new trip" && failed.id === op.id)
    ) {
      pass(result.failed, op);
      continue;
    }
    // After a lost reply the confirmed read tells us whether a removal ran.
    // When Undo followed it, do not issue a second removal just to undo it.
    const cancelled =
      op.sending &&
      !restoring(op) &&
      ops.some((other) => restoring(other) && keyOf(other) === keyOf(op));
    if (cancelled) {
      if (!kept.settle(op)) pass(result.failed, op);
      continue;
    }
    const elsewhere = savedElsewhere(op, latest);
    if (elsewhere) {
      if (!kept.readdress(op.kind === "put" ? op.item.id : op.id, elsewhere))
        pass(result.failed, op);
      continue;
    }
    const stands = standing(op, latest, state.owns);
    // An unresolved destination holds the source link. If the source was
    // already unlinked elsewhere, that read confirms the unlink itself.
    if (stands !== "done" && earlier.some((other) => moves(other, op))) {
      if (result.failed.some((other) => moves(other, op))) pass(result.failed, op);
      else passed.add(keyOf(op));
      continue;
    }
    const wider = (id: string) => {
      const audience = options?.readers(id);
      if (!audience) return false;
      return !includes(previousReaders(changes.readers, id), audience);
    };
    if (
      (stands === "ready" || stands === "both") &&
      (wider(op.id) || (op.kind === "take off" && wider(op.item.id)))
    ) {
      result.wider ??= [];
      pass(result.wider, op);
    } else if (stands === "both") pass(result.both, op);
    else if (stands === "gone") {
      pass(result.gone, op);
      if (
        !options?.retainMissing &&
        !missingFile(op, latest, state.owns) &&
        !ops.some((other) => other.kind === "delete trip" && overlaps(op, other))
      )
        kept.settle(op, "declined");
    } else if (stands === "done") {
      if (!kept.settle(op)) pass(result.failed, op);
    } else {
      const batch = [
        op,
        ...ops
          .slice(1)
          .filter(
            (other) =>
              together(op, other) &&
              op.sending === other.sending &&
              standing(other, latest) === "ready",
          ),
      ];
      if (await send(batch, state, signal, false, kept)) {
        const own = op.kind === "put" ? op.item.id : op.id;
        const at = state.resolveId(own);
        if (at !== own) kept.readdress(own, at);
      } else if (!signal.aborted) for (const each of batch) pass(result.failed, each);
    }
  }
  return result;
}

/** A copy of the person's work, also when its destination is gone or no longer shared. */
export function changeText(op: Operation): string {
  if (op.kind === "field") return `${op.field}: ${op.to ?? "(cleared)"}`;
  if ("text" in op)
    return `${op.kind === "unpack" ? "Remove" : op.done ? "Packed" : "Pack"}: ${op.text}`;
  const record = "trip" in op ? op.trip : "item" in op ? op.item : op.to;
  const details = Object.entries(record)
    .filter(
      ([key, value]) =>
        ![
          "id",
          "modified",
          "created",
          "trust",
          "origin",
          "etag",
          "reservations",
          "inline",
          "source",
          "tickets",
        ].includes(key) &&
        value !== undefined &&
        (op.kind !== "booking" || value !== op.from[key as keyof Reservation]),
    )
    .map(([key, value]) => {
      if (key === "kind") return kindLabels[value as Reservation["kind"]];
      const label =
        key === "reservationNumber"
          ? "confirmation number"
          : key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
      return `${label}: ${value}`;
    });
  const headings = {
    "new trip": "New trip",
    "delete trip": "Delete trip",
    booking: "Edit booking",
    put: "Add booking",
    "take off": "Remove booking",
  };
  return [
    restoring(op)
      ? op.kind === "delete trip"
        ? "Restore trip"
        : "Restore booking"
      : headings[op.kind],
    ...details,
  ].join("\n");
}
