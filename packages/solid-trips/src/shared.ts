// AUTHORED-BY Claude Opus 5.6
/** A trip in someone else's pod, read only. Everything in it is what another person wrote. */
import { fetchRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { parseReservations, parseTrip } from "./model.js";
import type { Reservation, Trip } from "./types.js";

/** The file was read and holds no trip that can be shown. */
export class NotATripError extends Error {
  constructor() {
    super("This file is not a trip");
    this.name = "NotATripError";
  }
}
export interface SharedTrip {
  trip: Trip;
  /** The bookings that could be read. None of them is trusted. */
  bookings: Reservation[];
  /** The bookings kept beside the trip that couldn't be read, with the server's answer if any. */
  unread: { url: string; status?: number | undefined }[];
  /** How many more the trip names that are kept elsewhere, which are never asked for. */
  elsewhere: number;
}
/** More than this many bookings of one trip are not read. */
export const MAX_SHARED_BOOKINGS = 200;
const CONCURRENCY = 4;
const LONG = 10_000;
const SHORT = 300;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function read(fetch: typeof globalThis.fetch, url: string, signal: AbortSignal | undefined) {
  const { dataset } = await fetchRdf(url, {
    fetch: refuseRedirects(fetch),
    maxBytes: 512 * 1024,
    maxQuads: 10_000,
    ...(signal && { signal }),
  });
  return dataset;
}
/** Text of a length that can be shown. */
function clipped<T extends object>(record: T, ...long: string[]): T {
  return Object.fromEntries(
    Object.entries(record).map(([field, value]) => {
      const most = long.includes(field) ? LONG : SHORT;
      return [
        field,
        typeof value === "string" && field !== "id" && value.length > most
          ? `${value.slice(0, most)}…`
          : value,
      ];
    }),
  ) as T;
}
/** The address of a booking kept beside a trip, by its file name in `reservations/`. */
export function bookingBeside(trip: string, name: string): string | undefined {
  const folder = new URL("reservations/", trip).href;
  if (!name || /[/\\?#]/.test(name) || !URL.canParse(name, folder)) return undefined;
  const { href } = new URL(name, folder);
  return href === folder + name ? href : undefined;
}
/**
 * Read a trip by its address, and the bookings on it that are kept in the `reservations/` folder
 * beside it. A trip can name any address as a booking, so nothing else is ever asked for. Rejects
 * with the failure to read the trip itself; one booking that can't be read is only listed.
 * `fetch` decides what the other server learns about the reader.
 */
export async function readSharedTrip(
  fetch: typeof globalThis.fetch,
  url: string,
  signal?: AbortSignal,
): Promise<SharedTrip> {
  const trip = parseTrip(`${url}#it`, await read(fetch, url, signal));
  if (
    !trip ||
    !DAY.test(trip.startDate) ||
    !DAY.test(trip.endDate) ||
    trip.startDate > trip.endDate
  )
    throw new NotATripError();
  const beside = trip.reservations.flatMap((id) => {
    const document = id.split("#")[0] as string;
    const name = document.slice(document.lastIndexOf("/") + 1);
    return id === `${document}#it` && bookingBeside(url, name) === document ? [document] : [];
  });
  const asked = [...new Set(beside)].slice(0, MAX_SHARED_BOOKINGS);
  const bookings: Reservation[] = [];
  const unread: SharedTrip["unread"] = [];
  let next = 0;
  const worker = async () => {
    while (next < asked.length) {
      const document = asked[next++] as string;
      try {
        const found = parseReservations(await read(fetch, document, signal), document, {
          manual: true,
        }).find(({ id }) => id === `${document}#it`);
        if (!found) throw new TypeError("No booking");
        // Tickets are only for the person whose booking it is.
        // Its own warning is passed on. Its word that it is right is not.
        const {
          origin: _origin,
          source: _source,
          tickets: _tickets,
          trust,
          ...rest
        } = clipped(found, "notes");
        bookings.push({ ...rest, ...(trust === "unverified" && { trust }) });
      } catch (error) {
        signal?.throwIfAborted();
        const status = error instanceof Error && "status" in error ? error.status : undefined;
        unread.push({ url: document, status: typeof status === "number" ? status : undefined });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, asked.length) }, worker));
  const order = new Map(asked.map((document, at) => [document, at]));
  return {
    trip: clipped(trip, "notes", "checklist"),
    bookings: bookings.sort((a, b) => a.id.localeCompare(b.id)),
    unread: unread.sort((a, b) => (order.get(a.url) ?? 0) - (order.get(b.url) ?? 0)),
    elsewhere: new Set(trip.reservations).size - asked.length,
  };
}
