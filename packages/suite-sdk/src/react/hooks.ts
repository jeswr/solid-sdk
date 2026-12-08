// AUTHORED-BY Claude Opus 5.5
"use client";

import type { ChangeEvent, Subscription } from "@jeswr/pod-notifications";
import type { FoundRegistration, TypeIndex } from "@jeswr/pod-type-index";
import type { OutboxGuard, QueueingWriteResult } from "@jeswr/solid-offline/outbox";
import type { Features } from "@jeswr/storage-capabilities";
import type {
  Body,
  CreateOptions,
  Entry,
  ListingOptions,
  Metadata,
  Page,
  PageCursor,
  PodClient,
  RdfReadResult,
  ReadResult,
  StorageClient,
  WriteOptions,
  WriteResult,
} from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { classifyError, type ErrorCategory } from "../errors.js";
import { deriveSuiteCaps, type SuiteCaps } from "../suite-caps.js";
import type { Connection, Slot } from "./connection.js";
import {
  type ClientIdInfo,
  type Session,
  useConnectionSnapshot,
  useConnectionValue,
  useServices,
  useShell,
} from "./context.js";
import { type Provenance, READ_TAG_HEADER } from "./provenance.js";

/** The active account's session (A-1/A-3). */
export function useSession(): Session {
  return useConnectionValue().session;
}

export interface UseCapabilitiesResult {
  /** Undefined until the storage's features are known (fail closed: gate on `=== true`). */
  caps?: SuiteCaps;
  features?: Features;
  loading: boolean;
  error?: unknown;
  /** Re-resolve in place; the previous `caps` stay until the new ones are ready. */
  refresh(): void;
}

/** `deriveSuiteCaps` over the active storage's features (A-5/A-6). */
export function useCapabilities(): UseCapabilitiesResult {
  const { connection, session, storageError } = useConnectionValue();
  const { selfRegistration } = useShell();
  const snapshot = useConnectionSnapshot(connection);
  const { features, hasInbox } = snapshot;
  const caps = useMemo(
    () =>
      features === undefined
        ? undefined
        : deriveSuiteCaps(features, { hasInbox, selfRegistration }),
    [features, hasInbox, selfRegistration],
  );
  const loading =
    session.status === "restoring" ||
    (session.status === "signed-in" &&
      storageError === undefined &&
      (connection === null || snapshot.status === "connecting" || snapshot.refreshing));
  return useMemo(
    () => ({
      caps,
      features,
      loading,
      error: storageError ?? snapshot.error,
      refresh: () => void connection?.refresh(),
    }),
    [caps, features, loading, storageError, snapshot.error, connection],
  );
}

/** Façade-only write options (A-14): queue offline unless the call must reach the server. */
export interface SuiteQueueOptions {
  /** Send directly and fail offline (share changes, registration, purge). */
  requiresOnline?: boolean;
  guard?: OutboxGuard;
}

type RdfWriteOptions = Parameters<StorageClient["writeRdf"]>[2];

/**
 * The active account's storage (A-7..A-10). Stable for the account session: calls made while
 * the session is restoring or connecting wait for the connection; calls on a facade whose
 * session ended reject `unauthenticated` and never reach another account. `write`, `writeRdf`,
 * `create` and `delete` default to `offline: 'queue'` when an outbox exists; `patch`, `move` and
 * `setMetadata` are never queued (solid-offline does not queue them).
 */
