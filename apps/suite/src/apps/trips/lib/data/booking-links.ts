// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { isInline, type Reservation, type Trip, type TripsStore } from "@jeswr/solid-trips";

/** An inline booking has a link and details in the same trip. Change both together,
 * whether editing now, replaying, or reading a saved copy with changes applied. */
export const withoutBookings = (trip: Trip, drop: ReadonlySet<string>): Trip => ({
  ...trip,
  reservations: trip.reservations.filter((id) => !drop.has(id)),
  inline: trip.inline?.filter((item) => !drop.has(item.id)),
});
/** `all`, and those of `more` that it doesn't have yet. */
export const merged = (all: readonly Reservation[], more: readonly Reservation[]) => [
  ...all,
  ...more.filter((item) => !all.some(({ id }) => id === item.id)),
];
/** One that is kept inside the trip's own document goes back there with its details. */
const inside = (trip: Trip, items: readonly Reservation[]) => {
  const kept = items.filter((item) => isInline(trip.id, item.id));
  return kept.length ? { inline: merged(trip.inline ?? [], kept) } : {};
};
export const onto = (trip: Trip, items: readonly Reservation[]): Trip => ({
  ...trip,
  ...inside(trip, items),
  reservations: [...new Set([...trip.reservations, ...items.map(({ id }) => id)])],
});

/** The offline store needs the results of a Mail scan that were never in its saved copy. */
export type TripsStoreWithLinks = TripsStore & {
  saveLinked?: (trip: Trip, items: readonly Reservation[]) => Promise<Trip>;
};
