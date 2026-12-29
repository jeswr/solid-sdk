// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { createTypeIndex, type TypeHint, type TypeIndex } from "@jeswr/pod-type-index";
import { serialize } from "@jeswr/rdf-serialize";
import {
  createPodClient,
  type Entry,
  type StorageClient,
  StorageError,
  wacUserAllow,
  withWriteAccess,
} from "@jeswr/storage-client";
import { type Deck, renumber } from "./deck.js";
import { isUploadedTo, uploadName } from "./image.js";
import { PRESENTATION_CLASS, parseDeck, prepareDeck, serializeDeck } from "./model.js";
import { type DeckProperties, properties } from "./properties.js";

// Edits can replace item.deck entirely. Keep the properties of the exact version being
// edited on its receipt too. JSON cannot supply this key or forge properties after a reload.
const source = Symbol("read presentation");
type Snapshot = { url: string; etag: string; properties?: DeckProperties };
function receipt(item: StoredDeck): StoredDeck {
  const { url, etag, deck } = item;
  const extra = properties(deck);
  if (extra) extra.version = etag;
  return Object.assign(item, { [source]: { url, etag, properties: extra } });
}

export interface StoredDeck {
  url: string;
  /** The version read or written. Weak or empty ("") versions are shown but never used to write. */
  etag: string;
  deck: Deck;
  /**
   * Only for a presentation in another person's storage: whether whoever asked may save it. Absent
   * when that storage doesn't say. That includes a file anyone may read: it is answered without
   * asking who the reader is, so the answer says nothing about what their account may do.
   */
  canWrite?: boolean;
}
/** A presentation file in the collection that could not be opened. */
export interface BrokenDeck {
  url: string;
  /** "unreadable": the pod refused or failed the read. "invalid": the file is not a presentation. */
  reason: "unreadable" | "invalid";
}
export interface DeckListing {
  decks: StoredDeck[];
  broken: BrokenDeck[];
}
/**
 * Type Index registration is discovery metadata, never a precondition for using the collection.
 * `unavailable`: the WebID profile is outside this storage. `failed`: the attempt was refused or
 * errored; `register()` (or the next `initialise()`) tries again. Only the error code is kept.
 */
export type Registration =
  | { state: "pending" }
  | { state: "registered" }
  | { state: "unavailable" }
  | { state: "failed"; reason: string };
/** Largest presentation document read, enforced while streaming. */
export const DECK_BYTE_LIMIT = 4 * 1024 * 1024;
const LIST_CONCURRENCY = 8;
/** Zero-byte placeholders older than this are interrupted creates, not creates in flight. */
const UNFINISHED_GRACE_MS = 10 * 60 * 1000;
const DECK_TYPES = ["text/turtle", "application/ld+json"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const SAMPLE_NAME = /^[a-z0-9][a-z0-9-]*\.ttl$/;

class UnfinishedDeckError extends Error {
  constructor(readonly etag: string | null) {
    super("This presentation was not finished");
  }
}
/** The file exists but does not hold exactly one valid presentation. */
export class InvalidDeckError extends Error {
  constructor(
    readonly etag: string | null,
    options?: { cause?: unknown },
  ) {
    super("This file is not a valid presentation", options);
  }
}
/** The pod did not give a strong version, so a conditional write would be unsafe. */
export class DeckVersionError extends Error {
  constructor() {
    super("The pod did not confirm this presentation's version, so it can't be saved safely");
  }
}
export class DeckConflictError extends Error {
  constructor(
    readonly local: Deck,
    readonly remote: StoredDeck,
  ) {
    super("This presentation changed elsewhere. Your copy is safe.");
  }
}
export function isStrongEtag(etag: string | null | undefined): boolean {
  // If-Match must name precisely the version we read. A wildcard or a list could also
  // match someone else's later edit. Commas inside a single opaque tag are valid.
  return typeof etag === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag);
}
function mediaType(value: string | null | undefined): string {
  return value?.split(";")[0]?.trim().toLowerCase() ?? "";
}
function olderThan(modified: Date | null, age: number, now: number): boolean {
  return modified !== null && now - modified.getTime() > age;
}
async function eachLimited<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await run(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
/** Passes a body through unchanged, counting its bytes. */
function countBytes(body: ReadableStream<Uint8Array> | null) {
  const counter = { bytes: 0, body: null as ReadableStream<Uint8Array> | null };
  counter.body =
    body?.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          counter.bytes += chunk.byteLength;
          controller.enqueue(chunk);
        },
      }),
    ) ?? null;
  return counter;
}

