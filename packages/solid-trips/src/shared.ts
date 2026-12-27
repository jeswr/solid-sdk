// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** A trip in someone else's pod. Everything in it is what another person wrote. */
import { fetchRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { wacAllowOf } from "@jeswr/storage-client";
import {
  checkDocumentSize,
  documentLimits,
  entities,
  isInline,
  parseReservations,
  parseTrip,
  prepareTrip,
} from "./model.js";
import type { Reservation, Trip } from "./types.js";

/** The file was read and holds no trip that can be shown. */
export class NotATripError extends Error {
  constructor() {
    super("This file is not a trip");
    this.name = "NotATripError";
  }
}
/** The trip was changed somewhere else again while this change was being saved. */
export class SharedTripChangedError extends Error {
  constructor() {
    super("This trip has changed since it was read");
    this.name = "SharedTripChangedError";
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
  /** Whether the server says that this reader may change the trip's own document. */
  editable: boolean;
}
/** More than this many bookings of one trip are not read. */
export const MAX_SHARED_BOOKINGS = 200;
const CONCURRENCY = 4;
const LONG = 10_000;
const SHORT = 300;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function get(
  fetch: typeof globalThis.fetch,
  url: string,
  signal: AbortSignal | undefined,
  headers?: Record<string, string>,
) {
  return fetchRdf(url, {
    fetch: refuseRedirects(fetch),
    ...documentLimits,
    ...(signal && { signal }),
    ...(headers && { headers }),
  });
}
const read = async (...request: Parameters<typeof get>) => (await get(...request)).dataset;
/** The trip a document holds, if it is one that can be shown. */
function tripIn(url: string, dataset: Parameters<typeof parseTrip>[1]): Trip {
  const trip = parseTrip(`${url}#it`, dataset);
  if (
    !trip ||
    !DAY.test(trip.startDate) ||
    !DAY.test(trip.endDate) ||
    trip.startDate > trip.endDate
  )
    throw new NotATripError();
  return trip;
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
/** A direct, canonical data document. Access and metadata documents are never travel records. */
export function isTripsDocument(folder: string, url: string) {
  if (!url.startsWith(folder) || !URL.canParse(url) || new URL(url).href !== url) return false;
  try {
    const name = decodeURIComponent(url.slice(folder.length));
    return !!name && !/[/\\?#%]|\.(?:acl|acr|meta)$/i.test(name);
  } catch {
    return false;
  }
}
/** The address of a booking kept beside a trip, by its file name in `reservations/`. */
export function bookingBeside(trip: string, name: string): string | undefined {
  const folder = new URL("reservations/", trip).href;
  const href = folder + name;
  return isTripsDocument(folder, href) && !name.includes(":") ? href : undefined;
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
  const { dataset, headers } = await get(fetch, url, signal);
  const trip = tripIn(url, dataset);
  const inside = new Set(trip.reservations.filter((id) => isInline(trip.id, id)));
  const beside = trip.reservations.flatMap((id) => {
    const document = id.split("#")[0] as string;
    const name = document.slice(document.lastIndexOf("/") + 1);
    return id === `${document}#it` && bookingBeside(url, name) === document ? [document] : [];
  });
  const asked = [...new Set(beside)].slice(0, MAX_SHARED_BOOKINGS);
  const bookings: Reservation[] = (trip.inline ?? []).map((item) => {
    const { source: _source, ...rest } = clipped(item, "notes");
    return rest;
  });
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
    unread: unread.sort((a, b) => (order.get(a.url) as number) - (order.get(b.url) as number)),
    elsewhere: new Set(trip.reservations).size - inside.size - asked.length,
    editable: wacAllowOf(headers)?.write === true,
  };
}
/**
 * Change a trip in someone else's pod that its reader may edit. `change` is handed the trip as the
 * pod holds it now, never the shortened copy that is shown, so whatever else was written meanwhile
 * stays; it is asked once more when the trip changes again on the way. Only the trip's own document
 * is ever written, with the bookings inside it.
 */
export async function changeSharedTrip(
  fetch: typeof globalThis.fetch,
  url: string,
  change: (now: Trip) => Trip,
  signal?: AbortSignal,
): Promise<void> {
  const http = refuseRedirects(fetch);
  for (let tries = 0; tries < 2; tries++) {
    const { dataset, etag, headers } = await get(fetch, url, signal, {
      "cache-control": "no-cache",
    });
    if (!etag || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag))
      throw new Error("A version is required to change this trip safely");
    const now = tripIn(url, dataset);
    // An editor may have become a viewer while offline, or between the two attempts.
    if (wacAllowOf(headers)?.write !== true)
      throw Object.assign(new Error("This trip is read-only"), { status: 403 });
    const next = change(now);
    if (next === now) return;
    const { graph } = prepareTrip({
      ...next,
      id: now.id,
      created: now.created,
      modified: new Date().toISOString(),
    });
    const response = await http(url, {
      method: "PUT",
      body: checkDocumentSize(await entities.Trip.storeToTurtle(graph), graph.size),
      headers: { "content-type": "text/turtle", "if-match": etag },
      ...(signal && { signal }),
    });
    await response.body?.cancel();
    if (response.ok) return;
    if (response.status !== 412)
      throw Object.assign(new Error("The trip was not saved"), { status: response.status });
  }
  throw new SharedTripChangedError();
}
