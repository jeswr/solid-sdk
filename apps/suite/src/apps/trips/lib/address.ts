// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** Where in Trips someone is, as the page's own address: `/trips?trip=…` or `/trips?view=past`. */
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { isTripsDocument, type Trip } from "@jeswr/solid-trips";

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
/** Whether an address has the layout Trips gives a trip: a file directly in `trips/`. */
export function isTripAddress(url: string): boolean {
  return (
    safeHttpIri(url) === url &&
    /^[^?#]+\/trips\/[^/?#]+$/.test(url) &&
    isTripsDocument(new URL(".", url).href, url)
  );
}
/** The trip in someone else's pod that an address names, if it names one. */
export function othersTrip(param: string | null | undefined, storageUrl: string) {
  return param && isTripAddress(param) && !param.startsWith(storageUrl) ? param : undefined;
}
/** More bookings than this are not named in a link. */
export const MOST_NAMED = 60;
/**
 * A link to a trip for someone else. It has the trip's whole address, and the file names of its
 * bookings, so that whoever opens it is asked once to be known to the pod rather than once for the
 * trip and then again for what is on it.
 */
export function sharedTripHref(url: string, bookings: readonly string[] = []): string {
  const query = new URLSearchParams({ trip: url });
  for (const name of new Set(bookings.map(slug).slice(0, MOST_NAMED))) query.append("with", name);
  return `/trips?${query}`;
}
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