/** Shared collection I/O. All network operations go through the injected scoped client. */
export function createDeckRepository(
  storage: StorageClient,
  options: {
    profile: string;
    index?: TypeIndex;
    now?: () => number;
    /**
     * A client for one folder in another person's storage, whose transport decides whether any
     * credentials are sent there. Without it only presentations in `storage` can be opened.
     */
    shared?: (folder: string) => StorageClient | Promise<StorageClient>;
    /** What another person's storage last said about saving this file, if it said anything. */
    mayWrite?: (url: string) => boolean | undefined;
  },
) {
  // A WebID outside this storage cannot be registered through it: `createTypeIndex` throws a
  // `scope` error synchronously. The collection works without registration.
  let index: TypeIndex | undefined = options.index;
  if (!index) {
    try {
      index = createTypeIndex({ storage, features: storage.features, profile: options.profile });
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "scope") throw error;
    }
  }
  let registration: Registration = index ? { state: "pending" } : { state: "unavailable" };
  const now = options.now ?? Date.now;
  let container = new URL("slides/", storage.root).href;
  let hint: TypeHint | undefined;
  const isOwn = (url: string) => new URL(url).href.startsWith(storage.root);
  const sharedClients = new Map<string, Promise<StorageClient>>();
  /** The own storage for its own files; otherwise a client that reaches only the file's folder. */
  const clientFor = async (url: string): Promise<StorageClient> => {
    if (isOwn(url)) return storage;
    const { protocol, username, password, search, hash } = new URL(url);
    if (!options.shared || !/^https?:$/.test(protocol) || username || password || search || hash)
      throw new TypeError("This address can't be opened as a presentation");
    const folder = new URL(".", url).href;
    let client = sharedClients.get(folder);
    if (!client) {
      client = Promise.resolve(options.shared(folder));
      sharedClients.set(folder, client);
      client.catch(() => sharedClients.delete(folder));
    }
    return client;
  };
  let registered: Promise<unknown> = Promise.resolve();
  /** A weak version names the same representation as a strong one with the same opaque tag. */
  const strongVersion = async (url: string, etag: string | null): Promise<string> => {
    if (etag && isStrongEtag(etag)) return etag;
    if (etag?.startsWith("W/") && isStrongEtag(etag.slice(2))) {
      const current = await (await clientFor(url)).head(url);
      if (current.etag && isStrongEtag(current.etag) && current.etag === etag.slice(2))
        return current.etag;
    }
    throw new DeckVersionError();
  };
  const read = async (url: string, signal?: AbortSignal): Promise<StoredDeck> => {
    const response = await (await clientFor(url)).read(url, {
      accept: "text/turtle, application/ld+json;q=0.9",
      signal,
    });
    const type = mediaType(response.contentType);
    if (type && !DECK_TYPES.includes(type)) {
      void response.body?.cancel().catch(() => {});
      throw new InvalidDeckError(response.etag);
    }
    const counted = countBytes(response.body);
    let dataset: Awaited<ReturnType<typeof parseRdf>>;
    try {
      dataset = await parseRdf(counted.body ?? "", response.contentType, {
        baseIRI: url,
        maxBytes: DECK_BYTE_LIMIT,
        signal,
      });
    } catch (cause) {
      signal?.throwIfAborted();
      throw new InvalidDeckError(response.etag, { cause });
    }
    // Only a zero-byte body is a placeholder; other files without triples are not presentations.
    if (dataset.size === 0 && counted.bytes === 0) throw new UnfinishedDeckError(response.etag);
    const deck = parseDeck(url, dataset);
    if (!deck) throw new InvalidDeckError(response.etag);
    const canWrite = isOwn(url) ? undefined : options.mayWrite?.(url);
    return receipt({
      url,
      etag: response.etag ?? "",
      deck,
      ...(canWrite === undefined ? {} : { canWrite }),
    });
  };
  const writeDeck = async (
    url: string,
    etag: string | null,
    input: Deck,
    keepalive = false,
    retained?: DeckProperties,
  ): Promise<StoredDeck> => {
    const { store, deck } = prepareDeck(url, input, retained);
    const body = await serialize([...store]);
    const bytes = new TextEncoder().encode(body).byteLength;
    if (bytes > DECK_BYTE_LIMIT) throw new RangeError("Presentation exceeds the 4 MiB limit");
    try {
      const saved = await (await clientFor(url)).write(url, body, {
        contentType: "text/turtle",
        ifMatch: await strongVersion(url, etag),
        keepalive: keepalive && bytes <= 65536,
      });
      if (saved.etagSource === "response" && saved.etag && isStrongEtag(saved.etag))
        return receipt({ url, etag: saved.etag, deck, ...(isOwn(url) ? {} : { canWrite: true }) });
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "precondition-failed") throw error;
    }
    // A later HEAD can observe another writer. A raced write is acknowledged only
    // when the representation stored under the observed version matches ours.
    const observed = await read(url);
    // Project both sides into presentation order, including ties in imported positions.
    if ((await serializeDeck(url, observed.deck)) !== (await serializeDeck(url, deck)))
      throw new DeckConflictError(deck, observed);
    return observed;
  };
  const create = async (deck: Deck, name = `${crypto.randomUUID()}.ttl`): Promise<StoredDeck> => {
    const created = await storage.create(container, "", {
      name,
      contentType: "text/turtle",
      ...hint,
    });
    const fresh = await storage.read(created.url);
    if ((await fresh.bytes()).length)
      throw new Error("The new presentation was changed before it could be saved");
    return writeDeck(created.url, fresh.etag, deck);
  };
  /** Best effort and never throws; registers the collection container exactly as before. */
  const register = async (): Promise<Registration> => {
    if (!index) return registration;
    try {
      hint = await index.register(PRESENTATION_CLASS, { container });
      registration = { state: "registered" };
    } catch (error) {
      hint = undefined;
      registration = {
        state: "failed",
        reason: error instanceof StorageError ? error.code : "unknown",
      };
    }
    return registration;
  };
  return {
    get container() {
      return container;
    },
    get registration(): Registration {
      return registration;
    },
    /** Settles, never rejects, with the registration `initialise` last started. */
    get registered(): Promise<unknown> {
      return registered;
    },
    register,
    /** Whether a presentation is in this account's storage rather than another person's. */
    isOwn,
    /**
     * `deferRegistration` resolves once the collection exists and lets registration finish
     * behind it: follow `registered`. On LWS it sends nothing and shapes creates, so it is
     * always awaited there.
     */
    async initialise({ deferRegistration = false }: { deferRegistration?: boolean } = {}) {
      try {
        await storage.head(container);
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
        try {
          container = (
            await storage.create(storage.root, null, { name: "slides", kind: "container" })
          ).url;
        } catch (createError) {
          if (!(createError instanceof StorageError) || createError.code !== "conflict")
            throw createError;
          await storage.head(container);
        }
      }
      registered = register();
      if (!deferRegistration || storage.protocol === "lws") await registered;
    },
    read,
    /**
     * One unreadable or invalid file never hides the rest: it is reported in `broken`.
     * Reads run a few at a time. Zero-byte placeholders left by interrupted creates are
     * skipped, and removed once old. Uploaded images are never removed here: unused uploads
     * are not garbage-collected yet.
     */
    async list(): Promise<DeckListing> {
      const files: Entry[] = [];
      for await (const item of storage.listAll(container, { maxBytes: 4 * 1024 * 1024 })) {
        if (item.kind === "container") continue;
        const type = mediaType(item.contentType);
        if (type ? DECK_TYPES.includes(type) : item.url.endsWith(".ttl")) files.push(item);
      }
      const decks: StoredDeck[] = [];
      const broken: BrokenDeck[] = [];
      const time = now();
      await eachLimited(files, LIST_CONCURRENCY, async (item) => {
        try {
          decks.push(await read(item.url));
        } catch (error) {
          if (error instanceof UnfinishedDeckError) {
            if (
              error.etag &&
              isStrongEtag(error.etag) &&
              olderThan(item.modified, UNFINISHED_GRACE_MS, time)
            )
              await storage.delete(item.url, { ifMatch: error.etag }).catch(() => {});
            return;
          }
          broken.push({
            url: item.url,
            reason: error instanceof InvalidDeckError ? "invalid" : "unreadable",
          });
        }
      });
      return {
        decks: decks.sort((a, b) => b.deck.modified.getTime() - a.deck.modified.getTime()),
        broken: broken.sort((a, b) => a.url.localeCompare(b.url)),
      };
    },
    create,
    /**
     * For app-owned sample files only (demo seeding): keeps a valid presentation at `name`,
     * creates a missing one, and replaces an empty or invalid file left by an interrupted seed.
     */
    async ensure(deck: Deck, name: string): Promise<StoredDeck> {
      if (!SAMPLE_NAME.test(name)) throw new TypeError("Invalid sample file name");
      const url = new URL(name, container).href;
      let etag: string | null;
      try {
        return await read(url);
      } catch (error) {
        if (error instanceof StorageError && error.code === "not-found") return create(deck, name);
        if (!(error instanceof UnfinishedDeckError || error instanceof InvalidDeckError))
          throw error;
        etag = error.etag;
      }
      return writeDeck(url, etag, deck);
    },
    async save(current: StoredDeck, deck: Deck, keepalive = false): Promise<StoredDeck> {
      const snapshot = (current as StoredDeck & { [source]?: Snapshot })[source];
      let retained: DeckProperties | undefined;
      if (snapshot?.url === current.url && snapshot.etag === current.etag) {
        retained = snapshot.properties;
      } else {
        // A draft from disk has only editable fields. Re-read without advancing its
        // validator: the normal If-Match still detects a concurrent change.
        const observed = await read(current.url);
        retained = properties(observed.deck);
      }
      // An explicitly opened archive can bring its original properties back. A stale
      // editor snapshot must yield to the version just read during a merge.
      const archive = properties(deck);
      if (archive?.resource === current.url) {
        archive.version ??= current.etag;
        if (archive.version === current.etag) retained = archive;
      }
      return writeDeck(
        current.url,
        current.etag,
        { ...deck, slides: renumber(deck.slides) },
        keepalive,
        retained,
      );
    },
    async remove(current: StoredDeck) {
      await (await clientFor(current.url)).delete(current.url, {
        ifMatch: await strongVersion(current.url, current.etag || null),
      });
    },
    /** `deck` is the saved presentation the picture is for: `pictures` finds it again by that. */
    async uploadImage(file: Blob, name: string, deck?: string): Promise<string> {
      if (!IMAGE_TYPES.includes(file.type))
        throw new TypeError("Choose a PNG, JPEG, WebP or GIF image");
      if (file.size > 10 * 1024 * 1024) throw new RangeError("Choose an image smaller than 10 MB");
      return (
        await storage.create(container, file, {
          name: uploadName(name, deck?.startsWith(container) ? deck : undefined),
          contentType: file.type,
        })
      ).url;
    },
    /** Takes back an upload to this presentation that no slide came to show. */
    async discardImage(deck: string, picture: string) {
      if (!deck.startsWith(container) || !isUploadedTo(deck, picture))
        throw new TypeError("This picture was not uploaded to this presentation");
      const { etag } = await storage.head(picture);
      await storage.delete(picture, { ifMatch: await strongVersion(picture, etag) });
    },
    /** Every picture uploaded to a presentation, whether or not a slide still shows it. */
    async pictures(deck: string): Promise<string[]> {
      const found: string[] = [];
      for await (const item of storage.listAll(container, { maxBytes: 4 * 1024 * 1024 }))
        if (item.kind !== "container" && isUploadedTo(deck, item.url)) found.push(item.url);
      return found;
    },
  };
}
export type DeckRepository = ReturnType<typeof createDeckRepository>;

