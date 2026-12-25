// AUTHORED-BY Claude Opus 5.6
/**
 * Tickets on this device: copies to open at the gate with no connection, and a list of those that
 * may no longer be on any booking. A ticket's file never changes, so a copy is never out of date.
 */
import type { Trip, TripSnapshot } from "@jeswr/solid-trips";
import { localDay } from "../when";

/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const TICKET_COPIES_PREFIX = "suite.trips.tickets:";
/** `<prefix><webId>\0<storage>`. Listed in `lib/session/device-storage.ts`. */
export const SPARE_TICKETS_PREFIX = "trips:spare-tickets:";
/** How long a ticket stays after the last booking let go of it: long enough for any undo. */
export const SPARE_FOR = 24 * 60 * 60 * 1000;
const FILES = "files";

export interface TicketCopies {
  /** The copy, if there is one. */
  get(url: string): Promise<Blob | undefined>;
  /** Keep exactly these, fetching those that are missing. One that can't be read is left out. */
  keep(urls: readonly string[], read: (url: string) => Promise<Blob>): Promise<void>;
  /** Delete every copy. */
  forget(): Promise<void>;
  close(): void;
}
interface Copy {
  bytes: ArrayBuffer;
  type: string;
}
export function ticketCopies(webId: string, storageUrl: string): TicketCopies {
  const name = `${TICKET_COPIES_PREFIX}${JSON.stringify([webId, storageUrl])}`;
  let connection: Promise<IDBDatabase> | undefined;
  /** Closed, or the copies were deleted at sign-out, which nothing here may undo. */
  let over = false;
  const open = () => {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(FILES);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        // Signing out deletes the database; it must not wait for this page.
        db.onversionchange = () => {
          db.close();
          over = true;
        };
        resolve(db);
      };
    });
    return connection;
  };
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | undefined> => {
    if (over) return undefined;
    const db = await open();
    if (over) return undefined;
    const transaction = db.transaction(FILES, mode);
    const asked = work(transaction.objectStore(FILES));
    return new Promise<T>((resolve, reject) => {
      transaction.oncomplete = () => resolve(asked.result);
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    async get(url) {
      const copy = await run<Copy | undefined>("readonly", (store) => store.get(url));
      return copy && new Blob([copy.bytes], { type: copy.type });
    },
    async keep(urls, read) {
      const kept = new Set(await run("readonly", (store) => store.getAllKeys()));
      for (const url of kept)
        if (!urls.includes(String(url))) await run("readwrite", (store) => store.delete(url));
      for (const url of new Set(urls)) {
        if (kept.has(url) || over) continue;
        try {
          const file = await read(url);
          const copy: Copy = { bytes: await file.arrayBuffer(), type: file.type };
          await run("readwrite", (store) => store.put(copy, url));
        } catch {
          // The next time Trips opens, it is tried again.
        }
      }
    },
    async forget() {
      over = true;
      (await connection)?.close();
      await new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      });
    },
    close() {
      over = true;
      void connection?.then(
        (db) => db.close(),
        () => {},
      );
    },
  };
}
type Shown = Pick<TripSnapshot, "trips" | "reservations">;
/** Every ticket on a booking. */
export const namedTickets = ({ reservations }: Pick<Shown, "reservations">): Set<string> =>
  new Set(reservations.flatMap((item) => (item.tickets ?? []).map(({ url }) => url)));
/** The tickets to have at hand: those of trips that aren't over. */
export function neededTickets({ trips, reservations }: Shown, now: Date): string[] {
  const today = localDay(now);
  const ahead = ({ endDate, archived }: Trip) => !archived && endDate >= today;
  const ids = new Set(trips.filter(ahead).flatMap((trip) => trip.reservations));
  return [...namedTickets({ reservations: reservations.filter(({ id }) => ids.has(id)) })];
}

type Store = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** The tickets that may be on no booking, each with when it was let go of or added. */
export function spareTickets(storage: Store, webId: string, storageUrl: string) {
  const key = `${SPARE_TICKETS_PREFIX}${webId}\u0000${storageUrl}`;
  const read = (): Map<string, number> => {
    try {
      const saved: unknown = JSON.parse(storage().getItem(key) ?? "[]");
      return new Map(
        (Array.isArray(saved) ? saved : []).filter(
          (entry): entry is [string, number] =>
            Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number",
        ),
      );
    } catch {
      return new Map();
    }
  };
  const write = (spare: Map<string, number>) => {
    try {
      if (spare.size) storage().setItem(key, JSON.stringify([...spare]));
      else storage().removeItem(key);
    } catch {
      // Without the list a file stays in the pod, private, and nothing is lost.
    }
  };
  return {
    note(urls: Iterable<string>, at: number) {
      const spare = read();
      const before = spare.size;
      for (const url of urls) spare.set(url, at);
      if (spare.size || before) write(spare);
    },
    /** Those let go of long enough ago to be deleted. */
    due: (at: number) =>
      [...read()].flatMap(([url, since]) => (at - since >= SPARE_FOR ? [url] : [])),
    settle(urls: readonly string[]) {
      const spare = read();
      for (const url of urls) spare.delete(url);
      write(spare);
    },
  };
}
