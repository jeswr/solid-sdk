// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Trips in other people's pods, as this account opens them. */
import { bookingBeside, type SharedTrip } from "@jeswr/solid-trips";
import { MOST_NAMED } from "./address";

/** This account's list of trips it opened from other people, on this device. */
export const sharedTripsKey = (webId: string) => `trips:shared:${webId}`;
/** The bookings such a link names, as addresses beside the trip. Any other name is ignored. */
export const bookingsNamed = (url: string, names: readonly string[]): string[] => [
  ...new Set(names.slice(0, MOST_NAMED).flatMap((name) => bookingBeside(url, name) ?? [])),
];
const bookingsKey = (webId: string) => `${sharedTripsKey(webId)}:bookings`;
/** The file names of the bookings read on each trip in the list, by the trip's address. */
function readBookings(storage: () => Storage, webId: string): Record<string, string[]> {
  try {
    const stored: unknown = JSON.parse(storage().getItem(bookingsKey(webId)) ?? "{}");
    return Object.fromEntries(
      Object.entries(Object(stored)).map(([url, names]) => [
        url,
        (Array.isArray(names) ? names : []).filter((name) => typeof name === "string"),
      ]),
    );
  } catch {
    // Without them the reader is only asked a second time.
    return {};
  }
}
export const knownBookings = (storage: () => Storage, webId: string, url: string): string[] =>
  readBookings(storage, webId)[url] ?? [];
/**
 * Keeps which bookings a trip had, so that opening it again asks once for all of them. Trips that
 * are no longer in the list are forgotten here too.
 */
export function rememberBookings(
  storage: () => Storage,
  webId: string,
  listed: readonly { url: string }[],
  trip?: { url: string; bookings: readonly string[]; unread?: SharedTrip["unread"] },
): void {
  const all = readBookings(storage, webId);
  if (trip) {
    const name = (id: string) => id.replace(/#.*/, "").split("/").at(-1) as string;
    const known = new Set(all[trip.url]);
    // A withdrawn agreement or an interrupted refresh can leave just part of the trip unread.
    // Offer those bookings next time only if this reader has already opened them.
    const kept = (trip.unread ?? [])
      .filter(
        ({ url, status }) =>
          known.has(name(url)) &&
          (status === undefined ||
            status === 401 ||
            status === 408 ||
            status === 429 ||
            status >= 500),
      )
      .map(({ url }) => url);
    all[trip.url] = [...trip.bookings, ...kept].slice(0, MOST_NAMED).map(name);
  }
  const kept = Object.entries(all).filter(([url]) => listed.some((item) => item.url === url));
  try {
    if (kept.length)
      storage().setItem(bookingsKey(webId), JSON.stringify(Object.fromEntries(kept)));
    else storage().removeItem(bookingsKey(webId));
  } catch {
    // As above.
  }
}
export interface Withheld {
  /** Private, and the reader hasn't yet agreed to be known to the pod for them. */
  ask: string[];
  /** Not shared with this reader, or kept where a trip's bookings are never asked for. */
  closed: number;
  gone: number;
  /** Anything else, which may work another time. */
  failed: number;
}
/** Why some of a trip's bookings aren't shown. `asked` are those already asked for by name. */
export function withheld(
  { unread, elsewhere }: Pick<SharedTrip, "unread" | "elsewhere">,
  asked: ReadonlySet<string>,
  /** Whether the reader has an account to be known by. */
  canAsk: boolean,
): Withheld {
  const found: Withheld = { ask: [], closed: elsewhere, gone: 0, failed: 0 };
  for (const { url, status } of unread)
    if (status === 401 && canAsk && !asked.has(url)) found.ask.push(url);
    else if (status === 401 || status === 403) found.closed++;
    else if (status === 404 || status === 410) found.gone++;
    else found.failed++;
  return found;
}
