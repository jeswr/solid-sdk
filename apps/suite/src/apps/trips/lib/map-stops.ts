// AUTHORED-BY Claude Opus 5.6
/** The places of a trip, in the order they are reached, as words that a map search can find. */
import { airport, bookingName, type Reservation } from "@jeswr/solid-trips";
import { placeOf } from "./calendar-entries";

export interface Stop {
  /** What is searched for, which also tells one stop from another. */
  query: string;
  name: string;
  booking: Reservation;
}
export interface Leg {
  id: string;
  from: string;
  to: string;
}
/** More than this many places are not looked up for one trip: the search is a shared service. */
export const MOST_STOPS = 25;
const JOURNEYS = new Set(["FlightReservation", "TrainReservation", "BusReservation"]);

export function mapStops(bookings: readonly Reservation[]): {
  stops: Stop[];
  legs: Leg[];
  /** Bookings with nothing to look up. */
  placeless: Reservation[];
} {
  const stops = new Map<string, Stop>();
  const legs: Leg[] = [];
  const placeless: Reservation[] = [];
  const add = (booking: Reservation, query: string | undefined, name: string) => {
    const words = query?.trim().slice(0, 300);
    if (!words || (!stops.has(words) && stops.size >= MOST_STOPS)) return undefined;
    if (!stops.has(words)) stops.set(words, { query: words, name, booking });
    return words;
  };
  const end = (booking: Reservation, code: string | undefined, name: string | undefined) => {
    const known = airport(code);
    return known
      ? add(booking, `${known.name} Airport`, known.name)
      : add(booking, name ?? code, name ?? code ?? "");
  };
  const byTime = [...bookings].sort((a, b) => (a.start ?? "~").localeCompare(b.start ?? "~"));
  for (const booking of byTime) {
    if (JOURNEYS.has(booking.kind)) {
      const from = end(booking, booking.fromCode, booking.from);
      const to = end(booking, booking.toCode, booking.to);
      if (from && to && from !== to) legs.push({ id: booking.id, from, to });
      if (!from && !to) placeless.push(booking);
    } else {
      const where = placeOf(booking) ?? booking.from;
      if (!add(booking, where, bookingName(booking))) placeless.push(booking);
    }
  }
  return { stops: [...stops.values()], legs, placeless };
}
