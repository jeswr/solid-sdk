// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly } from "@jeswr/pod-access";
import { ensurePrivateContainerAccess } from "@jeswr/pod-access/roles";
import { createTypeIndex, type TypeHint, type TypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  isAuxiliaryResource,
  type RdfReadResult,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import {
  CONNECTOR_CLASSES,
  type ConnectorEntry,
  connectorEntries,
  groupNetflixEntries,
  isConnectorDocument,
} from "./connectors.js";
import { mediaImportOccurrence } from "./imports.js";
import {
  editMediaList,
  type MediaList,
  type MediaListData,
  type MediaListEdit,
  parseMediaList,
  serializeMediaList,
} from "./lists.js";
import {
  LOG_ENTRY,
  type MediaEntry,
  parseMediaLog,
  serializeMediaLog,
  validateEntry,
} from "./model.js";

export interface MediaRecord {
  id: string;
  url: string | null;
  etag: string | null;
  data: MediaEntry;
  /** The write succeeded, but its representation could not yet be confirmed. */
  unconfirmed?: boolean;
  /** Another importer already completed this occurrence at its claimed URL. */
  alreadyImported?: boolean;
  /** When the pod last changed this entry, as an ISO instant, if its listing says so. */
  modified?: string;
}
export interface MediaSkip {
  url: string;
  reason: string;
}
export interface MediaListing {
  records: MediaRecord[];
  /** Discovery or a source scan did not finish, including retryable reads of individual items. */
  incomplete: boolean;
  connectorDiscoveryUnavailable?: boolean;
  skipped?: MediaSkip[];
  /** The person's lists; absent when none could be read. */
  lists?: MediaList[];
  /** Some lists are missing from these, and another try may read them. */
  listsIncomplete?: boolean;
  /** This storage names its own files, so lists can't be kept at the addresses they need. */
  listsUnsupported?: boolean;
}
/** What deleting a list took away, so that it can be put back exactly. */
export interface DeletedMediaList {
  list: MediaList;
  body: string;
}
export interface MediaLoadOptions {
  /** Imports must scan every source before checking duplicates, without the view's deadline. */
  complete?: boolean;
  signal?: AbortSignal;
}
export interface MediaRepository {
  load(options?: MediaLoadOptions): Promise<MediaListing>;
  save(data: MediaEntry, existing?: MediaRecord, options?: MediaSaveOptions): Promise<MediaRecord>;
  /**
   * Delete one entry of the media container, only at the version that was read. An imported
   * original belongs to its connector and is never deleted. Undo by saving the entry's data
   * again with `restoreUrl`.
   */
  remove(existing: MediaRecord): Promise<void>;
  /**
   * Keep a new list in a file of its own. `data` gets the list's address, which its items'
   * identifiers begin with. The up-next list has one address: where another device made it
   * first, `edits` are done to that one, or these items added to it.
   */
  createList(
    data: (url: string) => MediaListData,
    options?: MediaListCreateOptions,
  ): Promise<MediaList>;
  /** Change the latest version of a list. Changes that another device saved first stay. */
  editList(url: string, edits: readonly MediaListEdit[]): Promise<MediaList>;
  removeList(url: string): Promise<DeletedMediaList>;
  restoreList(deleted: DeletedMediaList): Promise<MediaList>;
}
export interface MediaListCreateOptions {
  /** The same token when trying again, so that a try whose answer was lost makes no second list. */
  attempt?: object | undefined;
  edits?: ((url: string) => readonly MediaListEdit[]) | undefined;
}
export interface MediaSaveOptions {
  /** Reuse the same token when retrying an unconfirmed new write. Defaults to the input object. */
  attempt?: object;
  /** Original CSV occurrence, used for atomic exact-URL creation of new imports. */
  importEntry?: MediaEntry;
  /** Put a deleted entry back at its own address where the storage lets clients choose one. */
  restoreUrl?: string;
}
export class MediaPrivacyError extends Error {
  constructor() {
    super(
      "Media needs an owner-only destination. Access could not be verified, so no media was saved.",
    );
  }
}
/** A list that is no longer there, such as after another device deleted it. */
export class MediaListGoneError extends TypeError {
  constructor() {
    super("This list was deleted on another device.");
  }
}
type VerifyPrivate = (url: string, signal: AbortSignal) => Promise<boolean>;
const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
/** Years of viewings in one imported document, and the listing of a folder with a document for
 * each of thousands of entries, are far larger than any entry. */
const MAX_LIST_BYTES = 8 * 1024 * 1024;
/** Media documents read at once, across every source of a listing. They are small, and a long shelf
 * should not take a round trip for every dozen items. */
const READ_CONCURRENCY = 32;
/** Registered sources scanned at once, after the media container. */
const SOURCE_CONCURRENCY = 4;
/** The folder of lists inside the media folder. The shelf never reads folders as entries. */
const LISTS = "lists/";
/** How often a change is done again when other devices keep saving first. */
const EDIT_ATTEMPTS = 4;

function strongEtag(value: string | null | undefined): value is string {
  return typeof value === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value);
}