export interface SuiteStorage {
  /** The current client, once connected. */
  readonly client: StorageClient | undefined;
  readonly root: string | undefined;
  readonly protocol: "solid" | "lws" | undefined;
  isWithinStorage(url: string): boolean;
  list(container: string, opts?: ListingOptions & { cursor?: PageCursor }): Promise<Page<Entry>>;
  /** Every page of a listing, collected. */
  listAll(container: string, opts?: ListingOptions): Promise<Entry[]>;
  head(url: string, opts?: Parameters<StorageClient["head"]>[1]): Promise<ReadResult>;
  read(url: string, opts?: Parameters<StorageClient["read"]>[1]): Promise<ReadResult>;
  readRdf(url: string, opts?: Parameters<StorageClient["readRdf"]>[1]): Promise<RdfReadResult>;
  metadata(url: string): Promise<Metadata>;
  parentOf(url: string, opts?: { signal?: AbortSignal }): Promise<string | null>;
  write(
    url: string,
    body: Body,
    opts: WriteOptions & SuiteQueueOptions,
  ): Promise<QueueingWriteResult>;
  writeRdf(
    url: string,
    dataset: Parameters<StorageClient["writeRdf"]>[1],
    opts: RdfWriteOptions & SuiteQueueOptions,
  ): Promise<QueueingWriteResult>;
  create(
    container: string,
    body: Body | null,
    opts?: CreateOptions & SuiteQueueOptions,
  ): Promise<QueueingWriteResult>;
  delete(
    url: string,
    opts?: NonNullable<Parameters<StorageClient["delete"]>[1]> & SuiteQueueOptions,
  ): Promise<{ queued?: true } | undefined>;
  patch(...args: Parameters<StorageClient["patch"]>): Promise<WriteResult>;
  move(...args: Parameters<StorageClient["move"]>): Promise<WriteResult>;
  setMetadata(...args: Parameters<StorageClient["setMetadata"]>): Promise<{ etag: string | null }>;
}

async function connected(slot: Slot): Promise<[Connection, PodClient]> {
  const connection = await slot.get();
  return [connection, await connection.client()];
}

async function queued<T>(
  slot: Slot,
  opts: SuiteQueueOptions | undefined,
  run: (client: StorageClient, extra: { offline?: "queue" }) => Promise<T>,
): Promise<T> {
  const connection = await slot.get();
  const { client, queueing } = await connection.writer(opts?.requiresOnline === true);
  return run(client, queueing ? { offline: "queue" } : {});
}

function withoutFacadeOptions<T extends SuiteQueueOptions>(opts: T) {
  const { requiresOnline: _requiresOnline, ...rest } = opts;
  return rest;
}

async function collect(
  storage: StorageClient,
  container: string,
  opts: ListingOptions | undefined,
): Promise<{ first: Page<Entry>; entries: Entry[] }> {
  const seen = new Set<string>();
  let page = await storage.list(container, opts);
  const first = page;
  const entries = [...page.items];
  let pages = 1;
  while (page.next !== null) {
    if (seen.has(page.next.url) || ++pages > MAX_PAGES) {
      throw new StorageError("invalid-response", {
        url: container,
        method: "GET",
        message: "The listing's pages repeat or never end",
      });
    }
    seen.add(page.next.url);
    page = await storage.list(container, { ...opts, cursor: page.next });
    entries.push(...page.items);
  }
  return { first, entries };
}

/** Upper bound on listing pages one read follows. */
const MAX_PAGES = 10_000;

function createStorageFacade(slot: Slot): SuiteStorage {
  const current = () => slot.current?.snapshot().client?.storage;
  return {
    get client() {
      return current();
    },
    get root() {
      return current()?.root;
    },
    get protocol() {
      return current()?.protocol;
    },
    isWithinStorage: (url) => current()?.isWithinStorage(url) === true,
    list: async (container, opts) => (await connected(slot))[1].storage.list(container, opts),
    listAll: async (container, opts) =>
      (await collect((await connected(slot))[1].storage, container, opts)).entries,
    head: async (url, opts) => (await connected(slot))[1].storage.head(url, opts),
    read: async (url, opts) => (await connected(slot))[1].storage.read(url, opts),
    readRdf: async (url, opts) => (await connected(slot))[1].storage.readRdf(url, opts),
    metadata: async (url) => (await connected(slot))[1].storage.metadata(url),
    parentOf: async (url, opts) => (await connected(slot))[1].storage.parentOf(url, opts),
    write: (url, body, opts) =>
      queued(slot, opts, (client, extra) =>
        client.write(url, body, { ...withoutFacadeOptions(opts), ...extra }),
      ),
    writeRdf: (url, dataset, opts) =>
      queued(slot, opts, (client, extra) =>
        client.writeRdf(url, dataset, { ...withoutFacadeOptions(opts), ...extra }),
      ),
    create: (container, body, opts = {}) =>
      queued(slot, opts, (client, extra) =>
        client.create(container, body, { ...withoutFacadeOptions(opts), ...extra }),
      ),
    delete: (url, opts = {}) =>
      queued(
        slot,
        opts,
        (client, extra) =>
          client.delete(url, { ...withoutFacadeOptions(opts), ...extra }) as Promise<
            { queued?: true } | undefined
          >,
      ),
    patch: async (...args) => (await connected(slot))[1].storage.patch(...args),
    move: async (...args) => (await connected(slot))[1].storage.move(...args),
    setMetadata: async (...args) => (await connected(slot))[1].storage.setMetadata(...args),
  };
}