function isMissingStorageLink(error: unknown, storageUrl: string): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "no-storage-link" &&
    "url" in error &&
    error.url === new URL(storageUrl).href
  );
}
/**
 * Opens the collection through storage discovery, so Solid and LWS pods each get their own
 * backend. `assumeSolidWhenUndescribed` is only for transports known to be plain Solid that
 * advertise no storage description at all (the Suite's demo pod): LWS storages always do.
 */
/** Whether a response lets whoever asked write: yes, no, or it doesn't say. */
function writeAllowed(header: string): boolean | undefined {
  const reader = wacUserAllow(header);
  if (reader.state === "known") return reader.write;
  // Everyone may write: seen by reading the header as if it named no `public` group.
  const anyone = wacUserAllow(header.replace(/(^|,)\s*public\s*=/gi, "$1others="));
  return anyone.state === "known" && anyone.write ? true : undefined;
}
export async function openDeckRepository(options: {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
  profile: string;
  assumeSolidWhenUndescribed?: boolean;
  /**
   * Transport for presentations in other people's storage. It must decide by itself where
   * credentials may go. Plain HTTP reads and conditional writes of one file work the same on Solid
   * and LWS storages, so no discovery is asked of someone else's server.
   */
  sharedFetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}): Promise<DeckRepository> {
  let storage: StorageClient;
  try {
    storage = (
      await createPodClient({
        storage: options.storageUrl,
        fetch: options.fetch,
        signal: options.signal,
      })
    ).storage;
  } catch (error) {
    if (!options.assumeSolidWhenUndescribed || !isMissingStorageLink(error, options.storageUrl))
      throw error;
    const { createSolidBackend } = await import("@jeswr/storage-client/solid");
    storage = createSolidBackend({ fetch: options.fetch, root: options.storageUrl });
  }
  // Asks servers that don't say it whether the reader may change someone else's presentation.
  const sharedFetch = options.sharedFetch && withWriteAccess(options.sharedFetch);
  const answers = new Map<string, boolean | undefined>();
  return createDeckRepository(storage, {
    profile: options.profile,
    ...(sharedFetch
      ? {
          shared: async (root: string) => {
            const { createSolidBackend } = await import("@jeswr/storage-client/solid");
            const fetch: typeof globalThis.fetch = async (input, init) => {
              const response = await sharedFetch(input, init);
              const header = response.headers.get("wac-allow");
              if (response.ok && header)
                answers.set(
                  input instanceof Request ? input.url : String(input),
                  writeAllowed(header),
                );
              return response;
            };
            return createSolidBackend({ fetch, root });
          },
          mayWrite: (url: string) => answers.get(new URL(url).href),
        }
      : {}),
  });
}