function documentUrl(url: string): string {
  const document = new URL(url);
  document.hash = "";
  return document.href;
}

function accessControlDocument({ dataset }: RdfReadResult): boolean {
  for (const { predicate, object } of dataset) {
    if (
      [predicate.value, object.termType === "NamedNode" ? object.value : ""].some(
        (iri) =>
          iri.startsWith("http://www.w3.org/ns/auth/acl#") ||
          iri.startsWith("http://www.w3.org/ns/solid/acp#") ||
          iri === "http://www.w3.org/ns/solid/terms#TypeIndex",
      )
    )
      return true;
  }
  return false;
}
/** At most `limit` of the given jobs run at a time; the rest wait their turn. */
function limiter(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active < limit) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
/** Bound even injected transports that do not honour abort themselves. */
function interrupted<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
/** The pod gave no clear answer, so a change may have been made. */
const unanswered = (error: unknown) =>
  !(error instanceof StorageError) ||
  error.code === "network" ||
  error.code === "server" ||
  error.code === "invalid-response" ||
  !!error.committedUrl;
const hasCode = (error: unknown, code: StorageError["code"]) =>
  error instanceof StorageError && error.code === code;
function reason(error: unknown): string {
  return error instanceof StorageError ? error.code : "invalid-or-unavailable";
}
/** Injection seam keeps domain storage reusable by any app, CLI or importer. */
export function mediaRepository(
  storage: StorageClient,
  index: TypeIndex | undefined,
  verifyPrivate: VerifyPrivate,
  /**
   * Make a media folder this repository has just created, and which is still empty, its owner's
   * alone. Without it a folder is only created under a root that is already private, which rules
   * out pods whose front page is public, as Community Solid Server's is.
   */
  seal?: (url: string) => Promise<boolean>,
): MediaRepository {
  const pending = new WeakMap<object, { url: string; attempted: MediaEntry }>();
  /** Where a list may have been made by a try that got no answer. */
  const listAttempts = new WeakMap<object, string>();
  const conventional = new URL("media/", storage.root).href;
  async function isPrivate(url: string, signal: AbortSignal): Promise<boolean> {
    try {
      return await interrupted(verifyPrivate(url, signal), signal);
    } catch {
      signal.throwIfAborted();
      return false;
    }
  }
  async function requirePrivate(url: string, signal: AbortSignal) {
    const verified = await isPrivate(url, signal).catch(() => false);
    if (!verified) throw new MediaPrivacyError();
  }
  async function readMedia(url: string, signal: AbortSignal, maxBytes = MAX_MEDIA_BYTES) {
    return interrupted(storage.readRdf(url, { signal, maxBytes }), signal);
  }
  function discoveryUnavailable(error: unknown) {
    return (
      storage.protocol === "lws" && error instanceof StorageError && error.code === "unsupported"
    );
  }
  let initialising:
    | Promise<{ container: string; hint?: TypeHint | undefined; present: boolean }>
    | undefined;
  function initialise() {
    if (initialising) return initialising;
    // Shared session work outlives any one caller's cancelled wait.
    const signal = AbortSignal.timeout(20000);
    initialising = (async () => {
      let locations: string[] = [];
      try {
        if (index) locations = await interrupted(index.find(LOG_ENTRY), signal);
      } catch {
        signal.throwIfAborted();
        // load() retries discovery for each scan; a transient failure is not session state.
      }
      let container: string | undefined;
      for (const location of locations) {
        try {
          const url = documentUrl(location);
          if (isAuxiliaryResource(url)) continue;
          const head = await interrupted(storage.head(url, { signal }), signal);
          if (isAuxiliaryResource(url, head)) continue;
          if (head.kind === "container") {
            container = head.url;
            break;
          }
          if (storage.protocol === "lws" && head.parent) {
            const parent = await interrupted(storage.head(head.parent, { signal }), signal);
            if (parent.kind === "container" && !isAuxiliaryResource(parent.url, parent)) {
              container = parent.url;
              break;
            }
          }
        } catch {
          signal.throwIfAborted();
        }
      }
      if (!container) {
        try {
          const head = await interrupted(storage.head(conventional, { signal }), signal);
          if (head.kind !== "container" || isAuxiliaryResource(head.url, head))
            throw new TypeError("Media storage must be a container");
          container = head.url;
        } catch (error) {
          if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
          signal.throwIfAborted();
          // Without a seal, a private root must be established before bootstrapping a destination.
          if (!seal && !(await isPrivate(storage.root, signal))) {
            initialising = undefined;
            return { container: conventional, present: false };
          }
          try {
            container = (
              await interrupted(
                storage.create(storage.root, null, { kind: "container", name: "media", signal }),
                signal,
              )
            ).url;
            // A refusal leaves an empty folder, and every save verifies the folder again.
            if (seal)
              await interrupted(
                seal(container).catch(() => false),
                signal,
              );
          } catch (conflict) {
            if (!(conflict instanceof StorageError) || conflict.code !== "conflict") throw conflict;
            const head = await interrupted(storage.head(conventional, { signal }), signal);
            if (head.kind !== "container" || isAuxiliaryResource(head.url, head))
              throw new TypeError("Media storage must be a container");
            container = head.url;
          }
        }
      }
      const register = async (container: string) => {
        try {
          // TypeIndex has no signal option; do not start registration after our deadline.
          signal.throwIfAborted();
          if (index && (storage.protocol === "lws" || (await isPrivate(container, signal))))
            return await interrupted(index.register(LOG_ENTRY, { container }), signal);
        } catch {
          console.warn("Media Type Index registration unavailable; using the media container.");
        }
        return undefined;
      };
      const registering = register(container);
      // On LWS registration sends nothing, and gives the hint that new entries are created with.
      // On Solid it only helps other apps find the folder, so nothing waits for it.
      const hint = storage.protocol === "lws" ? await registering : undefined;
      signal.throwIfAborted();
      return { container, hint, present: true };
    })().catch((error: unknown) => {
      initialising = undefined;
      throw error;
    });
    return initialising;
  }
  async function readList(url: string, signal: AbortSignal) {
    // Without this, a server that sent no version with an earlier write could answer from a cache.
    const result = await interrupted(
      storage.readRdf(url, { signal, maxBytes: MAX_MEDIA_BYTES, revalidate: true }),
      signal,
    );
    const data = !accessControlDocument(result) && parseMediaList(url, result.dataset);
    if (!data) throw new TypeError("This file is not a list");
    return { list: { url, etag: result.etag, data } satisfies MediaList, dataset: result.dataset };
  }
  /** Lists are only ever written to the folder that holds them, and only while it is private. */
  async function listsFolder(signal: AbortSignal): Promise<string> {
    const { container, present } = await initialise();
    if (!present) throw new MediaPrivacyError();
    await requirePrivate(container, signal);
    const folder = new URL(LISTS, container).href;
    try {
      const head = await interrupted(storage.head(folder, { signal }), signal);
      if (head.kind !== "container") throw new TypeError("Lists need a folder of their own");
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
      try {
        await storage.create(container, null, { kind: "container", name: "lists", signal });
      } catch (conflict) {
        if (!(conflict instanceof StorageError) || conflict.code !== "conflict") throw conflict;
      }
    }
    await requirePrivate(folder, signal);
    return folder;
  }
  async function ownList(url: string, signal: AbortSignal) {
    const { container } = await initialise();
    if (isAuxiliaryResource(url) || !url.startsWith(new URL(LISTS, container).href))
      throw new TypeError("Choose a list in your media folder");
    await requirePrivate(url, signal);
  }
  const gone = (error: unknown): never => {
    if (error instanceof StorageError && error.code === "not-found") throw new MediaListGoneError();
    throw error;
  };
  function checkSize(body: string) {
    // A longer one could be written, but never be read again.
    if (new TextEncoder().encode(body).byteLength > MAX_MEDIA_BYTES)
      throw new TypeError("This list is too long to save. Shorten its description or notes.");
  }
  /** After a write without a clear answer: the list, if the pod has it as it was written. */
  async function writtenList(url: string, data: MediaListData): Promise<MediaList | undefined> {
    try {
      const { list } = await readList(url, AbortSignal.timeout(20000));
      const same =
        (await serializeMediaList(url, list.data)) === (await serializeMediaList(url, data));
      return same ? list : undefined;
    } catch {
      return undefined;
    }
  }
  async function editList(url: string, edits: readonly MediaListEdit[]): Promise<MediaList> {
    const signal = AbortSignal.timeout(20000);
    await ownList(url, signal);
    for (let attempt = 1; ; attempt++) {
      const { list, dataset } = await readList(url, signal).catch(gone);
      if (!strongEtag(list.etag)) throw new TypeError("Reload this list before changing it");
      const data = editMediaList(list.data, edits);
      const body = await serializeMediaList(url, data, dataset);
      checkSize(body);
      try {
        const { etag } = await storage.write(url, body, {
          contentType: "text/turtle",
          ifMatch: list.etag,
          signal,
        });
        return { url, etag, data };
      } catch (error) {
        const written = unanswered(error) && (await writtenList(url, data));
        if (written) return written;
        if (!hasCode(error, "precondition-failed") || attempt === EDIT_ATTEMPTS) throw error;
      }
    }
  }
  async function putList(
    url: string,
    data: MediaListData,
    body: string,
    signal: AbortSignal,
  ): Promise<MediaList> {
    checkSize(body);
    const folder = await listsFolder(signal);
    try {
      await storage.create(folder, body, {
        contentType: "text/turtle",
        exactUrl: url,
        signal,
      });
    } catch (error) {
      const written = unanswered(error) && (await writtenList(url, data));
      if (written) return written;
      throw error;
    }
    try {
      return (await readList(url, signal)).list;
    } catch {
      // It was made, whatever the reading says. A change reads its version again.
      return { url, etag: null, data };
    }
  }
  return {
    async createList(make, { attempt, edits } = {}) {
      const signal = AbortSignal.timeout(20000);
      const { container } = await initialise();
      const folder = new URL(LISTS, container).href;
      const upNext = `${folder}up-next`;
      const { purpose } = make(upNext);
      const earlier = attempt && listAttempts.get(attempt);
      const url = purpose === "up-next" ? upNext : (earlier ?? `${folder}${crypto.randomUUID()}`);
      const data = make(url);
      const body = await serializeMediaList(url, data);
      try {
        return await putList(url, data, body, signal);
      } catch (error) {
        if (hasCode(error, "conflict") && url === upNext)
          return editList(url, edits?.(url) ?? [{ kind: "add", items: data.items }]);
        // The earlier try had made it. The person may have changed the name since.
        if (hasCode(error, "conflict") && earlier)
          return editList(url, [
            { kind: "details", title: data.title, description: data.description },
            { kind: "add", items: data.items },
          ]);
        if (attempt && unanswered(error)) listAttempts.set(attempt, url);
        throw error;
      }
    },
    editList,
    async removeList(url) {
      const signal = AbortSignal.timeout(20000);
      await ownList(url, signal);
      const { list, dataset } = await readList(url, signal).catch(gone);
      if (!strongEtag(list.etag)) throw new TypeError("Reload this list before deleting it");
      const body = await serializeMediaList(url, list.data, dataset);
      try {
        await storage.delete(url, { ifMatch: list.etag, signal });
      } catch (error) {
        if (!unanswered(error)) throw error;
        const left = await storage
          .head(url, { signal: AbortSignal.timeout(20000), revalidate: true })
          .then(
            () => true,
            (missing) => !hasCode(missing, "not-found"),
          );
        if (left) throw error;
      }
      return { list, body };
    },
    async restoreList({ list, body }) {
      return putList(list.url, list.data, body, AbortSignal.timeout(20000));
    },
    async remove(existing) {
      const { url, etag } = existing;
      if (!url || !strongEtag(etag)) throw new TypeError("This item can't be deleted from here");
      const { container } = await initialise();
      const signal = AbortSignal.timeout(20000);
      if (isAuxiliaryResource(url) || (await storage.parentOf(url)) !== container)
        throw new TypeError("Choose a media document in your media container");
      const current = await readMedia(url, signal);
      if (accessControlDocument(current) || !parseMediaLog(url, current.dataset))
        throw new TypeError("This resource is not a verified media document");
      if (current.etag !== etag)
        throw new StorageError("precondition-failed", { url, method: "DELETE", status: 412 });
      await storage.delete(url, { ifMatch: etag, signal });
    },
    async load(options = {}) {
      options.signal?.throwIfAborted();
      const signal = options.complete
        ? (options.signal ?? new AbortController().signal)
        : AbortSignal.any([
            AbortSignal.timeout(20000),
            ...(options.signal ? [options.signal] : []),
          ]);
      // Asked beside initialise(), whose own first question reads the same index documents.
      const discovery = index?.findAll([LOG_ENTRY, ...CONNECTOR_CLASSES]);
      discovery?.catch(() => undefined);
      const { container, present } = await interrupted(initialise(), signal);
      const skipped = new Map<string, string>();
      let sources = [container];
      let incomplete = false;
      let connectorDiscoveryUnavailable = !index;
      try {
        if (discovery) {
          const locations = await interrupted(discovery, signal);
          sources = [...new Set([container, ...[...locations.values()].flat().map(documentUrl)])];
        }
      } catch (error) {
        connectorDiscoveryUnavailable = discoveryUnavailable(error);
        if (!connectorDiscoveryUnavailable) {
          incomplete = true;
          skipped.set(storage.root, "type-index-unavailable");
        }
      }
      if (!options.complete && sources.length > 32) {
        incomplete = true;
        sources = sources.slice(0, 32);
      }
      const records: MediaRecord[] = [];
      const connectors: ConnectorEntry[] = [];
      const seen = new Set<string>();
      const reading = limiter(READ_CONCURRENCY);
      let lists: MediaList[] | undefined = [];
      let listsIncomplete = false;
      const listsUrl = new URL(LISTS, container).href;
      async function readLists() {
        const found: MediaList[] = [];
        try {
          const batch: Promise<void>[] = [];
          for await (const { url, kind } of storage.listAll(listsUrl, {
            signal,
            maxBytes: MAX_MEDIA_BYTES,
          })) {
            if (kind !== "resource" || isAuxiliaryResource(url)) continue;
            batch.push(
              reading(() => readMedia(url, signal)).then(
                (result) => {
                  const data =
                    !accessControlDocument(result) && parseMediaList(url, result.dataset);
                  if (data) found.push({ url, etag: result.etag, data });
                  else skipped.set(url, "invalid-media-list");
                },
                (error) => {
                  // Deleted since the folder was read.
                  if (hasCode(error, "not-found")) return;
                  // One file must not hide the others, whether or not it can be read later.
                  if (
                    signal.aborted ||
                    (error instanceof StorageError && (error.retryable || error.code === "server"))
                  )
                    listsIncomplete = true;
                  else skipped.set(url, reason(error));
                },
              ),
            );
          }
          await interrupted(Promise.all(batch), signal);
          lists = found.sort((a, b) => (a.url < b.url ? -1 : 1));
        } catch {
          // The shelf is worth showing without them; the host says that they are missing.
          lists = undefined;
        }
      }
      let readingLists: Promise<void> | undefined;
      async function read(location: string, editable = false, modified: Date | null = null) {
        const url = documentUrl(location);
        if (seen.has(url)) return;
        seen.add(url);
        try {
          if (isAuxiliaryResource(url)) {
            skipped.set(url, "auxiliary-resource");
            return;
          }
          const result = await reading(() =>
            readMedia(url, signal, editable ? MAX_MEDIA_BYTES : MAX_LIST_BYTES),
          );
          if (signal.aborted) throw signal.reason;
          // Failed creates can leave empty reservations without an observed validator.
          if (!result.dataset.size) return;
          if (accessControlDocument(result)) {
            skipped.set(url, "auxiliary-resource");
            return;
          }
          const data = parseMediaLog(url, result.dataset);
          if (data)
            records.push({
              id: url,
              url: editable ? url : null,
              etag: editable ? result.etag : null,
              data: editable ? data : { ...data, origin: data.origin ?? url },
              ...(modified ? { modified: modified.toISOString() } : {}),
            });
          else {
            const imported = connectorEntries(result.dataset);
            if (!imported.length && !isConnectorDocument(result.dataset))
              throw new TypeError("Invalid media entry");
            for (const item of imported) {
              try {
                connectors.push({
                  id: item.id,
                  data: validateEntry(item.data),
                });
              } catch {
                skipped.set(item.id, "invalid-media-entry");
              }
            }
          }
        } catch (error) {
          if (
            signal.aborted ||
            (error instanceof StorageError &&
              (error.retryable || error.code === "payload-too-large"))
          )
            incomplete = true;
          skipped.set(url, signal.aborted ? "timeout-or-cancelled" : reason(error));
        }
      }
      async function scan(source: string) {
        if (signal.aborted) {
          incomplete = true;
          return;
        }
        let listed = false;
        let listing = source === container;
        const batch: Promise<void>[] = [];
        try {
          if (isAuxiliaryResource(source)) {
            skipped.set(source, "auxiliary-resource");
            return;
          }
          if (source === container && !present) return;
          const head =
            source === container
              ? undefined
              : await interrupted(storage.head(source, { signal }), signal);
          if (head && isAuxiliaryResource(source, head)) skipped.set(source, "auxiliary-resource");
          else if (head?.kind === "resource") await read(source);
          else {
            listing = true;
            const iterator = storage
              .listAll(source, { signal, maxBytes: MAX_LIST_BYTES })
              [Symbol.asyncIterator]();
            while (!signal.aborted) {
              const next = await interrupted(iterator.next(), signal);
              if (next.done) break;
              listed = true;
              if (source === container && next.value.url === listsUrl) readingLists = readLists();
              if (next.value.kind === "resource")
                batch.push(read(next.value.url, source === container, next.value.modified));
              if (batch.length === READ_CONCURRENCY) {
                await Promise.all(batch);
                batch.length = 0;
              }
            }
          }
        } catch (error) {
          if (source === container && !listed && !signal.aborted) throw error;
          // A missing/forbidden instance is rejected. A failed container scan can hide entries.
          if (
            signal.aborted ||
            listing ||
            !(error instanceof StorageError) ||
            error.retryable ||
            (error.code !== "not-found" && error.code !== "forbidden")
          )
            incomplete = true;
          skipped.set(source, signal.aborted ? "timeout-or-cancelled" : reason(error));
        } finally {
          await Promise.all(batch);
        }
      }
      // The media container comes first: its documents are the editable ones.
      await scan(container);
      const others = sources.filter((source) => source !== container);
      const scanning = limiter(SOURCE_CONCURRENCY);
      await Promise.all(others.map((source) => scanning(() => scan(source))));
      await readingLists;
      const owned = new Set(
        records
          .filter((r) => r.url)
          .map((r) => r.data.origin)
          .filter(Boolean),
      );
      return {
        records: [
          ...records.filter((r) => r.url || !owned.has(r.data.origin)),
          ...groupNetflixEntries(connectors)
            .filter((r) => !owned.has(r.data.origin))
            .map((r) => ({ ...r, url: null, etag: null })),
        ],
        incomplete: incomplete || signal.aborted,
        ...(connectorDiscoveryUnavailable ? { connectorDiscoveryUnavailable } : {}),
        skipped: [...skipped].map(([url, reason]) => ({ url, reason })),
        // A listing that stopped early may have more of them.
        ...(lists && (readingLists || !incomplete) ? { lists } : {}),
        ...(listsIncomplete ? { listsIncomplete } : {}),
        // A list is made at an address that is chosen here.
        ...(storage.protocol === "lws" ? { listsUnsupported: true } : {}),
      };
    },
    async save(input, existing, options = {}) {
      const data = validateEntry(input);
      const { container, hint, present } = await initialise();
      if (!present) throw new MediaPrivacyError();
      const signal = AbortSignal.timeout(20000);
      const attempt = options.attempt ?? input;
      const retry = existing?.url ? undefined : pending.get(attempt);
      const occurrence = options.importEntry && mediaImportOccurrence(options.importEntry);
      let url = existing?.url ?? retry?.url;
      let etag = existing?.etag;
      let reservationEtag: string | null = null;
      const newEntry = !existing?.url;
      const claim = !newEntry
        ? undefined
        : occurrence
          ? await importClaim(container, occurrence)
          : storage.protocol === "solid"
            ? options.restoreUrl
            : undefined;
      if (!newEntry && !strongEtag(etag)) throw new TypeError("Reload this item before editing it");
      if (newEntry) await requirePrivate(container, signal);
      if (!url) {
        if (claim && storage.protocol !== "solid")
          throw new TypeError("This storage cannot claim a CSV import occurrence atomically");
        try {
          const created = await storage.create(container, null, {
            contentType: "text/turtle",
            ...hint,
            ...(claim ? { exactUrl: claim } : {}),
            signal,
          });
          url = created.url;
          // A follow-up HEAD may already describe someone else's content.
          if (!claim && created.etagSource === "response" && strongEtag(created.etag))
            reservationEtag = created.etag;
        } catch (error) {
          if (!claim || !(error instanceof StorageError) || error.code !== "conflict") throw error;
          url = claim;
        }
      }
      const target = url;
      const readRecord = async (readSignal: AbortSignal) => {
        const fresh = await readMedia(target, readSignal);
        const parsed = !accessControlDocument(fresh) && parseMediaLog(target, fresh.dataset);
        return (
          parsed && {
            id: existing?.id ?? target,
            url: target,
            data: parsed,
            etag: fresh.etag,
            unconfirmed: false,
          }
        );
      };
      let body: string;
      try {
        if (isAuxiliaryResource(target) || (await storage.parentOf(target)) !== container) {
          reservationEtag = null;
          throw new TypeError("Choose a media document in your media container");
        }
        await requirePrivate(target, signal);
        body = await serializeMediaLog(target, data);
        if (new TextEncoder().encode(body).byteLength > MAX_MEDIA_BYTES)
          throw new TypeError("Media entry exceeds the 2 MiB read limit");
        if (newEntry) {
          const fresh = await storage.read(target, { signal, maxBytes: MAX_MEDIA_BYTES });
          if (fresh.kind !== "resource" || isAuxiliaryResource(target, fresh)) {
            reservationEtag = null;
            throw new TypeError("Couldn't reserve a new media entry safely");
          }
          if ((await fresh.bytes()).length) {
            reservationEtag = null;
            const current = (retry || claim) && (await readRecord(signal));
            if (current && claim && mediaImportOccurrence(current.data) === occurrence)
              return { ...current, alreadyImported: true };
            if (
              !current ||
              !retry ||
              (await serializeMediaLog(target, current.data)) !==
                (await serializeMediaLog(target, retry.attempted))
            )
              throw new TypeError("Couldn't reserve a new media entry safely");
            if ((await serializeMediaLog(target, current.data)) === body) {
              pending.delete(attempt);
              return current;
            }
            etag = current.etag;
          } else {
            if (reservationEtag && fresh.etag && fresh.etag !== reservationEtag) {
              reservationEtag = null;
              throw new TypeError("Couldn't reserve a new media entry safely");
            }
            if (!claim && !retry && strongEtag(fresh.etag)) reservationEtag = fresh.etag;
            etag = fresh.etag;
          }
          if (!strongEtag(etag)) throw new TypeError("Couldn't reserve a new media entry safely");
        } else {
          const head = await storage.head(target, { signal, revalidate: true });
          if (head.kind !== "resource" || isAuxiliaryResource(target, head))
            throw new TypeError("Choose a media document in your media container");
          const current = await readRecord(signal);
          if (!current) throw new TypeError("This resource is not a verified media document");
          if (current.etag !== etag)
            throw new StorageError("precondition-failed", {
              url: target,
              method: "PUT",
              status: 412,
            });
        }
      } catch (error) {
        if (reservationEtag && !(error instanceof MediaPrivacyError)) {
          try {
            await storage.delete(target, { ifMatch: reservationEtag });
          } catch {}
        }
        throw error;
      }
      try {
        await storage.write(target, body, {
          contentType: "text/turtle",
          ifMatch: etag as string,
          signal,
        });
      } catch (error) {
        const ambiguous = unanswered(error);
        if (ambiguous && newEntry) pending.set(attempt, { url: target, attempted: data });
        if (ambiguous || claim) {
          try {
            const current = await readRecord(AbortSignal.timeout(20000));
            if (current && ambiguous && (await serializeMediaLog(target, current.data)) === body) {
              pending.delete(attempt);
              return current;
            }
            if (current && claim && mediaImportOccurrence(current.data) === occurrence)
              return { ...current, alreadyImported: true };
          } catch {
            // Preserve the URL so the retry can reconcile before sending another write.
          }
        }
        if (!ambiguous && reservationEtag) {
          try {
            await storage.delete(target, { ifMatch: reservationEtag });
          } catch {}
        }
        throw error;
      }
      pending.delete(attempt);
      const saved: MediaRecord = {
        id: existing?.id ?? target,
        url: target,
        etag: null,
        data,
        unconfirmed: true,
      };
      try {
        return (await readRecord(signal)) || saved;
      } catch {
        /* A committed write must never look like a rollback. */
        return saved;
      }
    },
  };
}
async function importClaim(container: string, occurrence: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(occurrence));
  const name = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return new URL(`import-${name}.ttl`, container).href;
}

