// AUTHORED-BY Claude Fable 5.2
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { createNotifications, type NotificationsClient } from "@jeswr/pod-notifications";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import type { LocalIndex, QuadSource } from "@jeswr/rdf-engine";
import { cacheProvenance } from "@jeswr/solid-offline";
import {
  createOutbox,
  type Outbox,
  type QueueingStorageClient,
  type QueueingWriteResult,
  withOutbox,
} from "@jeswr/solid-offline/outbox";
import type { DescriptionCache, Features } from "@jeswr/storage-capabilities";
import {
  type CreateOptions,
  createPodClient,
  type Entry,
  type PodClientOptions,
  type StorageClient,
  StorageError,
  type WriteOptions,
} from "@jeswr/storage-client";
import { createPreferences, type PreferencesHook } from "../preferences/index.js";
import { createLocalSearch, createSearch } from "../search/client.js";
import { createSearchFeeder } from "../search/feed.js";
import type { SearchClient } from "../search/types.js";

/** How the offline worker served a read: fresh from the network, or from its cache. */
export type Provenance = "hit" | "miss" | "stale";

/** Display fields of a WebID profile. */
export interface Profile {
  displayName?: string;
  avatarUrl?: string;
}

/** The parts of a `PodClient` the facade uses. `createPodClient`'s result satisfies it. */
export interface SuiteClient {
  storage: StorageClient;
  features: Features;
  /** The storage id, needed only so `useCapabilities().refresh()` can drop the cached description. */
  description?: { id: string };
}

/**
 * Replaceable construction seams. Every one defaults to the real SDK package; tests and the
 * `./testing` fake provider replace them. Read at connection time, so inline objects are fine.
 */
export interface SuiteSdkAdapters {
  /** Default: `createPodClient` from `@jeswr/storage-client`. Use the supplied `fetch`. */
  createClient?(options: PodClientOptions): Promise<SuiteClient>;
  /** Default: `createOutbox({ webId })` when IndexedDB exists, otherwise no offline queue. */
  createOutbox?(webId: string): Outbox | null;
  /** Default: `createNotifications` from `@jeswr/pod-notifications`. */
  createNotifications?(deps: { fetch: typeof fetch; storage: StorageClient }): NotificationsClient;
  /** A caller-owned local search index for this account and storage. Default: none. */
  localIndex?(account: { webId: string; root: string }): LocalIndex | null;
  /** Default: fetch-rdf with the session fetch and `@solid/object`'s `Agent`. */
  readProfile?(webId: string, options: { fetch: typeof fetch }): Promise<Profile>;
}

const noop = () => {};
const RANK: Record<Provenance, number> = { miss: 0, hit: 1, stale: 2 };

