// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** The data stored under trips:changes:. This is also used when clearing saved copies. */
import type { Reservation, Trip, TripSnapshot } from "@jeswr/solid-trips";
import { readNotes, readWords } from "../packing";
import type { SeenReaders } from "./saved";

export type Records = Pick<TripSnapshot, "trips" | "reservations">;
export interface OfflineChanges {
  waiting: Operation[];
  /** When the last change was made, in milliseconds. */
  at: number;
  /** After losing access, or a competing edit, wait for a decision before sending again. */
  paused?: "access" | "conflict" | "missing" | "size";
  readers?: SeenReaders | undefined;
  /** Older queues stored copies of trip creations separately from pending edits. */
  creating?: Trip[] | undefined;
}
/** The dates go together: one of each version could end a trip before it begins. */
export type Field = "name" | "destination" | "dates" | "cover" | "archived" | "notes";
export const FIELDS: readonly Field[] = [
  "name",
  "destination",
  "dates",
  "cover",
  "archived",
  "notes",
];
export type Value = string | boolean | undefined;
/** Each request has a durable identity. Older queues marked removals with true. */
export type Operation = Change & { sending?: string | true };
type Removal = { restore?: true };
type Change =
  | { kind: "new trip"; id: string; trip: Trip; known?: string[] }
  | { kind: "field"; id: string; field: Field; from: Value; to: Value }
  /** `nth`: how many items with the same words stand before it. */
  | { kind: "pack" | "unpack" | "tick"; id: string; text: string; nth: number; done: boolean }
  /** `create`: the booking is new too, and not only new to this trip. */
  | {
      kind: "put";
      id: string;
      item: Reservation;
      create: boolean;
      replaces?: Reservation[];
      known?: string[];
    }
  | { kind: "booking"; id: string; from: Reservation; to: Reservation }
  | ({ kind: "take off"; id: string; item: Reservation } & Removal)
  | ({ kind: "delete trip"; id: string; trip: Trip; bookings: Reservation[] } & Removal);

/** A change to a trip's details, notes or packing list. */
export type Edit = Extract<Operation, { kind: "field" | "pack" | "unpack" | "tick" }>;

export const byId = <T extends { id: string }>(records: readonly T[], id: string) =>
  records.find((record) => record.id === id);
export const valueIn = (trip: Trip, field: Field): Value => {
  if (field === "dates") return `${trip.startDate} ${trip.endDate}`;
  if (field === "notes") return readNotes(trip.notes).text.trim() || undefined;
  return trip[field] || undefined;
};
/** The name of one change, the same each time it is worked out. */
export function keyOf(op: Operation): string {
  const more =
    op.kind === "field"
      ? op.field
      : "text" in op
        ? `${op.nth} ${op.text}`
        : "item" in op
          ? op.item.id
          : "";
  return `${op.kind} ${op.id} ${more}`.trim();
}

export const like = (trip: Trip, text: string) =>
  readWords(trip).packing.filter((item) => item.text === text);
