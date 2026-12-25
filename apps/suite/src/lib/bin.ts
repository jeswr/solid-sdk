// AUTHORED-BY Claude Opus 5.6
/**
 * "Recently deleted" for an app that keeps one RDF document per item in one private folder.
 * A deleted item is copied, unchanged and still about its original address, to
 * `<folder>/.trash/` with a PROV record of when it was deleted, and only then deleted.
 */
import { serialize } from "@jeswr/rdf-serialize";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphicGraph } from "@/apps/drive/lib/client/rdf";

export const BIN_DAYS = 30;

const DAY = 24 * 60 * 60 * 1000;
const PROV = "http://www.w3.org/ns/prov#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const TURTLE = "text/turtle";
const READ_CONCURRENCY = 6;
const LISTING_MAX_BYTES = 4_000_000;

export interface BinItem<T> {
  /** The document in the bin. */
  url: string;
  etag: string;
  /** Where the item lived, and is restored to. */
  original: string;
  deletedAt: Date;
  data: T;
}
export interface BinOptions<T> {
  storage: StorageClient;
  /** The app's own folder, such as `https://pod.example/journal/`. */
  folder: string;
  /** Creates the bin folder if needed and proves it is its owner's alone; throws otherwise. */
  secure: (binFolder: string, created: boolean) => Promise<void>;
  /** Reads the item at its original address from the document; undefined if it isn't one. */
  parse: (original: string, dataset: DatasetCore) => T | undefined;
}
export interface Bin<T> {
  readonly folder: string;
  /** Moves a document here: copy first, delete second. `etag` is the version the person deleted.
   * Throws, with the original left in place, when any step before the deletion fails. */
  put(item: { url: string; etag: string }): Promise<void>;
  /** The newest deletion first. A missing bin is an empty one. */
  list(): Promise<{ items: BinItem<T>[]; unreadable: number }>;
  /** Puts the item back and returns its address: the original one when it is free. */
  restore(item: BinItem<T>): Promise<string>;
  /** Deletes for good. One that is already gone counts as deleted. */
  remove(item: BinItem<T>): Promise<void>;
}

/** This storage chooses its own addresses, so nothing can be put in, or back from, a bin. */
export class BinUnavailableError extends Error {
  constructor() {
    super("This storage can't keep deleted items. Nothing was deleted.");
    this.name = "BinUnavailableError";
  }
}

class BinRecord extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get originalDocument(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${PROV}wasDerivedFrom`, NamedNodeAs.string);
  }
  set originalDocument(value: string | undefined) {
    OptionalAs.object(this, `${PROV}wasDerivedFrom`, value, NamedNodeFrom.string);
  }
  get deletedAt(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${PROV}invalidatedAtTime`, LiteralAs.date);
  }
  set deletedAt(value: Date | undefined) {
    OptionalAs.object(this, `${PROV}invalidatedAtTime`, value, LiteralFrom.dateTime);
  }
}

const failedWith = (error: unknown, ...codes: StorageError["code"][]) =>
  error instanceof StorageError && codes.includes(error.code);
/** The document itself is at fault, not the connection or the person's access. */
const isDamaged = (error: unknown) =>
  failedWith(error, "not-rdf", "payload-too-large", "invalid-response");
const isGone = (error: unknown) => failedWith(error, "not-found");

