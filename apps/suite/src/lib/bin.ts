// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * "Recently deleted" for an app that keeps one RDF document per item in one private folder.
 * A deleted item is copied, unchanged and still about its original address, to
 * `<folder>/.trash/` with a PROV record of when it was deleted, and only then deleted.
 */
import { serialize } from "@jeswr/rdf-serialize";
import {
  type Entry,
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphicGraph, relocate } from "@/apps/drive/lib/client/rdf";
import { lastAccessChange, OWNER_ONLY_TRUST_MS } from "./access-changes";
import { TRASH_ENTITY, TrashRecord, withoutTrashRecord } from "./trash-record";

export const BIN_DAYS = 30;
export const NO_ACCESS = "You don't have access.";

const DAY = 24 * 60 * 60 * 1000;
const TURTLE = "text/turtle";
const READ_CONCURRENCY = 6;
const LISTING_MAX_BYTES = 4_000_000;
// The journal accepts entries up to 16 MiB. Allow for the PROV record and serialisation.
const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;

export interface DeletionTime {
  deletedAt: Date;
  /** Exact age on the pod. null means we can't show a countdown. */
  ageMs?: number | null;
  /** A server timestamp can prove expiry without telling us the age today. */
  minimumAgeMs?: number;
}

export interface BinItem<T> extends DeletionTime {
  /** The document in the bin. */
  url: string;
  etag: string;
  /** Where the item lived, and is restored to. */
  original: string;
  data: T;
}
export interface BinOptions<T> {
  storage: StorageClient;
  /** The app's own folder, such as `https://pod.example/journal/`. */
  folder: string;
  /** Proves a folder is its owner's alone. Throws otherwise. */
  secure: (folder: string, created: boolean) => Promise<void>;
  /** Reads the item at its original address from the document. */
  parse: (original: string, dataset: DatasetCore) => T | undefined;
  /** Server time, when available. Neither device's clock can trigger a delete. */
  now?: () => Promise<PodTime | undefined>;
  /** The item is restored, but the pod refused to let this person remove the bin copy. */
  onCleanupDenied?: () => void;
}
export interface Bin<T> {
  readonly folder: string;
  readonly available: boolean;
  /** Moves a document here. `etag` is the version the person deleted. */
  put(item: { url: string; etag: string }): Promise<void>;
  /** The newest deletion first. A missing bin is an empty one. */
  list(): Promise<{ items: BinItem<T>[]; unreadable: number; incomplete?: boolean }>;
  /** Returns the restored address. A retried move cannot safely reuse the original. */
  restore(item: BinItem<T>): Promise<string>;
  /** Only a confirmed delete returns the document. */
  remove(item: BinItem<T>): Promise<BinItem<T> | "gone">;
}

/** This storage chooses its own addresses, so nothing can be put in, or back from, a bin. */
export class BinUnavailableError extends Error {
  constructor() {
    super("This storage can't keep deleted items. Nothing was deleted.");
    this.name = "BinUnavailableError";
  }
}

export class BinMovePendingError extends Error {
  constructor() {
    super("This item is still being moved. Try again in a moment.");
    this.name = "BinMovePendingError";
  }
}

const failedWith = (error: unknown, ...codes: StorageError["code"][]) =>
  error instanceof StorageError && codes.includes(error.code);
const isDamaged = (error: unknown) =>
  failedWith(error, "not-rdf", "payload-too-large", "invalid-response");
const isGone = (error: unknown) => failedWith(error, "not-found");
const uncertain = (error: unknown) => failedWith(error, "network", "server");

export function strongVersion(etag: string | null): etag is string {
  return etag !== null && /^"[\x21\x23-\x7E\x80-\xFF]*"$/.test(etag);
}
export function accessDenied(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (("status" in error && error.status === 403) || ("code" in error && error.code === "forbidden"))
  );
}
function changed(url: string): never {
  throw new StorageError("precondition-failed", {
    status: 412,
    url,
    method: "DELETE",
    message: "This item changed elsewhere",
  });
}

