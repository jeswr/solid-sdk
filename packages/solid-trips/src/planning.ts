// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { isAllDay } from "./model.js";
import { airport, placeIn } from "./places.js";
import type { Reservation, ReservationInput, Trip } from "./types.js";

const DAY = 86_400_000;
/** Three clear days between bookings starts a new suggestion. */
export const DEFAULT_GAP_DAYS = 3;
const key = (value: string) => value.trim().toLocaleLowerCase("en-GB");
const referenceKey = (item: Reservation, ...leg: string[]) =>
  item.reservationNumber?.trim() && item.provider?.trim()
    ? JSON.stringify([key(item.reservationNumber), key(item.provider), ...leg])
    : item.id;
/** One reference often covers the way out and the way back: each leg is a booking of its own. */
export function bookingKey(item: Reservation): string {
  const from = item.fromCode ?? item.from;
  const to = item.toCode ?? item.to;
  return from?.trim() && to?.trim() ? referenceKey(item, key(from), key(to)) : referenceKey(item);
}
/**
 * Trusted means a verified email markup sender, or the user's own manual record that
 * claims no email trust. Missing trust on any other record is never trusted.
 */
export function isTrusted(item: Pick<Reservation, "trust" | "origin">): boolean {
  return item.trust === "verified" || (item.origin === "manual" && item.trust !== "unverified");
}
/** Whether `shown` is what {@link deduplicate} shows in place of `item` (or is the item itself). */
export function standsFor(shown: Reservation, item: Reservation): boolean {
  return (
    bookingKey(shown) === bookingKey(item) ||
    (isTrusted(shown) && !isTrusted(item) && referenceKey(shown) === referenceKey(item))
  );
}
/**
 * A trusted copy always beats an untrusted one, whatever its timestamp, so a spoofed
 * later email cannot replace a verified booking. Within a trust rank the newest
 * `modified` wins; equal timestamps use the lexical identifier for stable results.
 * Under a trusted booking's reference an untrusted one is left out even for another journey:
 * otherwise a spoofed "change of route" would show up beside it.
 */