/** A document directly in the folder: not nested, hidden, or an access-control document. */
function isDirectChild(folder: string, url: string): boolean {
  if (!URL.canParse(url) || new URL(url).href !== url || !url.startsWith(folder)) return false;
  const name = url.slice(folder.length);
  return /^[^./?#][^/?#]*$/.test(name) && !/%(?:2f|5c)/i.test(name) && !isAuxiliaryResource(url);
}

/** The record in a bin document; undefined, also for damaged values, if there is none to act on. */
function readRecord(folder: string, url: string, dataset: DatasetCore) {
  try {
    const {
      types,
      originalDocument: original,
      deletedAt,
    } = new BinRecord(url, dataset, DataFactory);
    if (!types.has(`${PROV}Entity`) || !original || !deletedAt) return undefined;
    if (Number.isNaN(deletedAt.getTime()) || !isDirectChild(folder, original)) return undefined;
    return { original, deletedAt };
  } catch {
    return undefined;
  }
}

/** The document as it was deleted: everything but the record. */
const withoutRecord = (url: string, dataset: DatasetCore) =>
  new Store([...dataset].filter(({ subject }) => subject.value !== url));

/** The same statements about a document that now lives at another address. */
function readdress(dataset: DatasetCore, from: string, to: string): Store {
  const move = <T extends Term>(term: T): T =>
    term.termType === "NamedNode" && (term.value === from || term.value.startsWith(`${from}#`))
      ? (DataFactory.namedNode(to + term.value.slice(from.length)) as unknown as T)
      : term;
  return new Store(
    [...dataset].map((quad: Quad) =>
      DataFactory.quad(
        move(quad.subject) as never,
        move(quad.predicate) as never,
        move(quad.object) as never,
        quad.graph as never,
      ),
    ),
  );
}

export function createBin<T>({ storage, folder, secure, parse }: BinOptions<T>): Bin<T> {
  const binFolder = new URL(".trash/", folder).href;
  const read = (url: string) => storage.readRdf(url, { revalidate: true });
  const create = async (parent: string, url: string, dataset: DatasetCore) =>
    storage.create(parent, await serialize([...dataset], { format: TURTLE }), {
      exactUrl: url,
      contentType: TURTLE,
    });

  let created = false;
  let ready: Promise<void> | undefined;
  const open = () => {
    ready ??= (async () => {
      try {
        await storage.head(binFolder, { revalidate: true });
      } catch (error) {
        if (!isGone(error)) throw error;
        try {
          await storage.create(folder, null, { exactUrl: binFolder, kind: "container" });
          // Kept if the check below fails, so that the next attempt still knows.
          created = true;
        } catch (failure) {
          // Another tab made it first.
          if (!failedWith(failure, "conflict")) throw failure;
        }
      }
      await secure(binFolder, created);
    })().catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  };

  /** Takes back a copy whose original stays. Best effort: the first failure is what matters. */
  const discard = async (url: string) => {
    try {
      // Read back, as Community Solid Server sends no ETag for a write.
      const { etag } = await read(url);
      if (etag) await storage.delete(url, { ifMatch: etag });
    } catch {}
  };
  const exists = async (url: string) => {
    try {
      await storage.head(url, { revalidate: true });
      return true;
    } catch (error) {
      return isGone(error) ? false : undefined;
    }
  };

  const readItem = async (url: string): Promise<BinItem<T> | "gone" | "unreadable"> => {
    try {
      const { dataset, etag } = await read(url);
      const record = readRecord(folder, url, dataset);
      if (!record || !etag) return "unreadable";
      let data: T | undefined;
      try {
        data = parse(record.original, withoutRecord(url, dataset));
      } catch {}
      return data === undefined ? "unreadable" : { url, etag, ...record, data };
    } catch (error) {
      if (isGone(error)) return "gone";
      if (isDamaged(error)) return "unreadable";
      throw error;
    }
  };

  /** Whether the document already holds exactly this content. */
  const holds = async (url: string, content: DatasetCore) => {
    try {
      return isomorphicGraph(content, (await read(url)).dataset);
    } catch (error) {
      if (isGone(error) || isDamaged(error) || failedWith(error, "forbidden")) return false;
      throw error;
    }
  };

  return {
    folder: binFolder,
    async put({ url, etag }) {
      if (storage.protocol === "lws") throw new BinUnavailableError();
      if (!isDirectChild(folder, url))
        throw new TypeError("Only a document directly in the app's folder can be put in the bin.");
      let original: Awaited<ReturnType<typeof read>>;
      try {
        original = await read(url);
      } catch (error) {
        if (isGone(error)) return;
        throw error;
      }
      if (original.etag !== etag)
        throw new StorageError("precondition-failed", {
          status: 412,
          url,
          method: "DELETE",
          etag: original.etag,
          message: "This item changed elsewhere",
        });
      await open();
      const copy = `${binFolder}${crypto.randomUUID()}.ttl`;
      const dataset = new Store([...original.dataset]);
      const record = new BinRecord(copy, dataset, DataFactory);
      record.types.add(`${PROV}Entity`);
      record.originalDocument = url;
      record.deletedAt = new Date();
      try {
        await create(binFolder, copy, dataset);
      } catch (error) {
        // The write may have arrived although its answer did not.
        await discard(copy);
        throw error;
      }
      try {
        await storage.delete(url, { ifMatch: etag });
      } catch (error) {
        // The answer may have been lost after the deletion: the copy is then the only one left,
        // so it goes only when the original is seen to be there still.
        const still = await exists(url);
        if (still === false) return;
        if (still) await discard(copy);
        throw error;
      }
    },
    async list() {
      const urls: string[] = [];
      try {
        for await (const entry of storage.listAll(binFolder, {
          revalidate: true,
          maxBytes: LISTING_MAX_BYTES,
        }))
          if (entry.kind !== "container") urls.push(entry.url);
      } catch (error) {
        if (!isGone(error)) throw error;
        return { items: [], unreadable: 0 };
      }
      const items: BinItem<T>[] = [];
      let unreadable = 0;
      const work = async () => {
        for (let url = urls.pop(); url; url = urls.pop()) {
          try {
            const item = await readItem(url);
            if (item === "unreadable") unreadable++;
            else if (item !== "gone") items.push(item);
          } catch (error) {
            urls.length = 0;
            throw error;
          }
        }
      };
      await Promise.all(Array.from({ length: READ_CONCURRENCY }, work));
      items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
      return { items, unreadable };
    },
    async restore({ url }) {
      const { dataset, etag } = await read(url);
      const original = readRecord(folder, url, dataset)?.original;
      if (!original) throw new TypeError("This deleted item can't be read, so it wasn't restored.");
      const content = withoutRecord(url, dataset);
      let restored = original;
      try {
        await create(folder, original, content);
      } catch (error) {
        if (!failedWith(error, "conflict")) throw error;
        // The same content is an earlier restore that left its copy in the bin.
        if (!(await holds(original, content))) {
          restored = `${folder}${crypto.randomUUID()}.ttl`;
          await create(folder, restored, readdress(content, original, restored));
        }
      }
      try {
        if (etag) await storage.delete(url, { ifMatch: etag });
      } catch {
        // The item is back. Its copy can be deleted later.
      }
      return restored;
    },
    async remove({ url, etag }) {
      try {
        await storage.delete(url, { ifMatch: etag });
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    },
  };
}

export function isExpired(item: { deletedAt: Date }, now = Date.now()): boolean {
  return now - item.deletedAt.getTime() >= BIN_DAYS * DAY;
}

/** Whole days left before the item is deleted for good, never below 0. */
export function daysLeft(item: { deletedAt: Date }, now = Date.now()): number {
  return Math.max(0, Math.ceil((item.deletedAt.getTime() + BIN_DAYS * DAY - now) / DAY));
}
