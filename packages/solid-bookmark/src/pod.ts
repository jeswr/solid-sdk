// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly, createOwnerOnlySweep, type OwnerOnlySweep } from "@jeswr/pod-access";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import { serialize } from "@jeswr/rdf-serialize";
import {
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
  type StorageErrorCode,
} from "@jeswr/storage-client";
import { DataFactory } from "n3";
import {
  Bookmark,
  type BookmarkData,
  bookmarkSubject,
  buildBookmark,
  parseBookmark,
  storeToTurtle,
} from "./bookmark.js";
import { createBreather } from "./breather.js";
import { httpIriOrUndefined } from "./iri.js";
import { BOOKMARK_CLASS } from "./vocab.js";

export interface StoredBookmark {
  url: string;
  etag: string | null;
  data: BookmarkData;
}
export type BookmarkPatch = Partial<
  Pick<BookmarkData, "url" | "title" | "description" | "notes" | "archived" | "tags">
>;
export interface BookmarkListing {
  items: StoredBookmark[];
  /** A rate-limited entry means listing stopped early; items is an incomplete collection. */
  skipped: { url: string; reason: StorageErrorCode | "unknown" }[];
}
export interface BookmarkListOptions {
  /**
   * Called each time more bookmarks have been read, which starts with those written last, with
   * all of them so far.
   */
  onProgress?: (items: readonly StoredBookmark[]) => void;
  /**
   * Take a bookmark this repository has already read when the folder's listing says that it has
   * not been written since, instead of reading it again.
   */
  onlyChanged?: boolean;
}
export type BookmarkRegistrationStatus = "pending" | "registered" | "failed";
export interface BookmarkRepository {
  readonly registration: BookmarkRegistrationStatus;
  /** Settles, never rejects, with any registration under way: `list()` on Solid doesn't wait. */
  readonly registrationSettled?: Promise<void>;
  initialize(): Promise<void>;
  list(options?: BookmarkListOptions): Promise<BookmarkListing>;
  create(data: BookmarkData): Promise<StoredBookmark>;
  update(record: StoredBookmark, patch: BookmarkPatch): Promise<StoredBookmark>;
  remove(record: StoredBookmark): Promise<void>;
}
function version(record: { etag: string | null }): string {
  if (!record.etag) throw new Error("This pod did not supply a version for a safe edit");
  return record.etag;
}
function canonicalUrl(value: string | undefined): string {
  const url = httpIriOrUndefined(value);
  if (!url) throw new TypeError("Enter an http(s) URL");
  return url;
}

const BOOKMARK_MAX_BYTES = 1_048_576;
function checkSize(body: string): void {
  if (new TextEncoder().encode(body).byteLength > BOOKMARK_MAX_BYTES)
    throw new RangeError("Bookmark exceeds the 1 MiB limit");
}
const READ_TIMEOUT_MS = 10_000;
const READ_CONCURRENCY = 16;
/** Times in a listing are to the second: a later write in the same second would look the same. */
const SETTLED_MS = 2000;
const readOptions = () => ({
  maxBytes: BOOKMARK_MAX_BYTES,
  signal: AbortSignal.timeout(READ_TIMEOUT_MS),
});

export class BookmarkPrivacyError extends Error {
  constructor() {
    super(
      "Couldn't verify owner-only access. Check your bookmark folder's permissions before saving.",
    );
    this.name = "BookmarkPrivacyError";
  }
}