export function deduplicate(reservations: readonly Reservation[]): Reservation[] {
  const vouched = new Set(reservations.filter(isTrusted).map((item) => referenceKey(item)));
  const byKey = new Map<string, Reservation>();
  for (const item of reservations) {
    if (!isTrusted(item) && vouched.has(referenceKey(item))) continue;
    const k = bookingKey(item);
    const old = byKey.get(k);
    const parsedTime = Date.parse(item.modified ?? "");
    const parsedPrevious = Date.parse(old?.modified ?? "");
    const time = Number.isFinite(parsedTime) ? parsedTime : Number.NEGATIVE_INFINITY;
    const previous = Number.isFinite(parsedPrevious) ? parsedPrevious : Number.NEGATIVE_INFINITY;
    if (!old || time > previous || (time === previous && item.id < old.id)) byKey.set(k, item);
  }
  return [...byKey.values()].sort((a, b) => a.id.localeCompare(b.id));
}
/** The clock part of a time; an all-day date, even with a timezone, has none and sorts first. */
function clock(value: string | undefined): string {
  if (value?.[10] !== "T") return "";
  const local = value.slice(11).replace(/(?:Z|[+-]\d\d:\d\d)$/, "");
  if (local.length === 5) return `${local}:00`;
  return local.includes(".") ? local.replace(/0+$/, "").replace(/\.$/, "") : local;
}
/** A trip's bookings, one per confirmation: the copy {@link deduplicate} prefers. */
export function tripBookings(
  trip: Pick<Trip, "reservations">,
  reservations: readonly Reservation[],
): Reservation[] {
  const ids = new Set(trip.reservations);
  const linked = reservations.filter((item) => ids.has(item.id));
  return deduplicate(reservations).filter((entry) => linked.some((item) => standsFor(entry, item)));
}
/** Keep calendar dates and local clock spelling; never infer a zone from a place. */
export function itinerary(trip: Pick<Trip, "reservations">, reservations: readonly Reservation[]) {
  const days = new Map<string, Reservation[]>();
  for (const item of tripBookings(trip, reservations)) {
    const date = item.start?.slice(0, 10) ?? "Undated";
    days.set(date, [...(days.get(date) ?? []), item]);
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => ({
      date,
      items: items.sort(
        (a, b) => clock(a.start).localeCompare(clock(b.start)) || a.id.localeCompare(b.id),
      ),
    }));
}
/** A stay or a hire has two moments worth a line of their own: taking it up and giving it back. */
const HELD: ReadonlySet<string> = new Set(["LodgingReservation", "RentalCarReservation"]);
export interface TripMoment {
  item: Reservation;
  /** `end` is a check-out or a car's return; every other booking is only its `start`. */
  phase: "start" | "end";
}
export interface TripDay {
  date: string;
  moments: TripMoment[];
  /** Stays that began on an earlier day and end on a later one. */
  staying: Reservation[];
  /** The day is outside the trip's own dates, and shown because something is booked on it. */
  outside: boolean;
}
/** Longer trips list only the days with something on them. */
export const MAX_LISTED_DAYS = 92;
/** Every day of a trip in order, free ones included, with what happens on it. */
export function tripDays(
  trip: Pick<Trip, "reservations" | "startDate" | "endDate">,
  reservations: readonly Reservation[],
): { days: TripDay[]; undated: Reservation[] } {
  const items = tripBookings(trip, reservations);
  const undated = items.filter((item) => !item.start);
  const byDate = new Map<string, TripMoment[]>();
  const put = (date: string, moment: TripMoment) =>
    byDate.set(date, [...(byDate.get(date) ?? []), moment]);
  for (const item of items) {
    if (!item.start) continue;
    put(item.start.slice(0, 10), { item, phase: "start" });
    if (HELD.has(item.kind) && item.end && item.end.slice(0, 10) >= item.start.slice(0, 10))
      put(item.end.slice(0, 10), { item, phase: "end" });
  }
  const first = dayNumber(trip.startDate);
  const length = (dayNumber(trip.endDate) - first) / DAY + 1;
  if (length >= 1 && length <= MAX_LISTED_DAYS)
    for (let day = 0; day < length; day++) {
      const date = new Date(first + day * DAY).toISOString().slice(0, 10);
      if (!byDate.has(date)) byDate.set(date, []);
    }
  const time = ({ item, phase }: TripMoment) => clock(phase === "start" ? item.start : item.end);
  const days = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, moments]) => ({
      date,
      moments: moments.sort(
        (a, b) =>
          time(a).localeCompare(time(b)) ||
          // Out of one room before into the next, when neither gives a time.
          a.phase.localeCompare(b.phase) ||
          a.item.id.localeCompare(b.item.id),
      ),
      staying: items.filter(
        (item) =>
          item.kind === "LodgingReservation" &&
          !!item.start &&
          !!item.end &&
          item.start.slice(0, 10) < date &&
          item.end.slice(0, 10) > date,
      ),
      outside: date < trip.startDate || date > trip.endDate,
    }));
  return { days, undated };
}
const place = (code: string | undefined, name: string | undefined) =>
  airport(code)?.city ?? name ?? code;
/** What to call a booking: its own name, or one made from what it is and where it goes. */
export function bookingName(item: ReservationInput): string {
  if (item.title?.trim()) return item.title;
  const to = place(item.toCode, item.to);
  const from = place(item.fromCode, item.from);
  const journey = (kind: string) =>
    to
      ? `${kind} to ${to}`
      : from
        ? `${kind} from ${from}`
        : item.number
          ? `${kind} ${item.number}`
          : kind;
  switch (item.kind) {
    case "FlightReservation":
      return journey("Flight");
    case "TrainReservation":
      return journey("Train");
    case "BusReservation":
      return journey("Bus");
    case "LodgingReservation":
      return item.provider ?? "Somewhere to stay";
    case "FoodEstablishmentReservation":
      return item.provider ?? "Table reservation";
    case "RentalCarReservation":
      return item.provider ? `Hire car from ${item.provider}` : "Hire car";
    default:
      return item.provider ?? "Activity";
  }
}
/**
 * How long a booking lasts, in minutes. Two offsets give the real length. Without both, only
 * something that stays in one place can be measured, because a journey may change clocks.
 */
