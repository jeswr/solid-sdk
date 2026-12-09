// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import type { AuthEvent, AuthEventType, Identity, LoginHint, PodAuth } from "@jeswr/pod-auth";
import type { AccountManager } from "@jeswr/pod-auth/accounts";
import type {
  ChangeEvent,
  ChangeType,
  NotificationsClient,
  Subscription,
  SubscriptionState,
} from "@jeswr/pod-notifications";
import { CACHE_PROVENANCE_HEADER } from "@jeswr/solid-offline";
import type { StorageDescription } from "@jeswr/storage-capabilities";
import { type PodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage, type MemoryStorageOptions } from "@jeswr/storage-client/memory";
import { createElement, type ReactNode } from "react";
import { defaultAdapters, type SuiteAdapters } from "./react/connection.js";
import { type ProfileData, profileFromDataset } from "./react/profile.js";
import { SuiteSdkProvider, type SuiteSdkProviderProps } from "./react/provider.js";

/** Tests can provide a caller-owned fetch to the real notifier without a network service. */
export { createNotify } from "@jeswr/pod-access/notify";

/** One fictional account of the fake suite. */
export interface FakeAccount {
  webId: string;
  /** Default: the WebID's origin. */
  issuer?: string;
  /** The account's storage root; default the WebID's origin + `/`. */
  storage?: string;
  /** Further storage roots of the account, after `storage`. */
  moreStorages?: string[];
  /** Profile fallbacks when the storage holds no WebID document. */
  name?: string;
  avatarUrl?: string;
}

export interface FakeSuiteOptions {
  protocol?: "solid" | "lws";
  /** Default: one account, `https://alice.example/profile/card#me`. */
  accounts?: FakeAccount[];
  /** WebIDs restored at start-up; default every account. The first is active. */
  signedIn?: string[];
  /** WebIDs whose remembered session expires during start-up restore. */
  expiredOnRestore?: string[];
  /**
   * The WebID remembered as active at the last visit, as pod-auth's `rememberedActive()` reports
   * it after restore; it is the active account when it restores. Default: the manager has no
   * `rememberedActive`, like a manager that predates it.
   */
  rememberedActive?: string;
  /** Options for every account's memory storage (protocol and root are set per account). */
  memory?: Omit<MemoryStorageOptions, "protocol" | "root">;
  /**
   * Override services. The default outbox is solid-offline's real one when `indexedDB` exists
   * (install `fake-indexeddb/auto` in the test to exercise queued writes), otherwise none.
   */
  adapters?: Partial<SuiteAdapters>;
}

export interface FakeAccountManager extends AccountManager {
  /** Expire a live account as pod-auth does: `expired`, then removal and auto-selection. */
  expire(webId: string): Promise<void>;
}

export interface FakeNotifyInit {
  url: string;
  type?: ChangeType;
  actor?: string;
}

/** One request the fake transport saw. */
export interface FakeRequest {
  method: string;
  url: string;
  /** The WebID whose session sent it; null for the anonymous (signed-out) fetch. */
  account: string | null;
  /** Sent through `fetch` (true) or `nonInteractiveFetch` (false). */
  interactive: boolean;
  /** The request headers as sent, lower-cased names. */
  headers: Record<string, string>;
}

/** `fake.Provider` props: the `SuiteSdkProvider` props that do not configure auth. */
export type FakeProviderProps = Pick<
  SuiteSdkProviderProps,
  "children" | "storageUrl" | "idp" | "clientIdDocument" | "selfRegistration"
>;