/** `useStorage()`: one stable façade per account session (review L1/L2). */
export function useStorage(): SuiteStorage {
  const { slot } = useConnectionValue();
  return useMemo(() => createStorageFacade(slot), [slot]);
}

/** State shared by `useResource` and `useContainer` (A-13). */
export interface ReadState {
  etag: string | null;
  error?: unknown;
  /**
   * `classifyError(error)` when there is an error. These reads use the non-interactive fetch, so
   * a read that needs interaction is `reauth`. Offer a button (a user gesture): while signed in,
   * its handler retries the read with `useStorage().read` (the interactive fetch authorizes a
   * new credential context or asks for consent without a new login); while signed out or
   * expired, it calls `useSession().signIn()`.
   */
  category?: ErrorCategory;
  loading: boolean;
  /** The worker answered from its cache and could not revalidate (`X-Solid-Offline-Cache: stale`). */
  stale: boolean;
  /** The worker answered from its cache (`hit` or `stale`). */
  fromCache: boolean;
  /** Read again; the current data stays until the new read settles. */
  refresh(): void;
}

interface Loaded<T> extends Provenance {
  data: T;
  etag: string | null;
}

interface Held<T> {
  connection: Connection;
  url: string;
  data?: T;
  etag: string | null;
  error?: unknown;
  loading: boolean;
  stale: boolean;
  fromCache: boolean;
}

/**
 * One read per (connection, URL), stale-while-revalidate. State is tagged with its target, so
 * data read for another account or URL is never rendered; late settlements are ignored.
 */
function useRead<T>(
  url: string | undefined,
  load: (
    connection: Connection,
    client: PodClient,
    url: string,
    tag: string,
    signal: AbortSignal,
  ) => Promise<{ data: T; etag: string | null }>,
): ReadState & { data?: T } {
  const { connection, session, storageError } = useConnectionValue();
  // A retried connection (`useCapabilities().refresh()` after a failure) reads again (review L3).
  const { attempt } = useConnectionSnapshot(connection);
  const loader = useRef(load);
  useLayoutEffect(() => {
    loader.current = load;
  });
  const [held, setHeld] = useState<Held<T> | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    void nonce;
    void attempt;
    if (connection === null || url === undefined) return;
    const abort = new AbortController();
    setHeld((previous) =>
      previous !== null && previous.connection === connection && previous.url === url
        ? { ...previous, loading: true }
        : { connection, url, etag: null, loading: true, stale: false, fromCache: false },
    );
    void (async (): Promise<Loaded<T>> => {
      // Reads on render have no user gesture: never start a sign-in (pod-auth guidance).
      const client = await connection.backgroundClient();
      const tag = connection.provenance.open();
      let provenance: Provenance | undefined;
      try {
        // Provenance is taken by this read's own tag, so an overlapping read of the same URL
        // cannot change it (review M3).
        const loaded = await loader.current(connection, client, url, tag, abort.signal);
        provenance = connection.provenance.close(tag);
        return { ...loaded, ...provenance };
      } finally {
        if (provenance === undefined) connection.provenance.close(tag);
      }
    })().then(
      (loaded) => {
        if (abort.signal.aborted) return;
        setHeld({ connection, url, ...loaded, error: undefined, loading: false });
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        // The effect set this target before reading; keep its data (stale-while-revalidate).
        setHeld((previous) => ({ ...(previous as Held<T>), error, loading: false }));
      },
    );
    return () => abort.abort();
  }, [connection, url, nonce, attempt]);
  const refresh = useMemo(() => () => setNonce((value) => value + 1), []);
  if (url === undefined) {
    return { etag: null, loading: false, stale: false, fromCache: false, refresh };
  }
  if (held === null || held.connection !== connection || held.url !== url) {
    const waiting =
      session.status === "restoring" ||
      (session.status === "signed-in" && storageError === undefined);
    return {
      etag: null,
      loading: waiting,
      stale: false,
      fromCache: false,
      refresh,
      ...(storageError === undefined
        ? {}
        : { error: storageError, category: classifyError(storageError) }),
    };
  }
  const { connection: _connection, url: _url, ...state } = held;
  return {
    ...state,
    ...(state.error === undefined ? {} : { category: classifyError(state.error) }),
    refresh,
  };
}