export function packingChanges(was: Trip, now: Trip): Operation[] {
  const texts = new Set([...readWords(was).packing, ...readWords(now).packing].map((i) => i.text));
  return [...texts].flatMap((text) => {
    const before = like(was, text);
    const after = like(now, text);
    const op = (kind: "pack" | "unpack" | "tick", nth: number, done: boolean): Operation => ({
      kind,
      id: now.id,
      text,
      nth,
      done,
    });
    return [
      ...after.flatMap(({ done }, nth) => {
        const old = before[nth];
        if (!old) return [op("pack", nth, done)];
        return old.done === done ? [] : [op("tick", nth, done)];
      }),
      // From the last one, so that the others keep their places.
      ...before
        .slice(after.length)
        .reverse()
        .map(({ done }, at) => op("unpack", before.length - 1 - at, done)),
    ];
  });
}
/** What the person changed, in an order in which it can be saved. */
export function changesBetween(
  base: Records,
  now: Records,
  sameBooking: (a: Reservation, b: Reservation) => boolean,
  sameDetails: (a: Reservation, b: Reservation) => boolean,
): Operation[] {
  const added: Operation[] = [];
  const changed: Operation[] = [];
  const put: Operation[] = [];
  const off: Operation[] = [];
  for (const trip of now.trips) {
    let was = byId(base.trips, trip.id);
    if (!was) {
      was = { ...trip, reservations: [] };
      const known = base.trips
        .filter((old) => trip.created && trip.created === old.created)
        .map((old) => old.id);
      added.push({ kind: "new trip", id: trip.id, trip: was, ...(known.length && { known }) });
    }
    for (const field of FIELDS) {
      const from = valueIn(was, field);
      const to = valueIn(trip, field);
      if (from !== to) changed.push({ kind: "field", id: trip.id, field, from, to });
    }
    changed.push(...packingChanges(was, trip));
    const removed = new Set(
      was.reservations.flatMap((id) => {
        const item = byId(base.reservations, id);
        return item && !trip.reservations.includes(id) ? [item] : [];
      }),
    );
    for (const id of trip.reservations) {
      const item = byId(now.reservations, id);
      if (!item || was.reservations.includes(id)) continue;
      const create = !byId(base.reservations, id);
      // Only earlier matches could be mistaken for an interrupted save.
      const known = create
        ? base.reservations.filter((old) => sameDetails(item, old)).map((old) => old.id)
        : [];
      put.push({ kind: "put", id: trip.id, item, create, ...(known.length && { known }) });
    }
    for (const item of removed) off.push({ kind: "take off", id: trip.id, item });
  }
  const booked = now.reservations.flatMap((to): Operation[] => {
    const from = byId(base.reservations, to.id);
    return from && !sameBooking(from, to) ? [{ kind: "booking", id: to.id, from, to }] : [];
  });
  const deleted = base.trips
    .filter(({ id }) => !byId(now.trips, id))
    .map(
      (trip): Operation => ({
        kind: "delete trip",
        id: trip.id,
        trip,
        bookings: base.reservations.filter((item) => trip.reservations.includes(item.id)),
      }),
    );
  return [...added, ...changed, ...booked, ...put, ...off, ...deleted];
}

/** Keep only permissions used by a pending write and creations still awaiting confirmation. */
export function compact({
  waiting,
  at,
  paused,
  readers,
  creating,
}: OfflineChanges): OfflineChanges {
  const affected = new Set(
    waiting.flatMap((op) => (op.kind === "take off" ? [op.id, op.item.id] : [op.id])),
  );
  const seen = Object.entries(readers ?? {}).filter(([id]) => affected.has(id));
  const sent = creating?.filter((trip) =>
    waiting.some((op) => op.kind === "new trip" && op.id === trip.id),
  );
  return {
    waiting,
    at,
    ...(paused && { paused }),
    ...(seen.length && { readers: Object.fromEntries(seen) }),
    ...(sent?.length && { creating: sent }),
  };
}

type Device = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Older versions wrote two complete snapshots. At sign-out the shell has the old list of
 * edit keys, so it can discard unrelated documents without loading the Trips model. */
export function readChanges(storage: Device, key: string): OfflineChanges | undefined {
  const raw = JSON.parse(storage.getItem(key) ?? "null");
  if (typeof raw?.at !== "number") return;
  const { base, now, waiting } = raw;
  if (!base && !now)
    return Array.isArray(waiting) &&
      waiting.length &&
      waiting.every(
        (op) =>
          typeof op?.id === "string" &&
          typeof op.kind === "string" &&
          (op.kind !== "delete trip" || Array.isArray(op.bookings)),
      )
      ? raw
      : undefined;
  if (
    ![base, now].every(
      (records) => Array.isArray(records?.trips) && Array.isArray(records.reservations),
    )
  )
    return;
  const names = new Set<string>(waiting);
  const same = (a: Reservation, b: Reservation) => JSON.stringify(a) === JSON.stringify(b);
  const ops = changesBetween(
    base,
    now,
    (a, b) => (names.size ? !names.has(`booking ${a.id}`) : same(a, b)),
    // A previous booking with these details must never be mistaken for a new one.
    (a, b) =>
      a.kind === b.kind && a.reservationNumber === b.reservationNumber && a.title === b.title,
  );
  const edits = compact({ ...raw, waiting: ops });
  try {
    if (ops.length) storage.setItem(key, JSON.stringify(edits));
    else storage.removeItem(key);
  } catch {
    // The original may be the only copy of unsent work. The edits can still be read.
  }
  return ops.length ? edits : undefined;
}