export interface FakeSuite {
  /** `<SuiteSdkProvider>` wired to the fake manager and adapters. */
  // biome-ignore lint/style/useNamingConvention: a React component is used as <fake.Provider>.
  Provider(props: FakeProviderProps): ReactNode;
  manager: FakeAccountManager;
  adapters: SuiteAdapters;
  /** The memory storage behind an account's storage root (seed data here). */
  storage(webIdOrRoot?: string): StorageClient;
  /**
   * Resources under `prefix` need a sign-in or authorization the session does not have yet:
   * `nonInteractiveFetch` gets 401 there (as pod-auth's does), `fetch` succeeds (as if the user
   * authorized it). `null` clears it.
   */
  requireInteraction(prefix: string | null): void;
  /** Every request now fails as a network error (`false`), or works again (`true`). */
  setOnline(online: boolean): void;
  /**
   * The worker's `X-Solid-Offline-Cache` for requests to `url`; null removes it. Façade reads
   * then report `fromCache`/`stale` exactly as they would behind solid-offline's worker.
   */
  setCacheProvenance(url: string, value: "hit" | "miss" | "stale" | null): void;
  /** Deliver a change to every matching subscription. */
  notify(change: FakeNotifyInit): void;
  /** Close every open subscription from the server side, with `reason`. */
  closeSubscriptions(reason?: string): void;
  /** Topics of the open subscriptions. */
  subscriptions(): string[][];
  /**
   * Requests the fake transport has seen. A signed-in account's request into a storage root that
   * belongs to another fake account is answered 403 (`forbidden`), so a wrong-account access
   * fails the test instead of silently reading the other account's data.
   */
  requests: FakeRequest[];
}

const DEFAULT_ACCOUNT: FakeAccount = { webId: "https://alice.example/profile/card#me" };

function rootOf(account: FakeAccount): string {
  return account.storage ?? `${new URL(account.webId).origin}/`;
}

function storagesOf(account: FakeAccount): string[] {
  return [rootOf(account), ...(account.moreStorages ?? [])];
}

class FakeAuth implements PodAuth {
  readonly #handlers = new Map<AuthEventType, Set<(event: AuthEvent) => void>>();
  identityValue: Identity | null;