/** A document directly in the folder. Reject hidden files, aliases and access documents. */
export function isDirectChild(folder: string, url: string): boolean {
  if (!URL.canParse(url) || new URL(url).href !== url || !url.startsWith(folder)) return false;
  const name = url.slice(folder.length);
  return (
    /^[^./?#][^/?#]*$/.test(name) && !/%(?:25|2e|2f|5c)/i.test(name) && !isAuxiliaryResource(url)
  );
}

/** A listing can be read in another window while a move is between copy and delete. */
function serial<T>(original: string, work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(`suite-bin:${original}`, work) : work();
}

/** One opaque name per source version, shared by independent devices. The UUIDv8
 * also identifies a copy whose original DELETE may still be in flight. */
async function copyName(url: string, etag: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([url, etag]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}.ttl`;
}

/** The file name coordinates devices moving one source version. The PROV entity
 * identifies one attempt, even when the clock and the bytes of the source repeat.
 * Older copies describe the file itself and don't tell us if a DELETE was retried. */
class BinDocument extends DatasetWrapper {
  record(url: string) {
    const [record, extra] = [...this.instancesOf(TRASH_ENTITY, TrashRecord)].filter(
      ({ termType, value }) =>
        termType === "NamedNode" && (value === url || value.startsWith(`${url}#`)),
    );
    if (!record || extra) return;
    if (record.value === url) return { record, retry: true };
    const id = record.value.slice(url.length);
    if (
      !/^#(move|retry)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        id,
      ) ||
      this.match(this.factory.namedNode(url)).size !== 0
    )
      return;
    return { record, retry: id.startsWith("#retry-") };
  }
}

