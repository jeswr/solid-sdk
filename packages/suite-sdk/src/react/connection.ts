// AUTHORED-BY Claude Opus 5.5
import type { NotificationsClient } from "@jeswr/pod-notifications";
import { createNotifications } from "@jeswr/pod-notifications";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import { createOutbox, type Outbox, withOutbox } from "@jeswr/solid-offline/outbox";
import type { DescriptionCache, Features } from "@jeswr/storage-capabilities";
import {
  createPodClient,
  type PodClient,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { SessionEndedError } from "../errors.js";
import { createSearch } from "../search/client.js";
import type { Search, SearchClient } from "../search/types.js";
import { type ProfileData, readProfile } from "./profile.js";
import { ProvenanceTracker } from "./provenance.js";

/**
 * Seams the provider builds each account's services through. Every default is the real SDK
 * package; `@jeswr/suite-sdk/testing` swaps them for in-memory fakes.
 */
export interface SuiteAdapters {
  /** Discover the storage and build its client. Default: storage-client `createPodClient`. */
  createClient(options: {
    storage: string;
    fetch: typeof fetch;
    capabilities: DescriptionCache;
    signal: AbortSignal;
  }): Promise<PodClient>;
  /**
   * The outbox for one (WebID, storage) pair, or null to send every write directly. Default:
   * solid-offline `createOutbox` with a namespace derived from the storage root, so one
   * storage's queued writes are never replayed against another; null without IndexedDB.
   */
  createOutbox(options: { webId: string; storage: string }): Outbox | null;
  /** Default: pod-notifications `createNotifications` over the account's fetch and storage. */
  createNotifications(options: {
    fetch: typeof fetch;
    storage: StorageClient;
  }): NotificationsClient;
  /**
   * The local search used when the storage has no server search, or null to search nothing.
   * The caller owns the index (see `./search`). Default: null.
   */
  createLocalSearch(options: {
    webId: string;
    storage: StorageClient;
  }): Pick<SearchClient, "search"> | null;
  /** Read a WebID profile. Default: fetch-rdf over the session fetch. */
  readProfile(
    webId: string,
    options: { fetch: typeof fetch; signal?: AbortSignal },
  ): Promise<ProfileData>;
}

function hash(text: string, seed: number): string {
  let value = seed;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(16).padStart(8, "0");
}

/** The outbox namespace for one storage root: `suite.<64-bit hash>`. */
export function outboxNamespace(storage: string): string {
  return `suite.${hash(storage, 0x811c9dc5)}${hash(storage, 0x050c5d1f)}`;
}

export const defaultAdapters: SuiteAdapters = {
  createClient: (options) => createPodClient(options),
  createOutbox: ({ webId, storage }) =>
    typeof indexedDB === "undefined"
      ? null
      : createOutbox({ webId, namespace: outboxNamespace(storage) }),
  createNotifications: ({ fetch, storage }) => createNotifications({ fetch, storage }),
  createLocalSearch: () => null,
  readProfile,
};

const searchNothing: Pick<SearchClient, "search"> = {
  search: async (_query, options) => {
    options?.signal?.throwIfAborted();
    return { source: "local", results: [] };
  },
};

/** What the React layer renders from a connection. */
export interface ConnectionSnapshot {
  status: "connecting" | "ready" | "error";
  client?: PodClient;
  features?: Features;
  error?: unknown;
  /** A `refresh()` is resolving; `features` still holds the previous snapshot. */
  refreshing: boolean;
  /** How many times a failed connection was retried; resource hooks read again on change. */
  attempt: number;
  outbox: Outbox | null;
  hasInbox: boolean;
}

export interface ConnectionInit {
  webId: string;
  storage: string;
  /** The account's interactive fetch, for discovery and calls the app makes (`useStorage`). */
  fetch: typeof fetch;
  /**
   * The account's `nonInteractiveFetch`, for work the user did not start: discovery, reads on
   * render, search, outbox replay, notifications and the type index (review L1). Default: `fetch`.
   */
  background?: typeof fetch;
  adapters: SuiteAdapters;
  cache: DescriptionCache;
  profile(webId: string): Promise<ProfileData>;
}

/** The session is unavailable (signed out, expired, restore ended without one): sign in. */
export function closedError(url: string): StorageError {
  return new StorageError("unauthenticated", {
    url,
    method: "GET",
    message: "No account session is available for this call",
  });
}

/** One account's storage: client, outbox, notifications, search and type index. */
export class Connection {
  readonly provenance = new ProvenanceTracker();
  readonly fetch: typeof fetch;
  /** The wrapped non-interactive fetch (never starts a sign-in). */
  readonly background: typeof fetch;
  readonly #init: ConnectionInit;
  readonly #lifetime = new AbortController();
  readonly #listeners = new Set<() => void>();
  #snapshot: ConnectionSnapshot = {
    status: "connecting",
    refreshing: false,
    attempt: 0,
    outbox: null,
    hasInbox: false,
  };
  #ready: Promise<PodClient>;
  #queueing: StorageClient | null = null;
  #services = new WeakMap<
    PodClient,
    {
      background?: PodClient;
      notifications?: NotificationsClient;
      search?: SearchClient;
      typeIndex?: TypeIndex;
    }
  >();
  #refreshing: Promise<void> | null = null;

  constructor(init: ConnectionInit) {
    this.#init = init;
    const signal = this.#lifetime.signal;
    const guarded =
      (transport: typeof fetch): typeof fetch =>
      (input, requestInit) => {
        // Defence in depth: a paged read still running at sign-out never sends another request.
        if (signal.aborted) return Promise.reject(new SessionEndedError(init.storage));
        return transport(input, requestInit);
      };
    this.fetch = this.provenance.wrap(guarded(init.fetch));
    this.background = this.provenance.wrap(guarded(init.background ?? init.fetch));
    this.#ready = this.#connect();
    this.#ready.catch(() => undefined);
  }

  get closed(): boolean {
    return this.#lifetime.signal.aborted;
  }
  snapshot = (): ConnectionSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(next: Partial<ConnectionSnapshot>): void {
    if (this.closed) return;
    this.#snapshot = { ...this.#snapshot, ...next };
    for (const listener of [...this.#listeners]) listener();
  }

  #assertOpen(): void {
    if (this.closed) throw new SessionEndedError(this.#init.storage);
  }

  async #discover(fetch: typeof globalThis.fetch): Promise<PodClient> {
    const client = await this.#init.adapters.createClient({
      storage: this.#init.storage,
      fetch,
      capabilities: this.#init.cache,
      signal: this.#lifetime.signal,
    });
    this.#assertOpen();
    return client;
  }

  /**
   * Discovery runs on mount (and on refresh) without a user gesture, so it goes over the
   * non-interactive fetch, once. The interactive client is built from that discovery's own
   * responses: while it is being built its transport replays them (falling back to the
   * non-interactive fetch for anything not seen), and only once built does it switch to the
   * interactive fetch. No request reaches the interactive fetch before the app's first call,
   * whatever the description cache holds (review N1).
   */
  async #discoverBoth(): Promise<PodClient> {
    const recorded = new Map<string, Response>();
    let phase: "discover" | "build" | "done" = "discover";
    const key = (input: RequestInfo | URL, init: RequestInit | undefined) => {
      const request = input instanceof Request ? input : null;
      const url = request === null ? String(input) : request.url;
      return `${init?.method ?? request?.method ?? "GET"} ${url}`;
    };
    const background: typeof fetch = async (input, init) => {
      if (phase !== "discover") return this.background(input, init);
      const response = await this.background(input, init);
      recorded.set(key(input, init), response.clone());
      return response;
    };
    const interactive: typeof fetch = (input, init) => {
      if (phase === "done") return this.fetch(input, init);
      const replay = recorded.get(key(input, init));
      return replay === undefined ? this.background(input, init) : Promise.resolve(replay.clone());
    };
    try {
      const backgroundClient = await this.#discover(background);
      phase = "build";
      const client = await this.#discover(interactive);
      this.#service(client).background = backgroundClient;
      return client;
    } finally {
      phase = "done";
      recorded.clear();
    }
  }

  /** The same storage over the non-interactive fetch (set by `#discoverBoth`). */
  #background(client: PodClient): PodClient {
    return this.#service(client).background as PodClient;
  }

  async #connect(): Promise<PodClient> {
    try {
      const client = await this.#discoverBoth();
      const outbox = this.#init.adapters.createOutbox({
        webId: this.#init.webId,
        storage: client.storage.root,
      });
      this.#queueing = outbox ? withOutbox(client.storage, outbox) : null;
      this.#set({ status: "ready", client, features: client.features, error: undefined, outbox });
      if (outbox) this.#startReplay(outbox);
      if (client.storage.protocol === "solid") void this.#detectInbox();
      return client;
    } catch (error) {
      this.#set({ status: "error", error });
      throw error;
    }
  }

  async #detectInbox(): Promise<void> {
    try {
      const profile = await this.#init.profile(this.#init.webId);
      this.#set({ hasInbox: profile.inbox !== undefined });
    } catch {
      // No readable profile: inbox (LDN) access requests stay unavailable (fail closed).
    }
  }

  #startReplay(outbox: Outbox): void {
    const signal = this.#lifetime.signal;
    const replay = () => {
      if (signal.aborted) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const client = this.#snapshot.client as PodClient;
      // Replay is never something the user just asked for: it must not start a sign-in.
      // Failures stay on the queued items (status 'failed'); the outbox reports them.
      void outbox.replay(this.#background(client).storage, { signal }).catch(() => undefined);
    };
    void outbox.ready.then(replay, () => undefined);
    // Connections exist only in the browser (they are created in effects). Removed on close;
    // an AbortSignal listener option is not portable across DOM implementations.
    window.addEventListener("online", replay);
    signal.addEventListener("abort", () => window.removeEventListener("online", replay));
  }

  /** The current client, after discovery. Rejects `unauthenticated` once closed. */
  async client(): Promise<PodClient> {
    this.#assertOpen();
    const client = await this.#ready;
    this.#assertOpen();
    return client;
  }

  /**
   * The current client over the non-interactive fetch, for reads the app did not ask for with a
   * gesture (`useResource`, `useContainer`, `useSearch`). A read that would need a sign-in gets
   * the server's 401 (`unauthenticated`, `classifyError` → `reauth`) instead of a popup.
   */
  async backgroundClient(): Promise<PodClient> {
    return this.#background(await this.client());
  }

  /** The write client: queueing through the outbox unless the call must be online. */
  async writer(requiresOnline: boolean): Promise<{ client: StorageClient; queueing: boolean }> {
    const client = await this.client();
    return requiresOnline || this.#queueing === null
      ? { client: client.storage, queueing: false }
      : { client: this.#queueing, queueing: true };
  }

  #service(client: PodClient) {
    let services = this.#services.get(client);
    if (services === undefined) {
      services = {};
      this.#services.set(client, services);
    }
    return services;
  }

  /** Notifications over the non-interactive fetch (subscribing and polling are background). */
  async notifications(): Promise<NotificationsClient> {
    const client = await this.client();
    const background = this.#background(client);
    const services = this.#service(client);
    services.notifications ??= this.#init.adapters.createNotifications({
      fetch: this.background,
      storage: background.storage,
    });
    return services.notifications;
  }

  /** Search runs from an effect (debounced typing), so over the non-interactive fetch. */
  search: Search = async (query, options) => {
    const client = await this.client();
    const background = this.#background(client);
    const services = this.#service(client);
    services.search ??= createSearch({
      capabilities: background.storage,
      fetch: this.background,
      local:
        this.#init.adapters.createLocalSearch({
          webId: this.#init.webId,
          storage: background.storage,
        }) ?? searchNothing,
    });
    return services.search.search(query, options);
  };

  /** The type index over the non-interactive fetch. */
  async typeIndex(): Promise<TypeIndex> {
    const client = await this.client();
    const background = this.#background(client);
    const services = this.#service(client);
    services.typeIndex ??= createTypeIndex({
      storage: background.storage,
      features: client.features,
      profile: this.#init.webId,
      fetch: this.background,
    });
    return services.typeIndex;
  }

  /**
   * Re-resolve the storage's capabilities in place (A-5: `cache.delete` + resolve). Data,
   * outbox and subscribers are kept; `features` keeps the previous snapshot until the new one
   * is ready. A failed connection is retried instead.
   */
  refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    const current = this.#snapshot.client;
    if (current === undefined) {
      if (this.#snapshot.status === "error") {
        this.#set({ status: "connecting", error: undefined, attempt: this.#snapshot.attempt + 1 });
        // The rejection is handled by the chain returned below.
        this.#ready = this.#connect();
      }
      return this.#ready.then(
        () => undefined,
        () => undefined,
      );
    }
    this.#refreshing ??= (async () => {
      this.#set({ refreshing: true });
      try {
        await this.#init.cache.delete(current.description.id);
        const next = await this.#discoverBoth();
        const outbox = this.#snapshot.outbox;
        this.#queueing = outbox ? withOutbox(next.storage, outbox) : null;
        this.#ready = Promise.resolve(next);
        this.#set({ client: next, features: next.features, error: undefined, refreshing: false });
      } catch (error) {
        this.#set({ error, refreshing: false });
      } finally {
        this.#refreshing = null;
      }
    })();
    return this.#refreshing;
  }

  close(): void {
    if (this.closed) return;
    this.#lifetime.abort(new SessionEndedError(this.#init.storage));
    this.#listeners.clear();
    this.#snapshot.outbox?.close();
  }
}