  constructor(
    identity: Identity | null,
    readonly fetch: typeof globalThis.fetch,
    readonly nonInteractiveFetch: typeof globalThis.fetch,
  ) {
    this.identityValue = identity;
  }
  fetchFor = () => this.fetch;
  login = async () => {
    throw new Error("Use the fake account manager to sign in");
  };
  restore = async () => this.identityValue;
  identity = async () => this.identityValue;
  remembered = async () => [];
  logout = async () => {};
  retireIfOwnedBy = async () => ({ retired: false as const, reason: "no-grant" as const });
  on(event: AuthEventType, handler: (event: AuthEvent) => void): () => void {
    const handlers = this.#handlers.get(event) ?? new Set();
    this.#handlers.set(event, handlers);
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }
  emit(type: AuthEventType): void {
    for (const handler of [...(this.#handlers.get(type) ?? [])])
      handler({ type, identity: null, timestamp: Date.now() });
  }
}

class FakeSubscription implements Subscription {
  state: SubscriptionState = "live";
  readonly channel = "poll" as const;
  readonly #handlers = {
    change: new Set<unknown>(),
    state: new Set<unknown>(),
    resync: new Set<unknown>(),
  };

  constructor(
    readonly topics: readonly string[],
    readonly recursive: boolean,
    private readonly remove: (subscription: FakeSubscription) => void,
  ) {}

  on(event: "change" | "state" | "resync", handler: unknown): () => void {
    this.#handlers[event].add(handler);
    return () => {
      this.#handlers[event].delete(handler);
    };
  }

  matches(url: string): boolean {
    return this.topics.some(
      (topic) =>
        topic === url ||
        (topic.endsWith("/") &&
          url.startsWith(topic) &&
          (this.recursive || !url.slice(topic.length).replace(/\/$/, "").includes("/"))),
    );
  }

  deliver(change: ChangeEvent): void {
    for (const handler of [...this.#handlers.change]) (handler as (c: ChangeEvent) => void)(change);
  }

  end(reason?: string): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.remove(this);
    for (const handler of [...this.#handlers.state])
      (handler as (s: SubscriptionState, r?: string) => void)("closed", reason);
  }

  async close(): Promise<void> {
    this.end();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<ChangeEvent> {}
}

function storageDescription(storage: StorageClient, owner: string): StorageDescription {
  return {
    protocol: storage.protocol,
    id: storage.root,
    root: storage.root,
    owner,
    descriptionUrl: null,
    services: [],
    capabilities: [],
    sources: ["probe"],
    fetchedAt: 0,
    etag: null,
    maxAgeMs: 3_600_000,
    verificationMethods: [],
  };
}

/** A memory storage whose every call first goes through `transport`, like an HTTP backend. */
function throughTransport(memory: StorageClient, transport: typeof fetch): StorageClient {
  const send = async (method: string, url: string, headers?: RequestInit["headers"]) => {
    // Like storage-client: a URL outside the storage fails `scope` without a request.
    if (!memory.isWithinStorage(url)) return;
    let response: Response;
    try {
      response = await transport(url, { method, ...(headers === undefined ? {} : { headers }) });
    } catch (cause) {
      throw new StorageError("network", { url, method, cause, retryable: true });
    }
    if (response.status === 401)
      throw new StorageError("unauthenticated", { url, method, status: 401 });
    if (response.status === 403) throw new StorageError("forbidden", { url, method, status: 403 });
  };
  // Bytes from another realm (jsdom tests) fail `instanceof Uint8Array`; copy them.
  const local = <T>(body: T): T =>
    ArrayBuffer.isView(body) ? (Uint8Array.from(body as unknown as Uint8Array) as T) : body;
  type Options = { headers?: RequestInit["headers"] } | undefined;
  const headersOf = (options: unknown) => (options as Options)?.headers;
  return {
    protocol: memory.protocol,
    root: memory.root,
    features: memory.features,
    isWithinStorage: (url) => memory.isWithinStorage(url),
    parentOf: (url, opts) => memory.parentOf(url, opts),
    listAll: (container, opts) => memory.listAll(container, opts),
    list: async (container, opts) => {
      await send("GET", container, headersOf(opts));
      return memory.list(container, opts);
    },
    head: async (url, opts) => {
      await send("HEAD", url, headersOf(opts));
      return memory.head(url, opts);
    },
    read: async (url, opts) => {
      await send("GET", url, headersOf(opts));
      return memory.read(url, opts);
    },
    readRdf: async (url, opts) => {
      await send("GET", url);
      return memory.readRdf(url, opts);
    },
    metadata: async (url) => {
      await send("GET", url);
      return memory.metadata(url);
    },
    write: async (url, body, opts) => {
      await send("PUT", url);
      return memory.write(url, local(body), opts);
    },
    writeRdf: async (url, dataset, opts) => {
      await send("PUT", url);
      return memory.writeRdf(url, dataset, opts);
    },
    create: async (container, body, opts) => {
      await send("POST", container);
      return memory.create(container, local(body), opts);
    },
    patch: async (url, patch, opts) => {
      await send("PATCH", url);
      return memory.patch(url, patch, opts);
    },
    move: async (url, destination, opts) => {
      await send("MOVE", url);
      return memory.move(url, destination, opts);
    },
    delete: async (url, opts) => {
      await send("DELETE", url);
      return memory.delete(url, opts);
    },
    setMetadata: async (url, ops, opts) => {
      await send("PATCH", url);
      return memory.setMetadata(url, ops, opts);
    },
  };
}

/**
 * An in-memory suite for app unit tests: fictional accounts with fake auth, one memory storage
 * per account (both protocols), a transport that can go offline, report worker cache provenance
 * and expire, fake notifications, and profiles read from the memory storage.
 */
export function createFakeSuite(options: FakeSuiteOptions = {}): FakeSuite {
  const protocol = options.protocol ?? "solid";
  const configured = options.accounts ?? [DEFAULT_ACCOUNT];
  const memories = new Map<string, StorageClient>(
    configured
      .flatMap(storagesOf)
      .map((root) => [root, createMemoryStorage({ ...options.memory, protocol, root })]),
  );
  const requests: FakeSuite["requests"] = [];
  const provenance = new Map<string, string>();
  let online = true;
  let interactionPrefix: string | null = null;
  let grants = 0;
  let restoredOnce = false;
  const lastActive = options.rememberedActive;
  const ownerOf = (url: string) =>
    configured.find((account) =>
      storagesOf(account).some((root) => memories.get(root)?.isWithinStorage(url) === true),
    )?.webId;
  const transport =
    (account: string | null, interactive: boolean, isExpired: () => boolean): typeof fetch =>
    async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = request === null ? String(input) : request.url;
      const headers = new Headers(init?.headers ?? request?.headers);
      requests.push({
        method: init?.method ?? request?.method ?? "GET",
        url,
        account,
        interactive,
        headers: Object.fromEntries(headers),
      });
      if (isExpired()) throw new Error("Session expired");
      if (!online) throw new TypeError("Failed to fetch");
      const owner = ownerOf(url);
      if (account !== null && owner !== undefined && owner !== account)
        return new Response(null, { status: 403 });
      if (!interactive && interactionPrefix !== null && url.startsWith(interactionPrefix))
        return new Response(null, { status: 401 });
      const value = provenance.get(url);
      return new Response(null, {
        status: 204,
        headers: value === undefined ? {} : { [CACHE_PROVENANCE_HEADER]: value },
      });
    };

  interface Live {
    account: FakeAccount;
    identity: Identity;
    auth: FakeAuth;
    expired: boolean;
  }
  const live = new Map<string, Live>();
  let active: string | null = null;
  const listeners = { change: new Set<() => void>(), expired: new Set<(webId: string) => void>() };
  const emitChange = () => {
    for (const handler of [...listeners.change]) handler();
  };
  const anonymous = new FakeAuth(
    null,
    transport(null, true, () => false),
    transport(null, false, () => false),
  );
  const require = (webId: string) => {
    const entry = live.get(webId);
    if (entry === undefined) throw new Error(`Unknown account ${webId}`);
    return entry;
  };
  const signIn = (account: FakeAccount): Identity => {
    const identity: Identity = {
      grantId: `grant-${++grants}`,
      webId: account.webId,
      issuer: account.issuer ?? new URL(account.webId).origin,
      subject: account.webId,
      clientId: null,
      protocol: protocol === "lws" ? "lws" : "solid-oidc",
      storages: storagesOf(account),
    };
    const entry: Live = {
      account,
      identity,
      expired: false,
      auth: new FakeAuth(
        identity,
        transport(account.webId, true, () => entry.expired),
        transport(account.webId, false, () => entry.expired),
      ),
    };
    live.set(account.webId, entry);
    return { ...identity, storages: [...identity.storages] };
  };
  const drop = (webId: string) => {
    live.delete(webId);
    if (active === webId) active = live.keys().next().value ?? null;
  };

  const manager: FakeAccountManager = {
    accounts: () => [...live.values()].map(({ identity }) => ({ ...identity })),
    active: () => (active === null ? null : { ...require(active).identity }),
    switchTo: async (webId) => {
      require(webId);
      active = webId;
      emitChange();
    },
    add: async (hint?: LoginHint) => {
      const account =
        configured.find((candidate) => candidate.webId === hint?.webId) ??
        configured.find(
          (candidate) =>
            hint?.issuer !== undefined &&
            (candidate.issuer ?? new URL(candidate.webId).origin) === hint.issuer,
        ) ??
        (hint?.webId === undefined && hint?.issuer === undefined
          ? (configured.find((candidate) => !live.has(candidate.webId)) ?? configured[0])
          : undefined);
      if (account === undefined) throw new Error("No fake account matches the sign-in hint");
      const identity = signIn(account);
      active = account.webId;
      emitChange();
      return identity;
    },
    remove: async (webId) => {
      require(webId);
      drop(webId);
      emitChange();
    },
    restoreAll: async () => {
      const restoring = options.signedIn ?? configured.map((account) => account.webId);
      for (const webId of options.expiredOnRestore ?? [])
        for (const handler of [...listeners.expired]) handler(webId);
      for (const webId of restoring) {
        const account = configured.find((candidate) => candidate.webId === webId);
        if (account !== undefined && !options.expiredOnRestore?.includes(webId)) signIn(account);
      }
      active =
        lastActive !== undefined && live.has(lastActive)
          ? lastActive
          : (live.keys().next().value ?? null);
      restoredOnce = true;
      emitChange();
      return manager.accounts();
    },
    ...(lastActive === undefined
      ? {}
      : { rememberedActive: () => (restoredOnce ? lastActive : null) }),
    expire: async (webId) => {
      const entry = require(webId);
      entry.expired = true;
      entry.auth.emit("expired");
      for (const handler of [...listeners.expired]) handler(webId);
      // pod-auth removes the expired session in a later task, then selects another account.
      await Promise.resolve();
      drop(webId);
      emitChange();
    },
    fetchFor: (webId, fetchOptions) =>
      fetchOptions?.interactive === false
        ? require(webId).auth.nonInteractiveFetch
        : require(webId).auth.fetch,
    fetch: (input, init) => (active === null ? anonymous : require(active).auth).fetch(input, init),
    nonInteractiveFetch: (input, init) =>
      (active === null ? anonymous : require(active).auth).nonInteractiveFetch(input, init),
    authFor: (webId) => (webId === null ? anonymous : require(webId).auth),
    on: ((event: "change" | "expired", handler: (value: never) => void) => {
      const set = listeners[event] as Set<(value: never) => void>;
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    }) as AccountManager["on"],
    dispose: () => {
      listeners.change.clear();
      listeners.expired.clear();
    },
  };

  const subscriptions = new Set<FakeSubscription>();
  let events = 0;
  const notifications: NotificationsClient = {
    plan: () => ({ channel: "poll", reason: "fake" }),
    subscribe: async (topics, subscribeOptions = {}) => {
      const subscription = new FakeSubscription(
        [...topics],
        subscribeOptions.depth === "recursive",
        (closed) => subscriptions.delete(closed),
      );
      subscriptions.add(subscription);
      return subscription;
    },
  };

  const memoryFor = (url: string) =>
    [...memories.values()].find((memory) => memory.isWithinStorage(url));

  const adapters: SuiteAdapters = {
    createClient: async ({ storage, fetch }): Promise<PodClient> => {
      const memory = memoryFor(storage);
      if (memory === undefined) throw new Error(`No fake storage at ${storage}`);
      const owner = (
        configured.find((account) => storagesOf(account).includes(memory.root)) as FakeAccount
      ).webId;
      return {
        storage: throughTransport(memory, fetch),
        description: storageDescription(memory, owner),
        features: memory.features,
      };
    },
    createOutbox: defaultAdapters.createOutbox,
    createNotifications: () => notifications,
    createLocalSearch: () => null,
    readProfile: async (webId): Promise<ProfileData> => {
      const account = configured.find((candidate) => candidate.webId === webId);
      const fallback: ProfileData = {
        ...(account?.name === undefined ? {} : { displayName: account.name }),
        ...(account?.avatarUrl === undefined ? {} : { avatarUrl: account.avatarUrl }),
      };
      const document = new URL(webId);
      document.hash = "";
      const memory = memoryFor(document.href);
      if (memory === undefined) return fallback;
      try {
        const { dataset } = await memory.readRdf(document.href);
        return { ...fallback, ...profileFromDataset(webId, dataset) };
      } catch (error) {
        if (error instanceof StorageError && error.code === "not-found") return fallback;
        throw error;
      }
    },
    ...options.adapters,
  };

  return {
    Provider: ({ children, ...props }) =>
      createElement(SuiteSdkProvider, { ...props, manager, adapters }, children),
    manager,
    adapters,
    storage: (webIdOrRoot) =>
      (memories.get(webIdOrRoot as string) ??
        memories.get(
          rootOf(
            configured.find((candidate) => candidate.webId === webIdOrRoot) ??
              (configured[0] as FakeAccount),
          ),
        )) as StorageClient,
    requireInteraction: (prefix) => {
      interactionPrefix = prefix;
    },
    setOnline: (value) => {
      online = value;
      if (value && typeof window !== "undefined") window.dispatchEvent(new Event("online"));
    },
    setCacheProvenance: (url, value) => {
      if (value === null) provenance.delete(url);
      else provenance.set(url, value);
    },
    notify: ({ url, type = "Update", actor }) => {
      const change: ChangeEvent = {
        type,
        object: url,
        objectKind: url.endsWith("/") ? "container" : "resource",
        published: new Date(),
        id: `urn:fake:event:${++events}`,
        via: "poll",
        raw: null,
        ...(actor === undefined ? {} : { actor }),
      };
      for (const subscription of [...subscriptions])
        if (subscription.matches(url)) subscription.deliver(change);
    },
    closeSubscriptions: (reason) => {
      for (const subscription of [...subscriptions]) subscription.end(reason);
    },
    subscriptions: () => [...subscriptions].map((subscription) => [...subscription.topics]),
    requests,
  };
}