/** Read and parse one resource (A-13). `parse` may be async and may change between renders. */
export function useResource<T>(
  url: string | undefined,
  parse: (result: ReadResult) => T | Promise<T>,
): ReadState & { data?: T } {
  const current = useRef(parse);
  useLayoutEffect(() => {
    current.current = parse;
  });
  return useRead(url, async (_connection, client, target, tag, signal) => {
    const result = await client.storage.read(target, {
      headers: { [READ_TAG_HEADER]: tag },
      signal,
    });
    return { data: await current.current(result), etag: result.etag };
  });
}

/** A whole container listing (all pages), A-10/A-13. */
export interface Listing {
  url: string;
  etag: string | null;
  entries: Entry[];
  total: number | null;
}

/** Every page of a container listing (A-13); capped at 10 000 pages, repeating cursors fail. */
export function useContainer(url: string | undefined): ReadState & { listing?: Listing } {
  const { data, ...state } = useRead(url, async (_connection, client, target, tag, signal) => {
    const { first, entries } = await collect(client.storage, target, {
      headers: { [READ_TAG_HEADER]: tag },
      signal,
    });
    return {
      data: { url: target, etag: first.etag, entries, total: first.total },
      etag: first.etag,
    };
  });
  return data === undefined ? state : { ...state, listing: data };
}

/** A change notification as the apps see it (A-15); `change` is pod-notifications' event. */
export interface SuiteChangeEvent {
  url: string;
  type: "create" | "update" | "delete";
  at: Date;
  actor?: string;
  change: ChangeEvent;
}

/** Thrown to `onError` when a subscription closes after it was established. */
export class SubscriptionClosedError extends Error {
  constructor(readonly reason?: string) {
    super(reason === undefined ? "Subscription closed" : `Subscription closed: ${reason}`);
    this.name = "SubscriptionClosedError";
  }
}

export interface UseSubscriptionOptions {
  /** Subscribe with `depth: 'recursive'` (native on LWS; hot sub-containers on Solid). */
  recursive?: boolean;
  /** The subscription was refused or closed after it was established (review L10). */
  onError?(error: unknown): void;
  /** Events may have been missed since `since` (the channel resynced or the tab was hidden). */
  onResync?(since: Date): void;
}

function toSuiteEvent(change: ChangeEvent): SuiteChangeEvent {
  const type =
    change.type === "Create" || change.type === "Add"
      ? "create"
      : change.type === "Delete" || change.type === "Remove"
        ? "delete"
        : "update";
  return {
    url: change.object,
    type,
    at: change.published,
    ...(change.actor === undefined ? {} : { actor: change.actor }),
    change,
  };
}

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * Live changes for `url` (A-15) over pod-notifications. Paused while the document is hidden;
 * on becoming visible again `onResync(pausedAt)` fires before resubscribing.
 */