export async function createMediaRepository(options: {
  fetch: typeof globalThis.fetch;
  storage: string;
  webId: string;
  /** Explicitly known Solid transport, for demo pods without discovery metadata. */
  knownSolid?: boolean;
}): Promise<MediaRepository> {
  const storage = options.knownSolid
    ? createSolidBackend({ fetch: options.fetch, root: options.storage })
    : (await createPodClient({ fetch: options.fetch, storage: options.storage })).storage;
  const verificationFeatures: StorageClient["features"] = options.knownSolid
    ? // The built-in demo fixture serves WAC but does not advertise a storage description.
      {
        ...storage.features,
        accessControl: { state: "available", evidence: "demo fixture", detail: { model: "wac" } },
      }
    : storage.features;
  const verify: VerifyPrivate = async (url, signal) => {
    const scopedReads: StorageClient = {
      ...storage,
      features: verificationFeatures,
      head: (target, opts) => storage.head(target, { ...opts, signal }),
      read: (target, opts) => storage.read(target, { ...opts, signal }),
    };
    return (await checkOwnerOnly({ storage: scopedReads, url, ownerWebId: options.webId })).private;
  };
  const indexStorage: StorageClient = {
    ...storage,
    async writeRdf(url, dataset, opts) {
      if (!(await verify(url, opts.signal ?? AbortSignal.timeout(20000))))
        throw new MediaPrivacyError();
      return storage.writeRdf(url, dataset, opts);
    },
    async create() {
      // Existing private indexes can be updated. Provisioning an index with private metadata
      // would need a separate verified reservation before supplying its initial RDF.
      throw new MediaPrivacyError();
    },
  };
  let index: TypeIndex | undefined;
  try {
    index = createTypeIndex({
      storage: indexStorage,
      features: storage.features,
      profile: options.webId,
      fetch: options.fetch,
    });
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "scope") throw error;
  }
  const seal =
    options.knownSolid || storage.protocol !== "solid"
      ? undefined
      : async (url: string) =>
          (
            await ensurePrivateContainerAccess(
              {
                fetch: options.fetch,
                storageUrl: options.storage,
                webId: options.webId,
                mode: "solid",
              },
              url,
              { created: true, storage },
            )
          ).private;
  return mediaRepository(storage, index, verify, seal);
}