export function bookingMinutes(item: Pick<ReservationInput, "kind" | "start" | "end">) {
  const { start, end } = item;
  if (!start || !end || isAllDay(start) || isAllDay(end)) return undefined;
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/;
  const both = zoned.test(start) && zoned.test(end);
  const travels = ["FlightReservation", "TrainReservation", "BusReservation"].includes(item.kind);
  if (!both && travels) return undefined;
  const stamp = (value: string) => Date.parse(both ? value : `${value.replace(zoned, "")}Z`);
  const minutes = Math.round((stamp(end) - stamp(start)) / 60_000);
  return minutes > 0 ? minutes : undefined;
}
function dayNumber(value: string | undefined): number {
  return Date.parse(`${value?.slice(0, 10)}T00:00:00Z`);
}
function lastDay(item: Reservation): number {
  const end = dayNumber(item.end);
  return Number.isFinite(end) ? Math.max(end, dayNumber(item.start)) : dayNumber(item.start);
}
function destination(item: Reservation): string {
  return item.toCode ?? item.to ?? item.location ?? item.address ?? item.title ?? "Travel";
}
/** Suggestions only: explicit membership always wins, including older duplicate IRIs. */
export function groupIntoTrips(
  reservations: readonly Reservation[],
  existingTrips: readonly Trip[],
  options: { gapDays?: number; homeAirport?: string } = {},
): Trip[] {
  const gap = options.gapDays ?? DEFAULT_GAP_DAYS;
  if (!Number.isFinite(gap) || gap < 0) throw new TypeError("gapDays must be non-negative");
  const claimed = new Set(existingTrips.flatMap((trip) => trip.reservations));
  const claimedKeys = new Set(reservations.filter((item) => claimed.has(item.id)).map(bookingKey));
  const items = deduplicate(reservations)
    .filter(
      (item) =>
        !claimed.has(item.id) &&
        !claimedKeys.has(bookingKey(item)) &&
        Number.isFinite(dayNumber(item.start)),
    )
    .sort(
      (a, b) =>
        dayNumber(a.start) - dayNumber(b.start) ||
        (a.start ?? "").localeCompare(b.start ?? "") ||
        a.id.localeCompare(b.id),
    );
  const groups: Reservation[][] = [];
  let group: Reservation[] = [];
  let latest = 0;
  let home = options.homeAirport ? key(options.homeAirport) : "";
  let returned = false;
  for (const item of items) {
    const start = dayNumber(item.start);
    const nextDestination = destination(item);
    const currentDestinations = new Set(
      group.flatMap((entry) =>
        [entry.toCode, entry.to, entry.location, entry.address]
          .filter((v): v is string => !!v)
          .map(key),
      ),
    );
    const transport = [
      "FlightReservation",
      "TrainReservation",
      "BusReservation",
      "RentalCarReservation",
    ].includes(item.kind);
    const differentStay =
      !transport &&
      currentDestinations.size > 0 &&
      !currentDestinations.has(key(nextDestination)) &&
      start > latest + DAY;
    if (group.length && (returned || start - latest > gap * DAY || differentStay)) {
      groups.push(group);
      group = [];
      home = options.homeAirport ? key(options.homeAirport) : "";
    }
    if (item.kind === "FlightReservation") home ||= key(item.fromCode ?? "");
    group.push(item);
    latest = Math.max(group.length === 1 ? Number.NEGATIVE_INFINITY : latest, lastDay(item));
    returned = item.kind === "FlightReservation" && !!home && key(item.toCode ?? "") === home;
  }
  if (group.length) groups.push(group);
  return groups.map((members) => {
    const first = members[0] as Reservation;
    const end = Math.max(...members.map(lastDay));
    // A hotel read from a confirmation may say only its dates: the flight after it says where.
    const placed = members.find((item) => item.toCode ?? item.to ?? item.location ?? item.address);
    // The code stays the thing compared above; people read the city.
    const where =
      placed &&
      (airport(placed.toCode)?.city ??
        (placed.toCode || placed.to || placed.location
          ? undefined
          : placeIn(placed.address)?.name) ??
        destination(placed));
    return {
      id: `suggestion:${encodeURIComponent(first.id)}`,
      name: where ? `Trip to ${where}` : bookingName(first),
      destination: where,
      startDate: first.start?.slice(0, 10) as string,
      endDate: new Date(end).toISOString().slice(0, 10),
      reservations: members.map((entry) => entry.id),
    };
  });
}