/** One typed resource per bookmark, preserving unrelated RDF on conditional edits. */
export function createBookmarkRepository(options: {
  storage: StorageClient;
  profile: string;
  fetch?: typeof fetch;
  index?: Pick<TypeIndex, "register">;
  /** Use only for a trusted, isolated storage fixture. */
  verifyOwnerOnly?: (url: string) => Promise<boolean>;
  /** Durable settings for server-assigned LWS collection URLs. */
  collectionStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
}): BookmarkRepository {
  const { storage } = options;
  const conventional = new URL("bookmarks/", storage.root).href;
  const collectionKey = JSON.stringify(["solid-bookmark:container", options.profile, storage.root]);
  let container = conventional;
  let ready: Promise<void> | undefined;
  let registration: BookmarkRegistrationStatus = "pending";
  let attempts = 0;
  let registering: Promise<void> | undefined;
  let links: { rel: string; target: string }[] = [];
  /** What the listings read, with the time of writing that the folder gave for each. */
  const known = new Map<string, { record: StoredBookmark | undefined; written: number }>();
  const verify = async (url: string, sweep?: OwnerOnlySweep) => {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const proofStorage: StorageClient = {
      ...storage,
      head: (target, opts) => storage.head(target, { ...opts, signal }),
      read: (target, opts) => storage.read(target, { ...opts, signal }),
    };
    try {
      const owned = options.verifyOwnerOnly
        ? await options.verifyOwnerOnly(url)
        : (
            await checkOwnerOnly({
              storage: proofStorage,
              url,
              ownerWebId: options.profile,
              sweep,
            })
          ).private;
      if (owned) return;
    } catch {
      // A failed verification is a privacy refusal.
    }
    throw new BookmarkPrivacyError();
  };
  const indexStorage: StorageClient = {
    ...storage,
    async create(parent, body, opts) {
      if (body !== null) await verify(parent);
      return storage.create(parent, body, opts);
    },
    async writeRdf(url, dataset, opts) {
      await verify(url);
      return storage.writeRdf(url, dataset, opts);
    },
  };
  const openContainer = async (url: string) => {
    if (url === storage.root || !storage.isWithinStorage(url) || isAuxiliaryResource(url))
      throw new StorageError("invalid-response", { url: storage.root, method: "HEAD" });
    try {
      const head = await storage.head(url, { revalidate: true });
      if (
        head.url !== url ||
        head.kind !== "container" ||
        head.parent !== storage.root ||
        isAuxiliaryResource(url, head)
      )
        throw new StorageError("invalid-response", { url: storage.root, method: "HEAD" });
      return true;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
      return false;
    }
  };
  const openCollection = (): Promise<void> => {
    ready ??= (async () => {
      const settings = storage.protocol === "lws" ? options.collectionStorage : undefined;
      if (container !== conventional && (await openContainer(container))) {
        settings?.setItem(collectionKey, container);
        return;
      }
      const saved = settings?.getItem(collectionKey);
      if (saved && (await openContainer(saved))) {
        container = saved;
        return;
      }
      if (await openContainer(conventional)) {
        container = conventional;
        return;
      }
      if (storage.protocol === "lws" && !settings)
        throw new Error("Bookmark storage needs durable settings for its collection URL.");
      try {
        // Both SDK backends verify the allocated resource's parent, kind and auxiliary status.
        container = (
          await storage.create(storage.root, null, { name: "bookmarks", kind: "container" })
        ).url;
      } catch (error) {
        if (
          !(error instanceof StorageError) ||
          error.code !== "conflict" ||
          !(await openContainer(conventional))
        )
          throw error;
        container = conventional;
      }
      settings?.setItem(collectionKey, container);
    })().catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  };
  /** Joins the attempt under way, or starts one while any is left. Never rejects. */
  const register = (): Promise<void> => {
    if (registering) return registering;
    if (registration === "registered" || attempts >= 2) return Promise.resolve();
    const task = (async () => {
      attempts++;
      try {
        const index =
          options.index ??
          createTypeIndex({
            storage: indexStorage,
            features: storage.features,
            profile: options.profile,
            fetch: options.fetch,
          });
        if (storage.protocol === "solid") await verify(container);
        const hint = await index.register(BOOKMARK_CLASS, { container }, { index: "private" });
        links = [...(hint?.links ?? [])];
        registration = "registered";
      } catch (error) {
        registration = "failed";
        // Never log the URL, server response, credentials or original error message.
        console.warn("Bookmark Type Index registration failed", {
          reason: error instanceof StorageError ? error.code : "unknown",
        });
      }
    })().finally(() => {
      registering = undefined;
    });
    registering = task;
    return task;
  };
  const initialize = async (): Promise<void> => {
    await openCollection();
    await register();
  };
  const read = async (url: string): Promise<StoredBookmark | undefined> => {
    const result = await storage.readRdf(url, readOptions());
    const data = parseBookmark(url, result.dataset);
    return data ? { url, etag: result.etag, data } : undefined;
  };
  return {
    get registration() {
      return registration;
    },
    get registrationSettled() {
      return registering ?? Promise.resolve();
    },
    initialize,
    async list({ onProgress, onlyChanged = false } = {}) {
      await openCollection();
      const started = Date.now();
      // Registration only helps other apps find the folder. On LWS it sends nothing.
      const registered = register();
      if (storage.protocol === "lws") await registered;
      const records: StoredBookmark[] = [];
      const skipped: BookmarkListing["skipped"] = [];
      const found: { url: string; written: number }[] = [];
      for await (const entry of storage.listAll(container, { maxBytes: 4_000_000 }))
        if (entry.kind !== "container")
          found.push({ url: entry.url, written: entry.modified?.getTime() ?? 0 });
      // What was saved last is what a collection opens on.
      found.sort((a, b) => b.written - a.written);
      const seen = new Map(known);
      known.clear();
      const changed = found.filter(({ url, written }) => {
        const before = onlyChanged ? seen.get(url) : undefined;
        if (before?.written !== written) return true;
        known.set(url, before);
        if (before.record) records.push(before.record);
        return false;
      });
      const breathe = createBreather();
      for (let start = 0; start < changed.length; start += READ_CONCURRENCY) {
        const group = changed.slice(start, start + READ_CONCURRENCY);
        const results = await Promise.allSettled(group.map(({ url }) => read(url)));
        for (const [index, result] of results.entries()) {
          const { url, written } = group[index] as (typeof group)[number];
          if (result.status === "fulfilled") {
            const record = result.value;
            if (written && written < started - SETTLED_MS) known.set(url, { record, written });
            if (record) records.push(record);
            continue;
          }
          const reason = result.reason instanceof StorageError ? result.reason.code : "unknown";
          if (reason === "unauthenticated") throw result.reason;
          skipped.push({ url, reason });
          // Later results of this group are dropped too: the listing ends at the refusal.
          if (reason === "rate-limited") return { items: records, skipped };
        }
        onProgress?.(records);
        await breathe();
      }
      return { items: records, skipped };
    },
    async create(data) {
      data = { ...data, url: canonicalUrl(data.url) };
      await initialize();
      await verify(container);
      const created = await storage.create(container, null, { contentType: "text/turtle", links });
      try {
        // Read alongside the check, but write nothing unless the check passes.
        const reading = storage.read(created.url, readOptions());
        reading.catch(() => {});
        await verify(created.url);
        const fresh = await reading;
        if ((await fresh.bytes()).length) throw new Error("The new resource is no longer empty");
        const normalized = { ...data, created: data.created ?? new Date() };
        const graph = buildBookmark(created.url, normalized);
        const projected = parseBookmark(created.url, graph);
        if (!projected) throw new TypeError("Invalid bookmark");
        const body = await storeToTurtle(graph);
        checkSize(body);
        const result = await storage.write(created.url, body, {
          contentType: "text/turtle",
          ifMatch: version(fresh),
        });
        return {
          url: result.url,
          etag: result.etagSource === "response" ? result.etag : null,
          data: projected,
        };
      } catch (error) {
        // A lost response can mean the PUT committed. Delete only a freshly observed empty
        // resource, with an observed validator: never remove saved data or a concurrent edit.
        try {
          const orphan = await storage.read(created.url, readOptions());
          const etag = orphan.etag ?? (created.etagSource === "response" ? created.etag : null);
          if (etag && !(await orphan.bytes()).length)
            await storage.delete(created.url, { ifMatch: etag });
        } catch {
          // Cleanup is best effort and must not replace the original failure.
        }
        throw error;
      }
    },
    async update(record, patch) {
      if (Object.hasOwn(patch, "url")) patch = { ...patch, url: canonicalUrl(patch.url) };
      version(record);
      await initialize();
      // One write's own checks and its read go out together: one after another, a change to
      // thousands of bookmarks took minutes. Nothing is written unless both checks pass.
      const reading = storage.readRdf(record.url, readOptions());
      reading.catch(() => {});
      const sweep = createOwnerOnlySweep();
      await Promise.all([verify(container, sweep), verify(record.url, sweep)]);
      const fresh = await reading;
      if (fresh.etag !== record.etag)
        throw new StorageError("precondition-failed", {
          url: record.url,
          method: "PUT",
          message: "This bookmark changed elsewhere",
        });
      const data = parseBookmark(record.url, fresh.dataset);
      if (!data) throw new Error("This resource is no longer a bookmark");
      const node = new Bookmark(bookmarkSubject(record.url), fresh.dataset, DataFactory);
      for (const key of ["url", "title", "description", "notes", "archived"] as const) {
        if (Object.hasOwn(patch, key)) Object.assign(node, { [key]: patch[key] });
      }
      if (patch.tags) {
        node.tags.clear();
        for (const tag of patch.tags) node.tags.add(tag);
      }
      node.modified = new Date();
      const projected = parseBookmark(record.url, fresh.dataset);
      if (!projected) throw new TypeError("Invalid bookmark");
      // Match the unprefixed Turtle representation used by writeRdf.
      checkSize(await serialize([...fresh.dataset], { format: "text/turtle" }));
      const result = await storage.writeRdf(record.url, fresh.dataset, { ifMatch: version(fresh) });
      return {
        url: result.url,
        etag: result.etagSource === "response" ? result.etag : null,
        data: projected,
      };
    },
    async remove(record) {
      await storage.delete(record.url, { ifMatch: version(record) });
    },
  };
}