type PodTime = number | { lowerBound: number };
/** The pod's clock. Last-Modified is a lower bound when CORS hides Date. */
export async function podTime(
  fetch: typeof globalThis.fetch,
  folder: string,
): Promise<PodTime | undefined> {
  try {
    const response = await fetch(folder, {
      method: "HEAD",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return;
    const time = Date.parse(response.headers.get("date") ?? "");
    if (Number.isFinite(time)) return time;
    const lowerBound = Date.parse(response.headers.get("last-modified") ?? "");
    if (Number.isFinite(lowerBound)) return { lowerBound };
  } catch {
    // Without a date, leave the items available for restore.
  }
  return undefined;
}

export function createBin<T>({
  storage,
  folder,
  secure,
  parse,
  now,
  onCleanupDenied,
}: BinOptions<T>): Bin<T> {
  const binFolder = new URL(".trash/", folder).href;
  const available = storage.protocol !== "lws";
  const read = (url: string) =>
    storage.readRdf(url, { revalidate: true, maxBytes: DOCUMENT_MAX_BYTES });
  const create = async (parent: string, url: string, dataset: DatasetCore) =>
    storage.create(parent, await serialize([...dataset], { format: TURTLE }), {
      exactUrl: url,
      contentType: TURTLE,
    });

  let created = false;
  let ready: Promise<void> | undefined;
  let checkedAt = 0;
  let access = 0;
  const open = (make: boolean) => {
    if (!available) throw new BinUnavailableError();
    const age = Date.now() - checkedAt;
    if (ready && age >= 0 && age < OWNER_ONLY_TRUST_MS && access === lastAccessChange(binFolder))
      return ready;
    checkedAt = Date.now();
    access = lastAccessChange(binFolder);
    ready = (async () => {
      if (make) {
        try {
          await storage.head(binFolder, { revalidate: true });
        } catch (error) {
          if (!isGone(error)) throw error;
          try {
            await storage.create(folder, null, { exactUrl: binFolder, kind: "container" });
            created = true;
          } catch (failure) {
            if (!failedWith(failure, "conflict")) throw failure;
          }
        }
      }
      await secure(binFolder, created);
      created = false;
    })().catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  };

  const decode = (url: string, dataset: DatasetCore) => {
    try {
      const move = new BinDocument(dataset, DataFactory).record(url);
      if (!move) return;
      const { record, retry } = move;
      const { originalDocument: original, deletedAt } = record;
      if (
        !record.unambiguous ||
        !original ||
        !deletedAt ||
        Number.isNaN(deletedAt.getTime()) ||
        !isDirectChild(folder, original)
      )
        return;
      const content = withoutTrashRecord(record.value, dataset);
      // Never strip someone else's extra statements about the document on restore.
      if (content.size + 3 !== dataset.size) return;
      const data = parse(original, content);
      if (data !== undefined) return { original, deletedAt, content, data, retry };
    } catch {
      // A malformed value is a damaged document, not a failure to read the whole folder.
    }
  };

  const current = async (item: BinItem<T>, action: "restore" | "remove") => {
    if (!isDirectChild(binFolder, item.url) || !isDirectChild(folder, item.original))
      throw new TypeError("This item isn't in Recently deleted.");
    await open(false);
    if (action === "restore") {
      await secure(folder, false);
      // Check the copy *after* observing the source. A second device may have
      // claimed the copy for a retry just before the source disappeared.
      await requireMoved(item.original, item.url, action);
    }
    const { dataset, etag } = await read(item.url);
    const record = decode(item.url, dataset);
    if (!record) throw new TypeError("This deleted item can't be read.");
    if (
      record.original !== item.original ||
      !strongVersion(item.etag) ||
      (etag !== null && item.etag !== etag)
    )
      changed(item.url);
    if (etag === null) {
      // We can restore from an identical graph re-read at the listed version, but
      // never authorise a delete on the strength of the unversioned response.
      const checked = await read(item.url);
      if (checked.etag !== item.etag || !isomorphicGraph(dataset, checked.dataset))
        changed(item.url);
    }
    return { ...record, etag };
  };

  const version = async (url: string) => {
    try {
      return (await storage.head(url, { revalidate: true })).etag;
    } catch (error) {
      return isGone(error) ? "gone" : null;
    }
  };
  const rejectPending = async (original: string, copy: string, etag: string | null) => {
    if (!strongVersion(etag) || binFolder + (await copyName(original, etag)) === copy)
      throw new BinMovePendingError();
  };
  const requireMoved = async (original: string, copy: string, action: "restore" | "remove") => {
    try {
      const { etag } = await storage.head(original, { revalidate: true });
      await rejectPending(original, copy, etag);
      // Restore also checks the actual words on a clash. A purge has no such
      // second check, so request the same representation used to make the copy.
      if (action === "remove") await rejectPending(original, copy, (await read(original)).etag);
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  };
  /** Roll back only our exact copy, and only while the original version is still there. */
  const discard = async (url: string, expected: DatasetCore, written?: string | null) => {
    try {
      const { etag, dataset } = await read(url);
      if (
        strongVersion(etag) &&
        (written === undefined || etag === written) &&
        isomorphicGraph(expected, dataset)
      )
        await storage.delete(url, { ifMatch: etag });
    } catch {
      // Keep both if uncertain. The original failure is reported to the user.
    }
  };

  const put = async ({ url, etag }: { url: string; etag: string }) => {
    if (!available) throw new BinUnavailableError();
    if (!isDirectChild(folder, url))
      throw new TypeError("Only a document directly in the app's folder can be put in the bin.");
    let original: Awaited<ReturnType<typeof read>>;
    try {
      original = await read(url);
    } catch (error) {
      if (isGone(error)) return;
      throw error;
    }
    if (!strongVersion(etag) || original.etag !== etag) changed(url);
    if (parse(url, original.dataset) === undefined) throw new TypeError("This item can't be read.");
    await open(true);
    const copy = binFolder + (await copyName(url, etag));
    // Reserve the name with just the link to the source. A lost CREATE reply can
    // only roll back this reservation, never a verified backup made by another
    // device at the same instant. The words are written once, with If-Match.
    const describe = (subject: string, graph: Store) => {
      const record = new TrashRecord(subject, graph, DataFactory);
      record.types.add(TRASH_ENTITY);
      record.originalDocument = url;
      return record;
    };
    const reservation = new Store();
    describe(copy, reservation);
    let reserved: Awaited<ReturnType<typeof create>> | undefined;
    try {
      reserved = await create(binFolder, copy, reservation);
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict" && error.status === 412)) {
        if (uncertain(error) && (await version(url)) === etag) await discard(copy, reservation);
        throw error;
      }
    }
    const matchingBackup = (graph: DatasetCore) => {
      const previous = decode(copy, graph);
      if (previous?.original !== url || !isomorphicGraph(previous.content, original.dataset))
        changed(copy);
    };
    let claim = reserved?.etagSource === "response" ? reserved.etag : null;
    let reused = false;
    if (!strongVersion(claim)) {
      const existing = await read(copy);
      if (!strongVersion(existing.etag)) changed(copy);
      claim = existing.etag;
      if (!isomorphicGraph(reservation, existing.dataset)) {
        // The previous writer may already have sent a DELETE. Record that
        // possibility on the pod before issuing another matching request.
        matchingBackup(existing.dataset);
        reused = true;
      }
    }
    const dataset = new Store([...original.dataset]);
    const subject = `${copy}#${reused ? "retry" : "move"}-${crypto.randomUUID()}`;
    describe(subject, dataset).deletedAt = new Date();
    let stored: Awaited<ReturnType<typeof read>>;
    try {
      const made = await storage.writeRdf(copy, dataset, { ifMatch: claim });
      stored = await read(copy);
      if (
        !isomorphicGraph(dataset, stored.dataset) ||
        // The source may itself describe this address. Verify the result can be restored.
        !decode(copy, stored.dataset) ||
        !strongVersion(stored.etag) ||
        (made.etagSource === "response" && stored.etag !== made.etag)
      )
        changed(copy);
    } catch (error) {
      // Another device may have finished this move while we held the reservation.
      if (!failedWith(error, "precondition-failed") || (await version(url)) !== "gone") throw error;
      const completed = await read(copy);
      if (!strongVersion(completed.etag)) changed(copy);
      matchingBackup(completed.dataset);
      return;
    }
    try {
      await storage.delete(url, { ifMatch: etag });
    } catch (error) {
      const still = await version(url);
      if (still === "gone" && !accessDenied(error)) return;
      // A timeout can precede a successful DELETE. Even a visible original
      // cannot authorise rollback unless this attempt was definitively refused.
      if (!reused && still === etag && accessDenied(error))
        await discard(copy, dataset, stored.etag);
      throw error;
    }
  };

  /** Compare an existing restore or a lost reply, without overwriting a newer occupant. */
  const restoreTo = async (url: string, content: DatasetCore, sourceCopy?: string) => {
    try {
      await create(folder, url, content);
    } catch (error) {
      const taken = failedWith(error, "conflict");
      if (!taken && !uncertain(error)) throw error;
      try {
        const existing = await read(url);
        if (isomorphicGraph(content, existing.dataset)) {
          // HEAD and an RDF GET may describe different representations.
          if (sourceCopy) await rejectPending(url, sourceCopy, existing.etag);
          return true;
        }
      } catch (failure) {
        if (!isGone(failure) && !isDamaged(failure) && !failedWith(failure, "forbidden"))
          throw failure;
      }
      if (!taken) throw error;
      return false;
    }
    if (!isomorphicGraph(content, (await read(url)).dataset)) changed(url);
    return true;
  };

  return {
    folder: binFolder,
    available,
    put: (item) => serial(item.url, () => put(item)),
    async list() {
      const entries: Entry[] = [];
      let incomplete = false;
      let unreadable = 0;
      const seen = new Set<string>();
      try {
        for await (const entry of storage.listAll(binFolder, {
          revalidate: true,
          maxBytes: LISTING_MAX_BYTES,
        })) {
          if (entry.kind === "container" || seen.has(entry.url)) incomplete = true;
          else if (!isDirectChild(binFolder, entry.url)) unreadable++;
          else entries.push(entry);
          seen.add(entry.url);
        }
      } catch (error) {
        if (!isGone(error) || seen.size) throw error;
        ready = undefined;
        return { items: [], unreadable: 0 };
      }
      const items: BinItem<T>[] = [];
      if (entries.length) await open(false);
      const clock = entries.length ? await now?.() : undefined;
      const time = typeof clock === "number" ? clock : clock?.lowerBound;
      const work = async () => {
        for (let entry = entries.pop(); entry; entry = entries.pop()) {
          const { url, modified } = entry;
          try {
            const { dataset, etag } = await read(url);
            const record = decode(url, dataset);
            if (!record || !strongVersion(etag)) {
              unreadable++;
              continue;
            }
            const { original, deletedAt, data } = record;
            let age = time !== undefined && modified ? time - modified.getTime() : NaN;
            // The listing may describe an older document at the same address. Never expire
            // its replacement on that evidence. Use the later of the two server timestamps.
            if (time !== undefined && age >= BIN_DAYS * DAY) {
              const current = await storage.head(url, { revalidate: true });
              age =
                current.etag === etag && current.lastModified
                  ? Math.min(age, time - current.lastModified.getTime())
                  : NaN;
            }
            const ageMs = Number.isFinite(age) ? Math.max(0, age) : null;
            items.push({
              url,
              etag,
              original,
              deletedAt,
              data,
              ageMs: typeof clock === "number" ? ageMs : null,
              ...(typeof clock === "object" && ageMs !== null && { minimumAgeMs: ageMs }),
            });
          } catch (error) {
            if (isGone(error)) incomplete = true;
            else if (isDamaged(error)) unreadable++;
            else {
              entries.length = 0;
              throw error;
            }
          }
        }
      };
      await Promise.all(Array.from({ length: READ_CONCURRENCY }, work));
      items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
      return { items, unreadable, ...(incomplete && { incomplete }) };
    },
    restore: (item) =>
      serial(item.original, async () => {
        const { original, content, etag, retry } = await current(item, "restore");
        // A late DELETE can still match identical bytes at the original address.
        // Give this attempt its own stable destination across devices and reloads.
        const fallback =
          folder + (retry ? await copyName(item.url, item.etag) : item.url.slice(binFolder.length));
        // An earlier restore may have succeeded at the fallback while its cleanup
        // failed. Check it first, even if the original address has since become free.
        const moved = relocate(content, [[original, fallback]]);
        let restored = fallback;
        let alreadyThere = false;
        try {
          alreadyThere = isomorphicGraph(moved, (await read(fallback)).dataset);
        } catch (error) {
          if (!isGone(error) && !isDamaged(error)) throw error;
        }
        if (!alreadyThere) {
          if (!retry && (await restoreTo(original, content, item.url))) restored = original;
          else if (!(await restoreTo(fallback, moved))) changed(fallback);
        }
        try {
          if (etag) await storage.delete(item.url, { ifMatch: etag });
        } catch (error) {
          // The item is back. Its copy can be deleted later.
          if (accessDenied(error)) onCleanupDenied?.();
        }
        return restored;
      }),
    remove: (item) =>
      serial(item.original, async () => {
        try {
          const { original, deletedAt, etag, data } = await current(item, "remove");
          if (!etag) changed(item.url);
          // Never delete a copy that changed since the document was verified.
          if ((await storage.head(item.url, { revalidate: true })).etag !== etag) changed(item.url);
          await requireMoved(original, item.url, "remove");
          await storage.delete(item.url, { ifMatch: etag });
          return { url: item.url, etag, original, deletedAt, data };
        } catch (error) {
          if (isGone(error) || (uncertain(error) && (await version(item.url)) === "gone"))
            return "gone" as const;
          throw error;
        }
      }),
  };
}

export function isExpired(item: DeletionTime, now = Date.now()): boolean {
  const age =
    item.ageMs === null ? item.minimumAgeMs : (item.ageMs ?? now - item.deletedAt.getTime());
  return age !== undefined && age >= BIN_DAYS * DAY;
}

/** Whole days left, bounded even when the clock shown on this device is wrong. */
export function daysLeft(item: DeletionTime, now = Date.now()): number {
  const age = item.ageMs ?? now - item.deletedAt.getTime();
  return Math.max(0, Math.min(BIN_DAYS, Math.ceil(BIN_DAYS - age / DAY)));
}