export function useSubscription(
  url: string | undefined,
  handler: (event: SuiteChangeEvent) => void,
  options: UseSubscriptionOptions = {},
): void {
  const { connection } = useConnectionValue();
  // A retried connection subscribes again (review L3).
  const { attempt } = useConnectionSnapshot(connection);
  const latest = useRef({ handler, options });
  useLayoutEffect(() => {
    latest.current = { handler, options };
  });
  const recursive = options.recursive === true;
  useEffect(() => {
    void attempt;
    if (connection === null || url === undefined) return;
    let generation = 0;
    let active: Subscription | null = null;
    let pausedAt: Date | null = null;
    const closing = new WeakSet<Subscription>();
    const stop = () => {
      generation++;
      const subscription = active;
      active = null;
      if (subscription !== null) {
        closing.add(subscription);
        void subscription.close().catch(() => undefined);
      }
    };
    const start = async () => {
      const mine = ++generation;
      try {
        const notifications = await connection.notifications();
        if (mine !== generation) return;
        const subscription = await notifications.subscribe(
          [url],
          recursive ? { depth: "recursive" } : {},
        );
        if (mine !== generation) {
          closing.add(subscription);
          await subscription.close().catch(() => undefined);
          return;
        }
        active = subscription;
        subscription.on("change", (change) => latest.current.handler(toSuiteEvent(change)));
        subscription.on("resync", (since) => latest.current.options.onResync?.(since));
        subscription.on("state", (state, reason) => {
          if (state !== "closed" || closing.has(subscription)) return;
          // Every subscription this hook replaced is in `closing`: this one is the active one.
          active = null;
          latest.current.options.onError?.(new SubscriptionClosedError(reason));
        });
      } catch (error) {
        if (mine === generation) latest.current.options.onError?.(error);
      }
    };
    const visibility = () => {
      if (hidden()) {
        if (pausedAt === null) {
          pausedAt = new Date();
          stop();
        }
        return;
      }
      if (pausedAt === null) return;
      const since = pausedAt;
      pausedAt = null;
      latest.current.options.onResync?.(since);
      void start();
    };
    if (hidden()) pausedAt = new Date();
    else void start();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      stop();
    };
  }, [connection, url, recursive, attempt]);
}

export interface UseProfileResult {
  displayName?: string;
  avatarUrl?: string;
  loading: boolean;
  error?: unknown;
  /** Read the profile again, for every `useProfile` of this WebID (review L9). */
  refresh(): void;
}

interface ProfileState {
  key: string;
  displayName?: string;
  avatarUrl?: string;
  error?: unknown;
}

/** Reads another agent's public profile: no credentials are sent for a foreign WebID. */
const anonymousFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: "omit" });

/**
 * A-19: name and avatar with the profile fallback chains, cached per WebID and session. A profile
 * read is background work (review L1): the active account's own profile is read with its
 * non-interactive fetch, every other WebID without credentials.
 */
export function useProfile(webId: string | undefined): UseProfileResult {
  const { session, background } = useConnectionValue();
  const { profiles, adapters } = useServices();
  const fetch =
    webId !== undefined && webId === session.account?.webId ? background : anonymousFetch;
  const version = useSyncExternalStore(
    profiles.subscribe,
    () => (webId === undefined ? 0 : profiles.version(webId)),
    () => 0,
  );
  const key = `${version} ${webId}`;
  const [state, setState] = useState<ProfileState | null>(null);
  useEffect(() => {
    if (webId === undefined) return;
    let live = true;
    profiles.get(fetch, webId, adapters.readProfile).then(
      (profile) => {
        if (live) setState({ key, ...profile });
      },
      (error: unknown) => {
        if (live) setState({ key, error });
      },
    );
    return () => {
      live = false;
    };
  }, [fetch, webId, key, profiles, adapters]);
  const refresh = useMemo(
    () => () => {
      if (webId !== undefined) profiles.invalidate(fetch, webId);
    },
    [profiles, fetch, webId],
  );
  if (webId === undefined) return { loading: false, refresh };
  if (state === null || state.key !== key) return { loading: true, refresh };
  const { key: _key, ...profile } = state;
  return { ...profile, loading: false, refresh };
}

/** A-21: the Client ID Document the provider signs in with. */
export function useClientId(): ClientIdInfo {
  return useShell().clientId;
}

/** A-20: the active storage's type index; methods wait for the connection like `useStorage`. */
export type SuiteTypeIndex = Pick<
  TypeIndex,
  | "find"
  | "findAll"
  | "findRegistrations"
  | "findAllRegistrations"
  | "register"
  | "unregister"
  | "listClasses"
>;

export type { FoundRegistration };

export function useTypeIndex(): SuiteTypeIndex {
  const { slot } = useConnectionValue();
  return useMemo(() => {
    const index = async () => (await slot.get()).typeIndex();
    return {
      find: async (...args) => (await index()).find(...args),
      findAll: async (...args) => (await index()).findAll(...args),
      findRegistrations: async (...args) => (await index()).findRegistrations(...args),
      findAllRegistrations: async (...args) => (await index()).findAllRegistrations(...args),
      register: async (...args) => (await index()).register(...args),
      unregister: async (...args) => (await index()).unregister(...args),
      listClasses: async (...args) => (await index()).listClasses(...args),
    };
  }, [slot]);
}
