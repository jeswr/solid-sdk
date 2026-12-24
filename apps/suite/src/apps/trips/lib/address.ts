// AUTHORED-BY Claude Opus 5.6
/** Where in Trips someone is, as the page's own address: `/trips?trip=…` or `/trips?view=past`. */
import type { Trip } from "@jeswr/solid-trips";

export const views = ["upcoming", "past", "archive"] as const;
export type TripsView = (typeof views)[number];
export const viewLabels: Record<TripsView, string> = {
  upcoming: "Upcoming",
  past: "Past trips",
  archive: "Archive",
};
/** The trip's file name is enough, and keeps the pod's address out of a shared link. */
const slug = (id: string) => (id.split("#")[0] as string).split("/").at(-1) as string;
export const tripHref = (id: string) => `/trips?${new URLSearchParams({ trip: slug(id) })}`;
/** A booking opens in the trip that holds it, or at the trips when none does. */
export const bookingHref = (id: string) => `/trips?${new URLSearchParams({ booking: slug(id) })}`;
export const viewHref = (view: TripsView) =>
  view === "upcoming" ? "/trips" : `/trips?${new URLSearchParams({ view })}`;
export function readView(value: string | null): TripsView {
  return views.find((view) => view === value) ?? "upcoming";
}
/** The trip an address names. `resolve` follows a new trip from its first address to its own. */
export function findTrip(
  trips: readonly Trip[],
  param: string,
  resolve: (id: string) => string,
): Trip | undefined {
  const id = resolve(param);
  return trips.find((trip) => trip.id === id || slug(trip.id) === slug(id));
}
/** The trip that holds the booking an address names. */
export const tripHolding = (trips: readonly Trip[], booking: string): Trip | undefined =>
  trips.find((trip) => trip.reservations.some((id) => slug(id) === booking));
export function tripsIn(view: TripsView, trips: readonly Trip[], today: string): Trip[] {
  const order = view === "upcoming" ? 1 : -1;
  return trips
    .filter((trip) =>
      view === "archive"
        ? trip.archived
        : !trip.archived && (view === "past" ? trip.endDate < today : trip.endDate >= today),
    )
    .sort((a, b) => order * a.startDate.localeCompare(b.startDate));
}
/** A trip whose dates these bookings fall in or touch, soonest first. */
export function tripFor(
  trips: readonly Trip[],
  dates: { startDate: string; endDate: string },
): Trip | undefined {
  return tripsIn("upcoming", trips, dates.startDate).find(
    (trip) => trip.startDate <= dates.endDate,
  );
}