function href(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/** Remembers the `X-Solid-Offline-Cache` value of recent GET responses, by request URL. */
export interface ProvenanceTracker {
  wrap(fetch: typeof globalThis.fetch): typeof globalThis.fetch;
  /** A marker to pass to `since`, taken before starting a read. */
  mark(): number;
  /** The least fresh provenance seen for these URLs since the marker, or null without a header. */
  since(mark: number, urls: readonly string[]): Provenance | null;
}

export function createProvenanceTracker(limit = 512): ProvenanceTracker {
  const seen = new Map<string, { sequence: number; value: Provenance }>();
  let sequence = 0;
  return {
    wrap: (fetch) => async (input, init) => {
      const response = await fetch(input, init);
      const request = input instanceof Request ? input : undefined;
      const method = init?.method ?? request?.method ?? "GET";
      const value = cacheProvenance(response);
      if (value !== null && method.toUpperCase() === "GET") {
        const url = href(request ? request.url : String(input));
        seen.delete(url);
        seen.set(url, { sequence: ++sequence, value });
        if (seen.size > limit) seen.delete(seen.keys().next().value as string);
      }
      return response;
    },
    mark: () => sequence,
    since(mark, urls) {
      let worst: Provenance | null = null;
      for (const url of urls) {
        const entry = seen.get(href(url));
        if (entry && entry.sequence > mark && (worst === null || RANK[entry.value] > RANK[worst]))
          worst = entry.value;
      }
      return worst;
    },
  };
}

/** Everything bound to one account and one storage, once discovery has finished. */
export interface Connected {
  webId: string;
  /** The account's own bounded fetch, without provenance tracking. */
  fetch: typeof fetch;
  storage: StorageClient;
  /** The same client with the offline queue attached, when an outbox exists. */
  queue: QueueingStorageClient | null;
  features: Features;
  storageId: string | null;
  provenance: ProvenanceTracker;
  feeder: ReturnType<typeof createSearchFeeder> | null;
  search: SearchClient;
  notifications(): NotificationsClient;
  typeIndex(): TypeIndex;
  preferences(): PreferencesHook;
}

export interface Connection {
  readonly webId: string;
  readonly storageUrl: string;
  /** Start discovery. Idempotent until `close`; a closed connection can be opened again. */
  open(): { outbox: Outbox | null; ready: Promise<Connected> };
  /** Abort discovery and replay, release the outbox and dispose session-scoped stores. */
  close(): void;
  /** The connected state, for an operation named in errors. Rejects when not open. */
  ready(method: string, url?: string): Promise<Connected>;
}

export interface ConnectionOptions {
  webId: string;
  storageUrl: string;
  fetch: typeof fetch;
  cache: DescriptionCache;
  adapters(): SuiteSdkAdapters;
  /** Distinguishes a connection rebuilt by `refresh()` from its predecessor. */
  generation: number;
}

/** The error every facade operation rejects with when no account and storage are active. */
export function noSession(method: string, url: string): StorageError {
  return new StorageError("unauthenticated", {
    method,
    url,
    message: "No active storage session",
  });
}

function defaultOutbox(webId: string): Outbox | null {
  return typeof indexedDB === "undefined" ? null : createOutbox({ webId });
}

function lazy<T>(create: () => T): () => T {
  let value: { current: T } | undefined;
  return () => {
    value ??= { current: create() };
    return value.current;
  };
}

async function connect(
  { webId, storageUrl, fetch, cache, adapters }: ConnectionOptions,
  outbox: Outbox | null,
  signal: AbortSignal,
): Promise<Connected> {
  const seams = adapters();
  const provenance = createProvenanceTracker();
  const pod = await (seams.createClient ?? createPodClient)({
    fetch: provenance.wrap(fetch),
    storage: storageUrl,
    capabilities: cache,
    signal,
  });
  signal.throwIfAborted();
  const { storage, features } = pod;
  const index = seams.localIndex?.({ webId, root: storage.root }) ?? null;
  const local = index
    ? createLocalSearch(index)
    : {
        search: async () => {
          throw new StorageError("unsupported", {
            method: "SEARCH",
            url: storage.root,
            feature: "serverSearch",
            message: "This storage has no search service and no local index is configured",
          });
        },
      };
  if (outbox) {
    // Unsent writes belong to this account: replay them only while its session is connected.
    const replay = () => {
      if (navigator.onLine !== false) void outbox.replay(storage, { signal }).catch(noop);
    };
    addEventListener("online", replay, { signal });
    replay();
  }
  const typeIndex = lazy(() => createTypeIndex({ storage, features, profile: webId, fetch }));
  const preferences = lazy(() => {
    const store = createPreferences({ storage, typeIndex: typeIndex(), webId });
    signal.addEventListener("abort", () => store.dispose(), { once: true });
    return store;
  });
  return {
    webId,
    fetch,
    storage,
    queue: outbox ? withOutbox(storage, outbox) : null,
    features,
    storageId: pod.description?.id ?? null,
    provenance,
    feeder: index ? createSearchFeeder(index) : null,
    search: createSearch({ capabilities: storage, fetch, local }),
    notifications: lazy(() =>
      (seams.createNotifications ?? createNotifications)({ fetch, storage }),
    ),
    typeIndex,
    preferences,
  };
}

export function createConnection(options: ConnectionOptions): Connection {
  let current: {
    abort: AbortController;
    outbox: Outbox | null;
    ready: Promise<Connected>;
  } | null = null;
  return {
    webId: options.webId,
    storageUrl: options.storageUrl,
    open() {
      if (!current) {
        const abort = new AbortController();
        const outbox = (options.adapters().createOutbox ?? defaultOutbox)(options.webId);
        const ready = connect(options, outbox, abort.signal);
        // Callers observe the rejection through `ready`; this only prevents an unhandled one.
        ready.catch(noop);
        current = { abort, outbox, ready };
      }
      return current;
    },
    close() {
      if (!current) return;
      current.abort.abort();
      current.outbox?.close();
      current = null;
    },
    async ready(method, url = options.storageUrl) {
      // Child effects run before the provider's: let the commit that opens the connection finish.
      await null;
      if (!current) throw noSession(method, url);
      return current.ready;
    },
  };
}

/** Options added by the facade to queueable writes. */
export interface OnlineOption {
  /**
   * Send now or fail. Omit it and the write is queued in the account's outbox when the
   * storage cannot be reached. Use it for share changes, registration and purges.
   */
  requiresOnline?: boolean;
}

type Client = StorageClient;
type RdfOptions = Parameters<Client["writeRdf"]>[2];
type DeleteOptions = NonNullable<Parameters<Client["delete"]>[1]>;

/**
 * The active account's storage. Operations wait for discovery, and reject with
 * `StorageError('unauthenticated')` when no account is signed in or the session was replaced.
 */
export interface SuiteStorage {
  list(...args: Parameters<Client["list"]>): ReturnType<Client["list"]>;
  /** Every page of a listing, collected. A complete listing also feeds the local search index. */
  listAll(...args: Parameters<Client["listAll"]>): Promise<Entry[]>;
  head(...args: Parameters<Client["head"]>): ReturnType<Client["head"]>;
  read(...args: Parameters<Client["read"]>): ReturnType<Client["read"]>;
  /** Parsed RDF, also fed to the local search index when one is configured. */
  readRdf(...args: Parameters<Client["readRdf"]>): ReturnType<Client["readRdf"]>;
  write(
    url: string,
    body: Parameters<Client["write"]>[1],
    opts: WriteOptions & OnlineOption,
  ): Promise<QueueingWriteResult>;
  writeRdf(
    url: string,
    dataset: Parameters<Client["writeRdf"]>[1],
    opts: RdfOptions & OnlineOption,
  ): Promise<QueueingWriteResult>;
  create(
    container: string,
    body: Parameters<Client["create"]>[1],
    opts?: CreateOptions & OnlineOption,
  ): Promise<QueueingWriteResult>;
  delete(url: string, opts?: DeleteOptions & OnlineOption): Promise<void>;
  patch(...args: Parameters<Client["patch"]>): ReturnType<Client["patch"]>;
  move(...args: Parameters<Client["move"]>): ReturnType<Client["move"]>;
  metadata(...args: Parameters<Client["metadata"]>): ReturnType<Client["metadata"]>;
  setMetadata(...args: Parameters<Client["setMetadata"]>): ReturnType<Client["setMetadata"]>;
  parentOf(...args: Parameters<Client["parentOf"]>): ReturnType<Client["parentOf"]>;
}

/** Queue by default: only `requiresOnline` or a missing outbox sends without the queue. */
function queued<T extends OnlineOption>(
  connected: Connected,
  options: T,
): { client: QueueingStorageClient; opts: Omit<T, "requiresOnline"> & { offline?: "queue" } } {
  const { requiresOnline, ...opts } = options;
  return connected.queue && requiresOnline !== true
    ? { client: connected.queue, opts: { ...opts, offline: "queue" } }
    : { client: connected.queue ?? connected.storage, opts };
}

export function createSuiteStorage(connection: Connection | null): SuiteStorage {
  const use = (method: string, url: string): Promise<Connected> =>
    connection ? connection.ready(method, url) : Promise.reject(noSession(method, url));
  return {
    list: async (url, opts) => (await use("GET", url)).storage.list(url, opts),
    async listAll(url, opts) {
      const connected = await use("GET", url);
      const entries: Entry[] = [];
      for await (const entry of connected.storage.listAll(url, opts)) entries.push(entry);
      if (connected.feeder) void connected.feeder.container(url, entries).catch(noop);
      return entries;
    },
    head: async (url, opts) => (await use("HEAD", url)).storage.head(url, opts),
    read: async (url, opts) => (await use("GET", url)).storage.read(url, opts),
    async readRdf(url, opts) {
      const connected = await use("GET", url);
      const result = await connected.storage.readRdf(url, opts);
      if (connected.feeder && result.notModified !== true)
        void connected.feeder.resource(result.url, dataset(result.dataset)).catch(noop);
      return result;
    },
    async write(url, body, options) {
      const { client, opts } = queued(await use("PUT", url), options);
      return client.write(url, body, opts);
    },
    async writeRdf(url, quads, options) {
      const { client, opts } = queued(await use("PUT", url), options);
      return client.writeRdf(url, quads, opts);
    },
    async create(container, body, options = {}) {
      const { client, opts } = queued(await use("POST", container), options);
      return client.create(container, body, opts);
    },
    async delete(url, options = {}) {
      const { client, opts } = queued(await use("DELETE", url), options);
      return client.delete(url, opts);
    },
    patch: async (url, patch, opts) => (await use("PATCH", url)).storage.patch(url, patch, opts),
    move: async (url, destination, opts) =>
      (await use("MOVE", url)).storage.move(url, destination, opts),
    metadata: async (url) => (await use("GET", url)).storage.metadata(url),
    setMetadata: async (url, ops, opts) =>
      (await use("PATCH", url)).storage.setMetadata(url, ops, opts),
    parentOf: async (url) => (await use("HEAD", url)).storage.parentOf(url),
  };
}

function dataset(value: DatasetCore): QuadSource {
  return value as unknown as QuadSource;
}
