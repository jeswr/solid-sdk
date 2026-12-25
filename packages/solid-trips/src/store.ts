// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { checkOwnerOnly, createOwnerOnlySweep, type OwnerOnlySweep } from "@jeswr/pod-access";
import { readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import type { TypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import {
  entities,
  isInline,
  parseReservations,
  parseTrip,
  prepareReservation,
  prepareTrip,
  SCHEMA,
} from "./model.js";
import { groupIntoTrips } from "./planning.js";
import { includes, NOBODY } from "./readers.js";
import { isTripsDocument as childOf } from "./shared.js";
import { MAX_TICKET_BYTES, ticketBlob, ticketName, ticketTypes } from "./tickets.js";
import { TypeIndexSetupError, tripsTypeIndex } from "./type-index.js";
import {
  type ExtractMarkup,
  type Readers,
  type ReadNotice,
  type Reservation,
  type ReservationInput,
  reservationKinds,
  type TicketFile,
  type Trip,
  type TripSnapshot,
} from "./types.js";

export interface StorePorts {
  storage: StorageClient;
  index: Pick<TypeIndex, "findAll" | "register">;
  /**
   * Owner-only access for a Trips container or document. With `created` (this call just made
   * the resource and has written nothing into it) the port may establish owner-only access
   * and must then verify it. Otherwise it must only verify: it never changes the access of a
   * resource the user already had. Refusals are a {@link TripsPrivacyError}. `sweep` joins the
   * checks of one load; it is never passed before a write.
   */
  protect(url: string, folder: boolean, created: boolean, sweep?: OwnerOnlySweep): Promise<void>;
  /**
   * Who besides the owner can read a document. It must reject with a {@link TripsPrivacyError}
   * when anyone else may do more than read it, or when its access can't be read in full. Only a
   * trip's own document may have `editors`, who are named people. It never changes access. Without this port every document must be owner-only.
   */
  readers?(url: string, sweep?: OwnerOnlySweep): Promise<Readers>;
  verifyPrivateIndex?(): Promise<void>;
  /** Budget for reading the user's own Trips containers; exceeding it gives a partial notice. */
  loadBudget?: { maxPages?: number; timeoutMs?: number };
}
/** Generous defaults: own containers are owner-written, but a server can still page forever. */
export const DEFAULT_LOAD_BUDGET = { maxPages: 100, timeoutMs: 60_000 } as const;
/** Scanned documents read and verified at once; the total number of requests is unchanged. */
const SCAN_CONCURRENCY = 4;
/** The user's own documents read at once when Trips opens. */
const LOAD_CONCURRENCY = 8;
const DOCUMENT_BYTES = 512 * 1024;

function strongEtag(etag: string | null): boolean {
  return etag !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag);
}

function checkDocumentSize(body: string): string {
  if (new TextEncoder().encode(body).byteLength > DOCUMENT_BYTES)
    throw new RangeError("Trips documents cannot exceed 512 KiB");
  return body;
}
/**
 * Trips will not keep private data in a place it cannot prove is owner-only. `shared` means
 * the folder (pre-existing, so never rewritten) is readable by others or its access could not
 * be verified; `unestablished` means a folder Trips just created could not be made private.
 * `readers` means a document can be read by someone it could not be read by when its owner last
 * saw who it is shared with. None of them changes anyone's sharing.
 */
export class TripsPrivacyError extends Error {
  constructor(
    message: string,
    readonly reason: "shared" | "unestablished" | "unverified" | "readers",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "TripsPrivacyError";
  }
}
const sharedDocument = () =>
  new TripsPrivacyError(
    "Someone else may be able to change this document, or its access could not be read. Trips has not changed its sharing.",
    "shared",
  );
/** Type Index registration is discovery metadata: it is retried later and never blocks Trips. */
export type TripsRegistration =
  | { status: "pending" }
  | { status: "registered" }
  | { status: "skipped"; message: string }
  | { status: "failed"; message: string; cause: unknown };
/**
 * The trip write may or may not have committed (network loss, timeout, 5xx, a malformed
 * success). Callers must not compensate as though it failed; reload and check instead.
 */
export class UnconfirmedWriteError extends Error {
  constructor(cause: unknown) {
    super("Could not confirm whether the change reached your pod", { cause });
    this.name = "UnconfirmedWriteError";
  }
}
/** The booking was edited somewhere else since it was read, so nothing was written over it. */
export class BookingChangedError extends Error {
  constructor() {
    super("This booking has changed since it was opened");
    this.name = "BookingChangedError";
  }
}
/**
 * The same booking details, wherever and whenever each was saved and whether or not it is
 * trusted. A booking that was put back at a new address has the same details as the one deleted.
 */
export function sameDetails(a: Reservation, b: Reservation): boolean {
  const facts = ({
    id: _id,
    etag: _etag,
    origin: _origin,
    trust: _trust,
    modified: _modified,
    tickets = [],
    ...rest
  }: Reservation) =>
    JSON.stringify([
      Object.entries(rest)
        .filter(([, value]) => value !== undefined)
        .sort(([x], [y]) => x.localeCompare(y)),
      // An offline upload learns the address and name in a different order to a read.
      tickets.map(({ name, url }) => [name, url]),
    ]);
  return facts(a) === facts(b);
}
/** Equal in every field the document states; where it was read from does not matter. */
const sameBooking = (a: Reservation, b: Reservation) =>
  a.id === b.id && a.modified === b.modified && sameDetails(a, b);
/** A definite refusal: the request never ran (scope, unsupported) or a 4xx other than 408. */
function definiteRefusal(error: unknown): error is StorageError {
  if (!(error instanceof StorageError)) return false;
  if (error.code === "scope" || error.code === "unsupported") return true;
  return error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 408;
}
/** Results keep the order of `items`; `run` handles its own failures. */
async function mapLimited<T, U>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await run(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
export interface TripsInitialiseOptions {
  /**
   * Return before the Type Index is updated. The outcome follows in `registration`; await
   * `registered` for it.
   */
  deferRegistration?: boolean;
  /**
   * Also read the user's trips, beside the folder checks when both folders already exist. The
   * snapshot is returned only once those checks have finished, and a failed check still rejects.
   */
  load?: boolean;
}
const documentOf = (id: string) => id.split("#")[0] as string;
export function createTripsStore(ports: StorePorts) {
  const { storage, index, protect } = ports;
  const budget = { ...DEFAULT_LOAD_BUDGET, ...ports.loadBudget };
  let base = new URL("trips/", storage.root).href;
  let manual = new URL("reservations/", base).href;
  // Conditional cleanup cannot delete another writer's intervening update.
  async function cleanup(url: string, etag: string | null | undefined) {
    if (!etag) return;
    try {
      await storage.delete(url, { ifMatch: etag });
    } catch {
      /* Best effort; preserve the original failure. */
    }
  }
  /** Folders (by URL) that already existed and could not be verified owner-only. */
  const unprivate = new Set<string>();
  /** Who could read each document when it was last looked at, which is what its owner is shown. */
  const seen = new Map<string, Readers>();
  const readersOf = async (url: string, sweep?: OwnerOnlySweep): Promise<Readers> => {
    if (ports.readers) {
      const readers = await ports.readers(url, sweep);
      // A trip may have editors. Nobody but the owner may ever write anywhere else in Trips.
      if (readers.editors.length && !childOf(base, url)) throw sharedDocument();
      return readers;
    }
    await protect(url, false, false, sweep);
    return NOBODY;
  };
  /**
   * Before a change to a document that exists: nobody may read it whom the owner has not been
   * shown as a reader, and nobody may change it whom they have not been shown as an editor of
   * the trip. Read afresh each time.
   */
  async function requireAsSeen(url: string) {
    const now = await readersOf(url);
    const known = seen.get(url) ?? NOBODY;
    seen.set(url, now);
    if (!includes(known, now))
      throw new TripsPrivacyError(
        "Someone can open this who could not when it was last shown",
        "readers",
      );
  }
  /** Look at who can read a document, for its owner to be shown. A failure forgets them. */
  async function look(url: string, sweep?: OwnerOnlySweep) {
    try {
      seen.set(url, await readersOf(url, sweep));
    } catch (error) {
      seen.delete(url);
      throw error;
    }
  }
  /**
   * An empty document of its own. One that is put back gets the address it had, where the server
   * allows that, so that links to it lead to it again.
   */
  async function blank(container: string, at?: string, exact = false) {
    if (at && storage.protocol === "solid" && childOf(container, at))
      try {
        return await storage.create(container, null, { contentType: "text/turtle", exactUrl: at });
      } catch (error) {
        // Undo can use a new address. Retrying an offline creation must never make a second copy.
        if (!definiteRefusal(error)) throw error;
        if (exact && (error.status !== 409 || (await exists(at)))) throw error;
      }
    return storage.create(container, null, { contentType: "text/turtle" });
  }
  let registration: TripsRegistration = { status: "pending" };
  let registered: Promise<TripsRegistration> | undefined;
  let manualExists = true;
  async function exists(url: string) {
    try {
      await storage.head(url);
      return true;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
      return false;
    }
  }
  async function folder(parent: string, name: string, found: Promise<boolean>) {
    let url = new URL(`${name}/`, parent).href;
    let created: Awaited<ReturnType<StorageClient["create"]>> | undefined;
    if (!(await found)) {
      created = await storage.create(parent, null, { name, kind: "container" });
      url = assertWithinPodScope(parent, created.url, { allowRoot: false });
    }
    try {
      // Only a folder this call created is sealed. A pre-existing one is verified, and when it
      // is not owner-only it is left exactly as the user set it up: private writes refuse.
      await protect(url, true, created !== undefined);
      unprivate.delete(url);
    } catch (error) {
      if (!created && error instanceof TripsPrivacyError) unprivate.add(url);
      else {
        if (created?.etagSource === "response") await cleanup(url, created.etag);
        throw error;
      }
    }
    return url;
  }
  /** Re-verify (never repair) the container immediately before a private write. */
  async function requirePrivate(container: string) {
    await protect(container, true, false);
    // A folder that was shared at open and is private now no longer blocks registration.
    unprivate.delete(container);
  }
  async function register() {
    if (unprivate.has(base)) {
      registration = {
        status: "skipped",
        message: "Your Trips folder is shared, so Trips was not added to your private Type Index.",
      };
      return registration;
    }
    try {
      await ports.verifyPrivateIndex?.();
      await index.register(`${SCHEMA}Trip`, { container: base }, { index: "private" });
      registration = { status: "registered" };
    } catch (cause) {
      registration = {
        status: "failed",
        message:
          cause instanceof TypeIndexSetupError
            ? cause.message
            : "Trips could not be added to your Type Index yet. Your trips are still available; try again later.",
        cause,
      };
    }
    return registration;
  }
  async function initialise(options: TripsInitialiseOptions = {}) {
    const trips = new URL("trips/", storage.root).href;
    const reservations = new URL("reservations/", trips).href;
    // Both folders exist on every reopen: look for them, and check them, side by side.
    const found = exists(trips);
    const manualFound = exists(reservations);
    // Its failure is reported when the reservations folder is reached below.
    manualFound.catch(() => undefined);
    base = trips;
    manual = reservations;
    manualExists = true;
    let snapshot: TripSnapshot | undefined;
    if ((await found) && (await manualFound)) {
      const checks = Promise.all([
        folder(storage.root, "trips", found),
        folder(trips, "reservations", manualFound),
      ]);
      [snapshot] = await Promise.all([options.load ? load() : undefined, checks]);
    } else {
      base = await folder(storage.root, "trips", found);
      manual = new URL("reservations/", base).href;
      const present = manual === reservations ? manualFound : exists(manual);
      // Do not add folders inside one the user shares. An existing one is only verified.
      if (unprivate.has(base) && !(await present)) manualExists = false;
      else manual = await folder(base, "reservations", present);
      if (options.load) snapshot = await load();
    }
    registered = register();
    if (!options.deferRegistration) await registered;
    return snapshot;
  }
  async function read(url: string, signal?: AbortSignal, headers?: RequestInit["headers"]) {
    const scoped = assertWithinPodScope(storage.root, documentOf(url));
    const response = await storage.read(scoped, {
      signal,
      headers,
      accept: "text/turtle, application/ld+json;q=0.9",
    });
    const dataset = await parseRdf(response.body ?? "", response.contentType, {
      baseIRI: scoped,
      maxBytes: DOCUMENT_BYTES,
      maxQuads: 10000,
      signal,
    });
    return { dataset, etag: response.etag };
  }
  /** Own containers have a generous page budget; connector scans have tighter ones. */
  async function documents(
    container: string,
    notice: ReadNotice,
    signal: AbortSignal,
    cap = Infinity,
    maxPages = 8,
  ) {
    const urls = new Set<string>();
    let cursor: import("@jeswr/storage-client").PageCursor | undefined;
    const visited = new Set<string>();
    let pages = 0;
    do {
      try {
        signal.throwIfAborted();
        const page = await storage.list(container, { cursor, signal, maxBytes: 1024 * 1024 });
        for (const entry of page.items) {
          if (entry.kind === "container") continue;
          try {
            const url = assertWithinPodScope(container, entry.url, { allowRoot: false });
            if (!urls.has(url) && urls.size >= cap) {
              notice.capped = true;
              notice.skipped++;
              return [...urls];
            }
            urls.add(url);
          } catch {
            notice.skipped++;
          }
        }
        cursor = page.next ?? undefined;
        if (cursor && (visited.has(cursor.url) || ++pages >= maxPages)) {
          notice.capped = true;
          notice.skipped++;
          break;
        }
        if (cursor) visited.add(cursor.url);
      } catch {
        notice.skipped++;
        notice.capped ||= signal.aborted;
        break;
      }
    } while (cursor);
    return [...urls];
  }
  /**
   * Document versions read while they or their folder were not verified owner-only. Someone
   * else could have written such a version, so it stays untrusted for this store's lifetime even
   * once the folder verifies private again; a new version (a fresh write) is judged afresh.
   */
  const tainted = new Set<string>();
  function trusted(url: string, etag: string | null, verified: boolean) {
    const key = `${etag ?? ""} ${url}`;
    if (!verified) tainted.add(key);
    return verified && !tainted.has(key);
  }
  /** A direct child of `reservations/` (not a deeper or merely prefixed path). */
  const isManualDocument = (url: string) => manualExists && childOf(manual, url);
  /**
   * A document's own trust claim is honoured only when its immediate container is verified
   * owner-only and nobody but the owner can do more than read the document itself (verify-only,
   * never repaired); anyone with Write or Append on either could have planted it otherwise. Each container is verified once per load, and every
   * check is bounded by the load signal. Trip documents' folder never holds trusted bookings.
   */
  function trustCheck(signal: AbortSignal) {
    const containers = new Map<string, Promise<true | { error: unknown }>>();
    const sweep = createOwnerOnlySweep();
    /** Resolves to `true`, or to the verification failure (any failure means "not trusted"). */
    const bounded = (check: Promise<void>) => {
      let onAbort: () => void;
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
      return Promise.race([check.then(() => true as const), aborted])
        .catch((error: unknown) => {
          if (signal.aborted) throw error;
          return { error };
        })
        .finally(() => signal.removeEventListener("abort", onAbort));
    };
    /** Verified once per load; also refreshes `sharedFolders` for `reservations/`. Only a
     * definite sharing finding marks the folder shared: a transport or parsing error while
     * verifying distrusts its bookings but leaves the last verified state as it was. */
    const container = async (url: string) => {
      let ok = containers.get(url);
      if (!ok) {
        ok = bounded(protect(url, true, false, sweep));
        containers.set(url, ok);
      }
      const outcome = await ok;
      if (url === manual) {
        if (outcome === true) unprivate.delete(manual);
        else if (outcome.error instanceof TripsPrivacyError && outcome.error.reason === "shared")
          unprivate.add(manual);
      }
      return outcome === true;
    };
    const document = async (url: string) => {
      const parent = new URL(".", url).href;
      if (parent === base) return false;
      const [folderPrivate, own] = await Promise.all([
        container(parent),
        bounded(look(url, sweep)),
      ]);
      return folderPrivate && own === true;
    };
    /** Who can read a trip, for its owner to be shown. It says nothing about trust. */
    const readers = async (url: string) => void (await bounded(look(url, sweep)));
    return { container, document, readers };
  }
  /**
   * Read every trip and booking. With `last` (what was read before), a record that can't be read
   * now stays as it was in `last`; it goes only when the server says that it is gone.
   */
  async function load(last?: TripSnapshot): Promise<TripSnapshot> {
    const trips: Trip[] = [],
      reservations: Reservation[] = [];
    const notice: ReadNotice = { skipped: 0, capped: false };
    const signal = AbortSignal.timeout(budget.timeoutMs);
    const trust = trustCheck(signal);
    // An empty reservations/ has no document to trigger the check: its sharing state is still
    // refreshed on every load (cached, so a non-empty folder costs no second verification).
    // A timeout here drops nothing; the state stays as last verified.
    const refreshed = manualExists ? trust.container(manual).catch(() => undefined) : undefined;
    const [bookings, itineraries] = await Promise.all([
      manualExists ? documents(manual, notice, signal, Infinity, budget.maxPages) : [],
      documents(base, notice, signal, Infinity, budget.maxPages),
    ]);
    let incomplete = notice.skipped > 0;
    const stale: string[] = [];
    /** What is left of `known` when a read fails: all of it, unless the document is gone. */
    const kept = <T extends { id: string }>(error: unknown, listed: boolean, known: T[]): T[] => {
      const gone = error instanceof StorageError && error.code === "not-found";
      if (signal.aborted || (error instanceof StorageError && !definiteRefusal(error)))
        incomplete = true;
      notice.capped ||= signal.aborted;
      if (gone ? listed : !known.length) notice.skipped++;
      if (gone || !known.length) return [];
      stale.push(...known.map(({ id }) => id));
      return known;
    };
    // The lists may have failed too, so what was known is asked for by its address.
    const tripsBefore = last?.trips ?? [];
    const listedTrips = new Set(itineraries);
    const docs = new Set(bookings);
    const known = (last?.reservations ?? []).filter((item) => owns(item));
    for (const { id } of known) docs.add(documentOf(id));
    const listedDocs = new Set(bookings);
    const tripUrls = new Set([...itineraries, ...tripsBefore.map(({ id }) => documentOf(id))]);
    const found = await mapLimited([...tripUrls], LOAD_CONCURRENCY, async (url) => {
      try {
        const [{ dataset, etag }] = await Promise.all([
          read(url, signal),
          // A timeout says nothing about the trip itself: its readers are then not known.
          trust.readers(url).catch(() => undefined),
        ]);
        const trip = parseTrip(`${url}#it`, dataset);
        if (trip) return { ...trip, etag };
        notice.skipped++;
      } catch (error) {
        return kept(
          error,
          listedTrips.has(url),
          tripsBefore.filter(({ id }) => documentOf(id) === url),
        )[0];
      }
      return undefined;
    });
    const own = new Set(found.flatMap((trip) => (trip ? [documentOf(trip.id)] : [])));
    for (const trip of found) {
      if (!trip) continue;
      trips.push(trip);
      reservations.push(...(trip.inline ?? []));
      for (const id of trip.reservations) {
        // Trips' own documents have been read, with the bookings inside them.
        if (own.has(documentOf(id))) continue;
        docs.add(documentOf(id));
        listedDocs.add(documentOf(id));
      }
    }
    const booked = await mapLimited([...docs], LOAD_CONCURRENCY, async (url) => {
      try {
        const scoped = assertWithinPodScope(storage.root, url);
        const [checked, { dataset, etag }] = await Promise.all([
          trust.document(scoped),
          read(scoped, signal),
        ]);
        const verified = trusted(scoped, etag, checked);
        const parsed = parseReservations(dataset, scoped, {
          manual: verified && isManualDocument(scoped),
          untrusted: !verified,
        });
        if (!parsed.length) notice.skipped++;
        if (verified && parsed.length === 1)
          return [(await withTickets(parsed[0] as Reservation, signal)).item];
        return parsed;
      } catch (error) {
        return kept(
          error,
          listedDocs.has(url),
          (last?.reservations ?? []).filter(({ id }) => documentOf(id) === url),
        );
      }
    });
    reservations.push(...booked.flat());
    await refreshed;
    return {
      trips,
      reservations,
      notice,
      ...(incomplete && { incomplete }),
      ...(stale.length && { outdated: true, stale }),
    };
  }
  function tripDocument(id: string) {
    const url = documentOf(id);
    if (!childOf(base, url) || id !== `${url}#it`)
      throw new TypeError("This is not a trip document");
    return url;
  }
  /**
   * Save a trip. One without a version is new; if it has an address in `trips/` it is one that was
   * deleted, and goes back there when nothing else has taken the address. It starts owner-only.
   */
  async function saveTrip(trip: Trip, { exact = false } = {}): Promise<Trip> {
    if (trip.etag === null) throw new Error("A version is required to edit this trip safely");
    const creating = !trip.etag;
    await requirePrivate(base);
    // An existing trip's own access policy may differ from its folder's (shared individually).
    if (!creating) await requireAsSeen(tripDocument(trip.id));
    const created = creating ? await blank(base, documentOf(trip.id), exact) : undefined;
    const url = assertWithinPodScope(base, created?.url ?? documentOf(trip.id), {
      allowRoot: false,
    });
    let cleanupTag = created?.etagSource === "response" ? created.etag : null;
    try {
      let etag: Trip["etag"] = trip.etag;
      if (creating) {
        await protect(url, false, true);
        seen.set(url, NOBODY);
        const original = await storage.read(url);
        if ((await original.bytes()).length) throw new Error("New trip is no longer empty");
        cleanupTag = original.etag;
        etag = original.etag;
      }
      if (!etag) throw new Error("A version is required to save safely");
      // What is inside the document moves with it when it gets another address.
      const inside = (id: string) => (isInline(trip.id, id) ? `${url}#${id.split("#")[1]}` : id);
      const saved = {
        ...trip,
        id: `${url}#it`,
        reservations: trip.reservations.map(inside),
        inline: trip.inline?.map((item) => ({ ...item, id: inside(item.id) })),
        modified: new Date().toISOString(),
        created: trip.created ?? new Date().toISOString(),
      };
      const prepared = prepareTrip(saved);
      const body = checkDocumentSize(await entities.Trip.storeToTurtle(prepared.graph));
      let result: Awaited<ReturnType<StorageClient["write"]>>;
      try {
        result = await storage.write(url, body, { contentType: "text/turtle", ifMatch: etag });
      } catch (error) {
        throw definiteRefusal(error) ? error : new UnconfirmedWriteError(error);
      }
      if (result.etagSource === "response" && strongEtag(result.etag))
        return { ...prepared.trip, etag: result.etag };
      // A later HEAD may see another edit. Only adopt a GET's version if the entire
      // graph matches, including any data that the next replacement PUT would erase.
      try {
        const observed = await read(url, AbortSignal.timeout(budget.timeoutMs), {
          "Cache-Control": "no-cache",
        });
        if (strongEtag(observed.etag) && prepared.graph.equals(observed.dataset))
          return { ...prepared.trip, etag: observed.etag };
      } catch {
        // The PUT succeeded. Failure to recover its version must not trigger cleanup.
      }
      return { ...prepared.trip, etag: null };
    } catch (error) {
      if (creating) await cleanup(url, cleanupTag);
      throw error;
    }
  }
  /**
   * A booking can be shared at any time. Its tickets live in a separate, owner-only document
   * for that version, with the same reservation subject. The booking's conditional PUT publishes
   * that version in one step. A refused or interrupted PUT cannot replace the previous list.
   */
  const lists = () => new URL("ticket-lists/", base).href;
  const listUrl = async (id: string, modified: string) => {
    const bytes = new TextEncoder().encode(JSON.stringify([id, modified]));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return new URL(
      `${Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("")}.ttl`,
      lists(),
    ).href;
  };
  type PrivateList = { url: string; etag: string | null };
  async function withTickets(
    item: Reservation,
    signal: AbortSignal,
  ): Promise<{
    item: Reservation;
    list?: PrivateList;
  }> {
    if (!item.modified || !owns(item) || item.tickets) return { item };
    const url = await listUrl(item.id, item.modified);
    const data = await read(url, signal, { "Cache-Control": "no-cache" }).catch(
      (error: unknown) => {
        if (error instanceof StorageError && error.code === "not-found") return;
        throw error;
      },
    );
    if (!data) return { item };
    await protect(lists(), true, false);
    await protect(url, false, false);
    const booking = documentOf(item.id);
    const tickets = parseReservations(data.dataset, booking)[0]?.tickets;
    const { kind, modified } = item;
    // Only an exact list belonging to this booking version may ever be retired.
    if (
      !tickets ||
      !prepareReservation(booking, { kind, modified, tickets }).graph.equals(data.dataset)
    )
      throw new BookingChangedError();
    return { item: { ...item, tickets }, list: { url, etag: data.etag } };
  }
  async function keepList(item: Reservation, tickets: TicketFile[], modified: string) {
    const { kind, id } = item;
    const prepared = prepareReservation(documentOf(id), { kind, modified, tickets });
    const body = checkDocumentSize(await entities[kind].storeToTurtle(prepared.graph));
    const url = await listUrl(id, modified);
    await requirePrivate(base);
    const parent = lists();
    if (await exists(parent)) await requirePrivate(parent);
    else if ((await folder(base, "ticket-lists", Promise.resolve(false))) !== parent)
      throw new Error("The server chose another place for ticket lists");
    const created = await storage.create(parent, null, {
      ...(storage.protocol === "solid" ? { exactUrl: url } : { name: url.slice(parent.length) }),
      contentType: "text/turtle",
    });
    if (created.url !== url) throw new Error("The server chose another address for this list");
    let cleanupTag = created.etagSource === "response" ? created.etag : null;
    try {
      await protect(url, false, true);
      const fresh = await storage.read(url);
      if (!fresh.etag || (await fresh.bytes()).length) throw new BookingChangedError();
      cleanupTag = fresh.etag;
      const saved = await storage.write(url, body, {
        contentType: "text/turtle",
        ifMatch: fresh.etag,
      });
      return { url, etag: saved.etagSource === "response" ? saved.etag : null };
    } catch (error) {
      await cleanup(url, cleanupTag);
      throw error;
    }
  }
  async function writeBooking(
    url: string,
    etag: string,
    input: ReservationInput,
    previous?: { list: PrivateList | undefined },
  ): Promise<Reservation> {
    const { tickets, ...fields } = input;
    const { graph, reservation } = prepareReservation(url, fields);
    const body = checkDocumentSize(await entities[input.kind].storeToTurtle(graph));
    const list =
      tickets?.length && reservation.modified
        ? await keepList(reservation, tickets, reservation.modified)
        : undefined;
    try {
      const result = await storage.write(url, body, { contentType: "text/turtle", ifMatch: etag });
      if (previous?.list) await cleanup(previous.list.url, previous.list.etag);
      return {
        ...reservation,
        ...(list && { tickets }),
        etag: result.etagSource === "response" ? result.etag : null,
      };
    } catch (error) {
      if (!definiteRefusal(error)) throw previous ? new UnconfirmedWriteError(error) : error;
      if (list) await cleanup(list.url, list.etag);
      throw error;
    }
  }
  /** Save a new booking, owner-only. `id` is where one that was deleted had been. */
  async function addReservation(
    input: ReservationInput,
    id?: string,
    { exact = false } = {},
  ): Promise<Reservation> {
    await requirePrivate(manual);
    const created = await blank(manual, id && documentOf(id), exact);
    const url = assertWithinPodScope(manual, created.url, { allowRoot: false });
    let cleanupTag = created.etagSource === "response" ? created.etag : null;
    try {
      await protect(url, false, true);
      seen.set(url, NOBODY);
      const fresh = await storage.read(url);
      if ((await fresh.bytes()).length) throw new Error("New booking is no longer empty");
      cleanupTag = fresh.etag;
      if (!fresh.etag) throw new Error("A version is required to save safely");
      return await writeBooking(
        url,
        fresh.etag,
        input.tickets?.length ? { ...input, modified: new Date().toISOString() } : input,
      );
    } catch (error) {
      await cleanup(url, cleanupTag);
      throw error;
    }
  }
  /**
   * The booking document as it is now, if it still says what `reservation` says. A manual
   * booking is one document of its own, so its version is read here rather than carried by
   * every loaded booking.
   */
  async function currentBooking(reservation: Reservation) {
    const url = documentOf(reservation.id);
    if (!owns(reservation))
      throw new TypeError("Only a booking added in Trips can be changed; its source is elsewhere");
    await requirePrivate(manual);
    await requireAsSeen(url);
    const { dataset, etag } = await read(url, AbortSignal.timeout(budget.timeoutMs), {
      "Cache-Control": "no-cache",
    });
    if (!etag || !strongEtag(etag)) throw new Error("A version is required to change safely");
    const found = parseReservations(dataset, url, { manual: true });
    if (found.length !== 1) throw new BookingChangedError();
    const { item, list } = await withTickets(
      found[0] as Reservation,
      AbortSignal.timeout(budget.timeoutMs),
    );
    if (!sameBooking(item, reservation)) throw new BookingChangedError();
    return { url, etag, list };
  }
  /** Whether a booking is a document of its own in `trips/reservations/`, so Trips may edit it. */
  function owns(reservation: Pick<Reservation, "id">) {
    const url = documentOf(reservation.id);
    return reservation.id === `${url}#it` && isManualDocument(url);
  }
  async function updateReservation(
    reservation: Reservation,
    input: ReservationInput,
  ): Promise<Reservation> {
    const { url, etag, list } = await currentBooking(reservation);
    const at = Date.now();
    const modified = new Date(
      reservation.modified === new Date(at).toISOString() ? at + 1 : at,
    ).toISOString();
    return writeBooking(url, etag, { ...input, modified }, { list });
  }
  /**
   * Before granting access, check the whole document, including data the form doesn't show.
   * A previous version of Trips kept the ticket list inside the booking. Move only an exact
   * match, using the version we just read. Extra or unrecognised content blocks sharing.
   */
  async function prepareBookingShare(reservation: Reservation) {
    if (!owns(reservation)) throw new BookingChangedError();
    const url = documentOf(reservation.id);
    await requirePrivate(manual);
    // The dialog can have just granted a reader. Verify that the booking still has no writers.
    await readersOf(url);
    const signal = AbortSignal.timeout(budget.timeoutMs);
    const { dataset, etag } = await read(url, signal, { "Cache-Control": "no-cache" });
    const raw = parseReservations(dataset, url, { manual: true })[0];
    if (!raw || raw.id !== reservation.id || !prepareReservation(url, raw).graph.equals(dataset))
      throw new BookingChangedError();
    const { item } = await withTickets(raw, signal);
    if (!sameDetails(item, reservation)) throw new BookingChangedError();
    if (!raw.tickets) return;
    await requireAsSeen(url);
    if (!etag || !strongEtag(etag)) throw new BookingChangedError();
    await writeBooking(
      url,
      etag,
      { ...raw, modified: raw.modified ?? new Date().toISOString() },
      { list: undefined },
    );
  }
  /** Deletes `url` at `etag`. One that is already gone counts as deleted. */
  async function remove(url: string, etag: string) {
    try {
      await storage.delete(url, { ifMatch: etag });
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return;
      throw definiteRefusal(error) ? error : new UnconfirmedWriteError(error);
    }
  }
  /** Delete a booking the person added, unless it has changed since they saw it. */
  async function removeReservation(reservation: Reservation) {
    let current: Awaited<ReturnType<typeof currentBooking>>;
    try {
      current = await currentBooking(reservation);
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return;
      throw error;
    }
    await remove(current.url, current.etag);
    if (current.list) await cleanup(current.list.url, current.list.etag);
  }
  /** Delete a trip's own document. Its bookings are documents of their own and stay. */
  async function deleteTrip(trip: Trip) {
    if (!trip.etag) throw new Error("A version is required to delete this trip safely");
    const url = tripDocument(trip.id);
    await requirePrivate(base);
    await requireAsSeen(url);
    await remove(url, trip.etag);
  }
  /** Which trips point at each booking now, read afresh. */
  async function links() {
    const trips = new Map<string, string[]>();
    const notice: ReadNotice = { skipped: 0, capped: false };
    const signal = AbortSignal.timeout(budget.timeoutMs);
    const urls = await documents(base, notice, signal, Infinity, budget.maxPages);
    let complete = !notice.skipped;
    await mapLimited(urls, LOAD_CONCURRENCY, async (url) => {
      try {
        const { dataset } = await read(url, signal, { "Cache-Control": "no-cache" });
        for (const id of parseTrip(`${url}#it`, dataset)?.reservations ?? [])
          trips.set(id, [...(trips.get(id) ?? []), url]);
      } catch (error) {
        // One deleted since it was listed uses nothing.
        if (!(error instanceof StorageError && error.code === "not-found")) complete = false;
      }
    });
    return { trips, complete };
  }
  /**
   * The bookings that trips point at now, read afresh: ask before deleting a booking's document,
   * because another tab or device may have put it on a trip since. `complete` is false when a trip
   * could not be read, so a booking missing from `ids` may still be in use.
   */
  async function bookingsInUse(): Promise<{ ids: ReadonlySet<string>; complete: boolean }> {
    const { trips, complete } = await links();
    return { ids: new Set(trips.keys()), complete };
  }
  /**
   * The documents of the person's own bookings that this trip does not point at and that someone
   * else can open, or may be able to, each with the documents of the trips that do point at it.
   * Read afresh: closing a trip to someone must also close what has since left it.
   */
  async function sharedElsewhere(trip: Pick<Trip, "id">) {
    const { trips } = await links();
    const notice: ReadNotice = { skipped: 0, capped: false };
    const signal = AbortSignal.timeout(budget.timeoutMs);
    const urls = await documents(manual, notice, signal, Infinity, budget.maxPages);
    if (notice.skipped) throw new Error("Some bookings couldn't be listed");
    const sweep = createOwnerOnlySweep();
    const found = await mapLimited(urls, LOAD_CONCURRENCY, async (url) => {
      const on = trips.get(`${url}#it`) ?? [];
      if (on.includes(documentOf(trip.id))) return [];
      // Whoever it is that can't be ruled out has to be looked for.
      const open = await readersOf(url, sweep).then(
        (now) => !includes(NOBODY, now),
        () => true,
      );
      return open ? [{ url, trips: on }] : [];
    });
    return found.flat();
  }
  /** Compensation for a booking this store has just added; people use `removeReservation`. */
  async function deleteReservation(reservation: Reservation) {
    const url = assertWithinPodScope(manual, documentOf(reservation.id), { allowRoot: false });
    if (!reservation.etag) throw new Error("A version is required to remove a booking safely");
    if (!owns(reservation)) throw new BookingChangedError();
    const { list } = await withTickets(
      { ...reservation, tickets: undefined },
      AbortSignal.timeout(budget.timeoutMs),
    );
    await storage.delete(url, { ifMatch: reservation.etag });
    if (list) await cleanup(list.url, list.etag);
  }
  const tickets = () => new URL("tickets/", base).href;
  /** Whether an address is a ticket's file in `trips/tickets/`. No other is ever asked for. */
  const ownsTicket = (url: string) => childOf(tickets(), url);
  /** Keep the file of a ticket, owner-only. Nothing names it until a booking with it is saved. */
  async function addTicket(file: Blob & { readonly name?: string }): Promise<TicketFile> {
    const ticket = await ticketBlob(file);
    await requirePrivate(base);
    const container = tickets();
    if (await exists(container)) await requirePrivate(container);
    else if ((await folder(base, "tickets", Promise.resolve(false))) !== container)
      throw new Error("The server chose another place for tickets");
    const created = await storage.create(container, null, {
      name: `${crypto.randomUUID()}.${ticketTypes[ticket.type]}`,
      contentType: ticket.type,
    });
    const url = assertWithinPodScope(container, created.url, { allowRoot: false });
    let cleanupTag = created.etagSource === "response" ? created.etag : null;
    try {
      if (!ownsTicket(url)) throw new Error("The server chose another place for this ticket");
      await protect(url, false, true);
      const fresh = await storage.read(url);
      if ((await fresh.bytes()).length) throw new Error("New ticket is no longer empty");
      cleanupTag = fresh.etag;
      if (!fresh.etag) throw new Error("A version is required to save safely");
      await storage.write(url, ticket, { contentType: ticket.type, ifMatch: fresh.etag });
    } catch (error) {
      await cleanup(url, cleanupTag);
      throw error;
    }
    return { name: ticketName(file.name ?? ""), url };
  }
  /** The file of a ticket, under the type its first bytes say it is. */
  async function readTicket(url: string, signal?: AbortSignal): Promise<Blob> {
    if (!ownsTicket(url)) throw new TypeError("This ticket is kept somewhere else");
    const response = await storage.read(url, { signal, maxBytes: MAX_TICKET_BYTES });
    return ticketBlob(new Blob([new Uint8Array(await response.bytes())]));
  }
  /**
   * Delete those of these files that no booking names now, read afresh. Returns the ones that are
   * settled: deleted, or named by a booking. When a booking can't be read, none is deleted.
   */
  async function removeUnusedTickets(urls: readonly string[]): Promise<string[]> {
    const own = [...new Set(urls)].filter(ownsTicket);
    if (!own.length) return [...urls];
    await requirePrivate(tickets());
    const notice: ReadNotice = { skipped: 0, capped: false };
    const signal = AbortSignal.timeout(budget.timeoutMs);
    const bookings = await documents(manual, notice, signal, Infinity, budget.maxPages);
    const used = new Set<string>();
    await mapLimited(bookings, LOAD_CONCURRENCY, async (url) => {
      try {
        const { dataset } = await read(url, signal, { "Cache-Control": "no-cache" });
        for (const booking of parseReservations(dataset, url)) {
          const { item } = await withTickets(booking, signal);
          for (const ticket of item.tickets ?? []) used.add(ticket.url);
        }
        // In whatever way it is named: not every booking is one that Trips can show.
        for (const { object } of dataset) used.add(object.value);
      } catch (error) {
        if (!(error instanceof StorageError && error.code === "not-found")) notice.skipped++;
      }
    });
    if (notice.skipped) return [];
    const settled = await mapLimited([...new Set(urls)], LOAD_CONCURRENCY, async (url) => {
      if (used.has(url) || !ownsTicket(url)) return [url];
      try {
        const { etag } = await storage.head(url, { signal });
        if (!etag) return [];
        await remove(url, etag);
        return [url];
      } catch (error) {
        return error instanceof StorageError && error.code === "not-found" ? [url] : [];
      }
    });
    return settled.flat();
  }
  async function scan(existing: Trip[], known: Reservation[] = []) {
    const signal = AbortSignal.timeout(30000);
    let found: Map<string, string[]>;
    try {
      found = await index.findAll(
        reservationKinds.map((kind) => SCHEMA + kind),
        { signal },
      );
      signal.throwIfAborted();
    } catch (error) {
      if (!signal.aborted) throw error;
      return {
        reservations: [...known],
        suggestions: groupIntoTrips(known, existing),
        sources: 0,
        notice: { skipped: 1, capped: true },
      };
    }
    const sources = new Set(reservationKinds.flatMap((kind) => found.get(SCHEMA + kind) ?? []));
    const notice: ReadNotice = {
      skipped: Math.max(0, sources.size - 16),
      capped: sources.size > 16,
    };
    const results: Reservation[] = [],
      docs = new Set<string>();
    for (const source of [...sources].slice(0, 16)) {
      try {
        signal.throwIfAborted();
        const scoped = assertWithinPodScope(storage.root, source);
        const urls = scoped.endsWith("/")
          ? await documents(scoped, notice, signal, 200)
          : [documentOf(scoped)];
        for (const url of urls) {
          if (!docs.has(url) && docs.size >= 200) {
            notice.capped = true;
            notice.skipped++;
            continue;
          }
          docs.add(url);
        }
      } catch {
        notice.skipped++;
        notice.capped ||= signal.aborted;
      }
    }
    const trust = trustCheck(signal);
    // A few documents at a time: the same reads and checks as a serial pass (each container is
    // still verified once), so more of a large source fits in the time budget.
    const urls = [...docs];
    const parsed: (Reservation[] | undefined)[] = urls.map(() => undefined);
    let next = 0;
    const worker = async () => {
      while (next < urls.length) {
        const at = next++;
        const url = urls[at] as string;
        try {
          signal.throwIfAborted();
          const { dataset, etag } = await read(url, signal);
          // Read in time but not verified in time: shown, unverified, never dropped or trusted.
          const checked = await trust.document(url).catch(() => {
            notice.capped = true;
            return false;
          });
          parsed[at] = parseReservations(dataset, url, {
            untrusted: !trusted(url, etag, checked),
          });
        } catch {
          notice.skipped++;
          notice.capped ||= signal.aborted;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, urls.length) }, worker));
    for (const items of parsed) {
      if (!items) continue;
      const remaining = 200 - results.length;
      results.push(...items.slice(0, remaining));
      if (items.length > remaining) {
        notice.capped = true;
        notice.skipped++;
      }
    }
    // A scanned document cannot replace a manual record with the same claimed subject.
    const reservations = [
      ...new Map([...results, ...known].map((item) => [item.id, item])).values(),
    ];
    return {
      reservations,
      suggestions: groupIntoTrips(reservations, existing),
      sources: sources.size,
      notice,
    };
  }
  return {
    initialise,
    load,
    saveTrip,
    addReservation,
    updateReservation,
    removeReservation,
    deleteReservation,
    deleteTrip,
    bookingsInUse,
    bookingLinks: links,
    sharedElsewhere,
    prepareBookingShare,
    owns,
    ownsTicket,
    addTicket,
    readTicket,
    removeUnusedTickets,
    /**
     * Who else could open a trip or booking when it was last looked at. Undefined when that isn't
     * known, or when someone may do more than read it.
     */
    readers: (id: string): Readers | undefined => seen.get(documentOf(id)),
    /** Look again at who can open these, afresh. Those that can't be told are then not known. */
    async look(ids: readonly string[]) {
      const sweep = createOwnerOnlySweep();
      await mapLimited([...new Set(ids.map(documentOf))], LOAD_CONCURRENCY, async (url) => {
        try {
          await look(assertWithinPodScope(base, url, { allowRoot: false }), sweep);
        } catch {
          // Not known, then.
        }
      });
    },
    scan,
    /** Type Index registration outcome; a failure is recoverable with {@link retryRegistration}. */
    get registration(): TripsRegistration {
      return registration;
    },
    /** Settles with the outcome of the registration `initialise` started; never rejects. */
    get registered(): Promise<TripsRegistration> {
      return registered ?? Promise.resolve(registration);
    },
    /** Folders that already existed, were left untouched and are not verified owner-only. */
    get sharedFolders(): string[] {
      return [...unprivate];
    },
    /** Retry registration, first re-verifying (never repairing) a folder that was shared. */
    async retryRegistration() {
      if (unprivate.has(base)) {
        try {
          await protect(base, true, false);
          unprivate.delete(base);
        } catch (error) {
          if (!(error instanceof TripsPrivacyError)) throw error;
        }
      }
      return register();
    },
    get base() {
      return base;
    },
  };
}
export type TripsStore = ReturnType<typeof createTripsStore>;
/**
 * A trusted ACP dialect assertion, as for `checkOwnerOnly`. Supply it only from deployment
 * configuration, never from the pod itself; without it an ACP pod fails closed.
 */
export type TripsAcpDialect = "css" | "ess";
export async function openTripsStore(
  fetch: typeof globalThis.fetch,
  root: string,
  owner: string,
  demo = false,
  options: { acpDialect?: TripsAcpDialect } = {},
): Promise<TripsStore> {
  const { acpDialect } = options;
  const storage = demo
    ? createSolidBackend({ fetch, root })
    : (await createPodClient({ fetch, storage: root })).storage;
  const { index, verifyPrivateIndex } = tripsTypeIndex(storage, fetch, owner, demo, acpDialect);
  const verified = verifiedOwnerOnly(
    storage,
    owner,
    async (url, folder) => {
      const result = await setGrants(
        [url],
        [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
        {
          fetch,
          webId: owner,
          root,
          kind: folder ? "folder" : "resource",
          ownOnly: true,
          ...(acpDialect && { implementation: acpDialect }),
        },
      );
      return !result.failed.length;
    },
    acpDialect,
  );
  const readers = verifiedReaders(storage, owner, fetch, {
    ...(acpDialect && { acpDialect }),
    ...(demo && { accessModel: "wac" }),
    editable: (url) => childOf(new URL("trips/", root).href, url),
  });
  return createTripsStore({
    storage,
    index,
    verifyPrivateIndex,
    readers: demo
      ? // The demo's pod is the visitor's own and needs no proof of privacy. Rules of a document's
        // own are there only once it has been shared.
        async (url, sweep) =>
          (await fetch(`${url}.acl`, { method: "HEAD" })).ok
            ? readers(url, sweep).catch(() => NOBODY)
            : NOBODY
      : readers,
    protect: async (url, folder, created, sweep) => {
      if (demo) return; // Explicit session fixture, never inferred from RDF.
      await verified(url, folder, created, sweep);
    },
  });
}
/**
 * Establish owner-only access for a resource Trips just created, then verify the raw
 * effective access independently with checkOwnerOnly; a successful role write is never
 * treated as proof of privacy. A resource that already existed is only verified: its access
 * is never written, so sharing the user set up is never narrowed (and never widened).
 */
export function verifiedOwnerOnly(
  storage: StorageClient,
  owner: string,
  establish: (url: string, folder: boolean) => Promise<boolean>,
  acpDialect?: TripsAcpDialect,
): StorePorts["protect"] {
  return async (url, folder, created, sweep) => {
    if (created && !(await establish(url, folder)))
      throw new TripsPrivacyError("Could not establish owner-only Trips storage", "unestablished");
    if (
      !(
        await checkOwnerOnly({
          storage,
          url,
          ownerWebId: owner,
          sweep,
          ...(acpDialect && { acpDialect }),
        })
      ).private
    )
      throw created
        ? new TripsPrivacyError("Could not verify owner-only Trips storage", "unverified")
        : new TripsPrivacyError(
            "Could not verify owner-only Trips storage. This folder is shared or its access could not be read, so Trips will not save private data in it. Trips has not changed its sharing.",
            "shared",
          );
  };
}
/**
 * Who besides the owner can read a document, from its raw access rules. It rejects when anyone
 * else may write to it, unless it is one that `editable` names and they are named people, and for every rule that isn't a plain grant to one person or to everyone:
 * a group, an app, or any signed-in person. Two reads have to agree: `checkOwnerOnly`, which
 * refuses whatever it can't represent, and the list of people, which it doesn't give.
 */
export function verifiedReaders(
  storage: StorageClient,
  owner: string,
  fetch: typeof globalThis.fetch,
  options: {
    acpDialect?: TripsAcpDialect;
    accessModel?: "wac";
    /** Which documents named people may have write access to. None, unless this says so. */
    editable?: (url: string) => boolean;
  } = {},
): NonNullable<StorePorts["readers"]> {
  const { editable, ...checks } = options;
  return async (url, sweep) => {
    const checked = await checkOwnerOnly({
      storage,
      url,
      ownerWebId: owner,
      sweep,
      ...checks,
    });
    if (checked.private) return NOBODY;
    const readOnly = (modes: readonly string[]) => modes.every((mode) => mode === "read");
    /** An editor's access: reading and writing, and never deciding who has access. */
    const edits = (modes: readonly string[]) =>
      editable?.(url) === true &&
      modes.includes("read") &&
      modes.includes("write") &&
      modes.every((mode) => mode === "read" || mode === "write" || mode === "append");
    const refuse = (): never => {
      throw sharedDocument();
    };
    if (
      !checked.reasons.length ||
      !checked.reasons.every(
        ({ reason, subject, modes }) =>
          reason === "non-owner" &&
          ((subject === "agent" && (readOnly(modes) || edits(modes))) ||
            (subject === "public" && readOnly(modes))),
      )
    )
      return refuse();
    const { resource } = await readAccessModes(url, {
      fetch,
      root: storage.root,
      ...(options.acpDialect && { implementation: options.acpDialect }),
    });
    const people: string[] = [];
    const editors: string[] = [];
    let link = false;
    for (const { agent, modes } of resource) {
      if (agent.type === "webid" && agent.id === owner) continue;
      if (agent.type === "webid" && edits(modes)) editors.push(agent.id);
      else if (!readOnly(modes)) return refuse();
      if (agent.type === "webid") people.push(agent.id);
      else if (agent.type === "public") link = true;
      else return refuse();
    }
    const found = (subject: string) => checked.reasons.some((entry) => entry.subject === subject);
    if (found("agent") !== people.length > 0 || found("public") !== link) return refuse();
    // Both reads have to agree on whether anyone may write.
    if (checked.reasons.some(({ modes }) => !readOnly(modes)) !== editors.length > 0)
      return refuse();
    return { people: people.sort(), editors: editors.sort(), link };
  };
}
/** Bookings from one email. Whoever sent it, an import is never trusted: it starts unverified. */
export async function importEmail(
  html: string,
  extract: ExtractMarkup,
): Promise<ReservationInput[]> {
  if (new TextEncoder().encode(html).length > 1024 * 1024)
    throw new Error("Email is larger than 1 MiB");
  const items = await extract(html);
  if (items.length > 100) throw new Error("More than 100 bookings in one email");
  return items.map((item) => ({ ...item, trust: "unverified" }));
}