interface Waiter {
  resolve(connection: Connection): void;
  reject(error: unknown): void;
}

/**
 * Where a façade finds its connection. A slot belongs to one account session (one mounted
 * provider subtree); calls made before the connection exists wait for it. While unavailable
 * (signed out, expired, no storage) or once closed, calls reject `unauthenticated`, or are handed
 * to `fallback` (the start-up restore gate) while that is still open.
 */
export class Slot {
  #connection: Connection | null = null;
  #waiters: Waiter[] = [];
  #closed = false;
  #ended = true;
  #available = true;
  #mounted = 0;

  constructor(
    readonly url: string,
    private readonly fallback: Slot | null = null,
  ) {}

  get current(): Connection | null {
    return this.#connection;
  }
  get closed(): boolean {
    return this.#closed;
  }

  #refuse(): Promise<Connection> {
    return this.fallback !== null && !this.fallback.closed
      ? this.fallback.get()
      : Promise.reject(
          this.#closed && this.#ended ? new SessionEndedError(this.url) : closedError(this.url),
        );
  }

  get(): Promise<Connection> {
    if (this.#connection !== null) return Promise.resolve(this.#connection);
    if (this.#closed || !this.#available) return this.#refuse();
    return new Promise((resolve, reject) => {
      this.#waiters.push({ resolve, reject });
    });
  }

  attach(connection: Connection): void {
    if (this.#closed) return;
    this.#connection = connection;
    for (const waiter of this.#waiters.splice(0)) waiter.resolve(connection);
  }

  detach(connection: Connection): void {
    if (this.#connection === connection) this.#connection = null;
  }

  #flush(): void {
    for (const waiter of this.#waiters.splice(0))
      this.#refuse().then(waiter.resolve, waiter.reject);
  }

  /** Unavailable slots refuse calls instead of queueing them until a connection attaches. */
  setAvailable(available: boolean): void {
    this.#available = available;
    if (!available) this.#flush();
  }

  /**
   * `ended` (default): the session this slot served is over (switch, sign-out, unmount), and
   * calls reject `SessionEndedError`. `false`: there never was one to serve (start-up restore
   * ended signed out or expired), and calls reject a plain `unauthenticated` (sign in).
   */
  close(ended = true): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#ended = ended;
    this.#connection = null;
    this.#flush();
  }

  /** Count a mount; the returned release closes the slot unless it is remounted first. */
  retain(): () => void {
    this.#mounted++;
    return () => {
      this.#mounted--;
      // StrictMode replays effects synchronously; only a real unmount leaves the count at zero.
      setTimeout(() => {
        if (this.#mounted === 0) this.close();
      }, 0);
    };
  }
}
