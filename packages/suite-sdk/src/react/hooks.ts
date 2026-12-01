// AUTHORED-BY Claude Fable 5.2
"use client";

import { fetchRdf } from "@jeswr/fetch-rdf";
import { usePodAuth } from "@jeswr/pod-auth/react";
import type { ChangeEvent } from "@jeswr/pod-notifications";
import type { TypeIndex } from "@jeswr/pod-type-index";
import type { Outbox } from "@jeswr/solid-offline/outbox";
import type { Features } from "@jeswr/storage-capabilities";
import type { Entry, ReadResult, StorageClient } from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { deriveSuiteCaps, type SuiteCaps } from "../caps.js";
import { type UseOutboxResult, useOutbox as useCallerOutbox } from "../offline.js";
import type { PreferencesHook } from "../preferences/index.js";
import type { Search, SearchQuery } from "../search/types.js";
import { type UseSearchResult, useSearch as useCallerSearch } from "../search/use-search.js";
import {
  type Connected,
  noSession,
  type Profile,
  type Provenance,
  type SuiteStorage,
} from "./connection.js";
import { type ClientId, type Session, SuiteSdkContext, useSuiteSdk } from "./provider.js";

/** The active account's session. It follows `useAccounts().switchTo` without navigation. */
export function useSession(): Session {
  return useSuiteSdk("useSession").session;
}

export interface UseCapabilitiesResult {
  /** Boolean flags; undefined until the storage description resolves. */
  caps?: SuiteCaps;
  /** The raw tri-state features the flags were derived from. */
  features?: Features;
  loading: boolean;
  error?: unknown;
  /** Drop the cached description and discover the storage again. */
  refresh(): void;
}

/** Capabilities of the active account's storage. They change only through `refresh()`. */
export function useCapabilities(): UseCapabilitiesResult {
  const { snapshot, capabilities, refresh } = useSuiteSdk("useCapabilities");
  const features = snapshot.connected?.features;
  const caps = useMemo(
    () => (features ? deriveSuiteCaps(features, capabilities) : undefined),
    [features, capabilities],
  );
  return { caps, features, loading: snapshot.loading, error: snapshot.error, refresh };
}

export interface UseStorageResult extends SuiteStorage {
  /**
   * The resolved client (with the offline queue attached when there is one), or null while
   * discovery runs and when signed out. Its writes are sent as given: no queue default.
   */
  client: StorageClient | null;
  root: string | null;
  protocol: "solid" | "lws" | null;
}

/**
 * The active account's storage. `write`, `writeRdf`, `create` and `delete` queue in the
 * outbox when the storage is unreachable, unless called with `requiresOnline: true`.
 */
export function useStorage(): UseStorageResult {
  const { storage, snapshot } = useSuiteSdk("useStorage");
  const connected = snapshot.connected;
  return useMemo(() => {
    const client = connected ? (connected.queue ?? connected.storage) : null;
    return {
      ...storage,
      client,
      root: connected ? connected.storage.root : null,
      protocol: connected ? connected.storage.protocol : null,
    };
  }, [storage, connected]);
}

/** State shared by `useResource` and `useContainer`. */
export interface ReadState {
  /** The ETag of the data shown, when the storage reported one. */
  etag: string | null;
  error?: unknown;
  /** A read is in flight. Earlier data stays available while it runs. */
  loading: boolean;
  /**
   * The data may be out of date: the offline worker served it without reaching the storage,
   * or the latest revalidation failed.
   */
  stale: boolean;
  /** The offline worker served the data from its cache (`X-Solid-Offline-Cache: hit|stale`). */
  fromCache: boolean;
  /** Read again, keeping the current data until the new read settles. */
  refresh(): void;
}

interface Loaded<T> {
  data: T;
  etag: string | null;
  provenance: Provenance | null;
}
interface ReadSnapshot<T> {
  target: object | null;
  data?: T;
  etag: string | null;
  error?: unknown;
  loading: boolean;
  stale: boolean;
  fromCache: boolean;
}

function useRead<T>(
  hook: string,
  url: string | undefined,
  load: (connected: Connected, url: string, signal: AbortSignal) => Promise<Loaded<T>>,
): ReadSnapshot<T> & { refresh(): void } {
  const { connection, session } = useSuiteSdk(hook);
  const latest = useRef(load);
  latest.current = load;
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((value) => value + 1), []);
  // One identity per (connection, url): state recorded for another target is never shown.
  const target = useMemo(() => (connection && url ? { connection, url } : null), [connection, url]);
  const idle = useMemo<ReadSnapshot<T>>(
    () => ({ target, etag: null, loading: false, stale: false, fromCache: false }),
    [target],
  );
  const [state, setState] = useState(idle);
  // biome-ignore lint/correctness/useExhaustiveDependencies: nonce is the refresh trigger.
  useEffect(() => {
    if (!target) return;
    const abort = new AbortController();
    setState((previous) =>
      previous.target === target ? { ...previous, loading: true } : { ...idle, loading: true },
    );
    void (async () => {
      try {
        const connected = await target.connection.ready("GET", target.url);
        const loaded = await latest.current(connected, target.url, abort.signal);
        if (abort.signal.aborted) return;
        setState({
          target,
          data: loaded.data,
          etag: loaded.etag,
          loading: false,
          stale: loaded.provenance === "stale",
          fromCache: loaded.provenance === "stale" || loaded.provenance === "hit",
        });
      } catch (error) {
        if (abort.signal.aborted) return;
        // Data that could not be revalidated stays visible, marked stale.
        setState((previous) => ({
          ...previous,
          target,
          error,
          loading: false,
          stale: previous.data !== undefined,
        }));
      }
    })();
    addEventListener("online", refresh, { signal: abort.signal });
    return () => abort.abort();
  }, [target, idle, refresh, nonce]);
  const current = state.target === target ? state : idle;
  const pending = url !== undefined && (session.status === "restoring" || target !== null);
  return {
    ...current,
    loading: state.target === target && target !== null ? state.loading : pending,
    refresh,
  };
}

export interface UseResourceResult<T> extends ReadState {
  data?: T;
}

/**
 * Read one resource and keep it while revalidating. `parse` receives the storage client's
 * `ReadResult` and may be asynchronous; the latest `parse` is used, without re-reading
 * when its identity changes.
 */
export function useResource<T>(
  url: string | undefined,
  parse: (result: ReadResult) => T | Promise<T>,
): UseResourceResult<T> {
  const { target: _target, ...state } = useRead<T>(
    "useResource",
    url,
    async (connected, target, signal) => {
      const mark = connected.provenance.mark();
      const result = await connected.storage.read(target, { signal });
      return {
        data: await parse(result),
        etag: result.etag,
        provenance: connected.provenance.since(mark, [target, result.url]),
      };
    },
  );
  return state;
}

/** Every entry of a container, across all pages. */
export interface Listing {
  url: string;
  etag: string | null;
  entries: Entry[];
}

export interface UseContainerResult extends ReadState {
  listing?: Listing;
}

/** List a container completely and keep the listing while revalidating. */
export function useContainer(url: string | undefined): UseContainerResult {
  const {
    target: _target,
    data,
    ...state
  } = useRead<Listing>("useContainer", url, async (connected, target, signal) => {
    const mark = connected.provenance.mark();
    const urls = [target];
    let page = await connected.storage.list(target, { signal });
    const etag = page.etag;
    const entries = [...page.items];
    while (page.next) {
      if (urls.includes(page.next.url) || urls.length >= 10_000)
        throw new StorageError("invalid-response", {
          method: "GET",
          url: target,
          message: "Container pagination did not terminate",
        });
      urls.push(page.next.url);
      page = await connected.storage.list(target, { cursor: page.next, signal });
      entries.push(...page.items);
    }
    if (connected.feeder) void connected.feeder.container(target, entries).catch(() => {});
    return {
      data: { url: target, etag, entries },
      etag,
      provenance: connected.provenance.since(mark, urls),
    };
  });
  return { ...state, listing: data };
}

export interface UseSubscriptionOptions {
  /** Also watch descendants, as far as the storage supports it (`depth: 'recursive'`). */
  recursive?: boolean;
  /** Events may have been missed since this time: re-read what the view shows. */
  onResync?(since: Date): void;
  /** The subscription could not be established or was refused. */
  onError?(error: unknown): void;
}

/**
 * Watch a resource or container of the active storage. Events are invalidation hints. The
 * subscription is released while the document is hidden; on return `onResync` reports the
 * gap. The latest handlers are used without resubscribing.
 */
export function useSubscription(
  url: string | undefined,
  handler: (event: ChangeEvent) => void,
  options: UseSubscriptionOptions = {},
): void {
  const { connection } = useSuiteSdk("useSubscription");
  const recursive = options.recursive === true;
  const latest = useRef({ handler, options });
  latest.current = { handler, options };
  const [visible, setVisible] = useState(true);
  const hiddenAt = useRef<Date | null>(null);
  useEffect(() => {
    const update = () => {
      if (document.hidden) hiddenAt.current ??= new Date();
      setVisible(!document.hidden);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!connection || !url || !visible) return;
    const abort = new AbortController();
    const stops: (() => void)[] = [];
    let close: (() => Promise<void>) | undefined;
    void (async () => {
      try {
        const connected = await connection.ready("SUBSCRIBE", url);
        const subscription = await connected.notifications().subscribe([url], {
          ...(recursive && { depth: "recursive" as const }),
          signal: abort.signal,
        });
        close = () => subscription.close();
        if (abort.signal.aborted) return void close().catch(() => {});
        stops.push(
          subscription.on("change", (event) => latest.current.handler(event)),
          subscription.on("resync", (since) => latest.current.options.onResync?.(since)),
        );
        const since = hiddenAt.current;
        hiddenAt.current = null;
        if (since) latest.current.options.onResync?.(since);
      } catch (error) {
        if (!abort.signal.aborted) latest.current.options.onError?.(error);
      }
    })();
    return () => {
      abort.abort();
      for (const stop of stops) stop();
      void close?.().catch(() => {});
    };
  }, [connection, url, recursive, visible]);
}

export interface UseProfileResult extends Profile {
  loading: boolean;
  error?: unknown;
}

// Scoped to the session transport, so one account's view of a profile never reaches another.
const profiles = new WeakMap<typeof fetch, Map<string, Promise<Profile>>>();

async function readProfile(webId: string, options: { fetch: typeof fetch }): Promise<Profile> {
  const { dataset } = await fetchRdf(webId, { ...options, maxBytes: 256 * 1024, maxQuads: 5000 });
  const agent = new Agent(webId, dataset, DataFactory);
  // `name` falls back to the WebID's last path segment, which can be empty.
  return { displayName: agent.name || undefined, avatarUrl: agent.photoUrl ?? undefined };
}

/** Display name and avatar of a WebID, read once per WebID and session. */
export function useProfile(webId: string | undefined): UseProfileResult {
  const { adapters } = useSuiteSdk("useProfile");
  const { fetch } = usePodAuth();
  const [state, setState] = useState<{ key: object | null; value: UseProfileResult }>({
    key: null,
    value: { loading: false },
  });
  const key = useMemo(() => (webId ? { webId, fetch } : null), [webId, fetch]);
  useEffect(() => {
    if (!key) return;
    let cache = profiles.get(key.fetch);
    if (!cache) {
      cache = new Map();
      profiles.set(key.fetch, cache);
    }
    let pending = cache.get(key.webId);
    if (!pending) {
      if (cache.size >= 256) cache.delete(cache.keys().next().value as string);
      const scoped = cache;
      pending = (adapters().readProfile ?? readProfile)(key.webId, { fetch: key.fetch });
      // A failure is not cached: the next mount tries again.
      pending.catch(() => scoped.delete(key.webId));
      cache.set(key.webId, pending);
    }
    let live = true;
    pending.then(
      (profile) => {
        if (live) setState({ key, value: { ...profile, loading: false } });
      },
      (error: unknown) => {
        if (live) setState({ key, value: { loading: false, error } });
      },
    );
    return () => {
      live = false;
    };
  }, [key, adapters]);
  return state.key === key ? state.value : { loading: key !== null };
}

/** The suite's Client ID Document URL, with the name and logo it publishes. */
export function useClientId(): ClientId {
  return useSuiteSdk("useClientId").client;
}

/**
 * The active storage's Type Index (`@jeswr/pod-type-index`). Solid keeps a client-maintained
 * index and creates it on first `register`; LWS uses the storage's services, and `register`
 * returns the creation hint. Calls reject when no account is active.
 */
export function useTypeIndex(): TypeIndex {
  const { connection } = useSuiteSdk("useTypeIndex");
  return useMemo(() => {
    const index = async (): Promise<TypeIndex> => {
      if (!connection) throw noSession("TYPEINDEX", "");
      return (await connection.ready("TYPEINDEX")).typeIndex();
    };
    return {
      find: async (classIri) => (await index()).find(classIri),
      findAll: async (classes) => (await index()).findAll(classes),
      register: async (...args) => (await index()).register(...args),
      unregister: async (...args) => (await index()).unregister(...args),
      listClasses: async () => (await index()).listClasses(),
    };
  }, [connection]);
}

/**
 * Debounced search. Without a second argument it searches the active storage: its advertised
 * server search, else the local index supplied through `adapters.localIndex`.
 */
export function useSearch(query: SearchQuery | null, search?: Search): UseSearchResult {
  const context = useContext(SuiteSdkContext);
  if (!search && !context)
    throw new Error("useSearch() needs a search callable or a <SuiteSdkProvider>");
  return useCallerSearch(query, search ?? (context as { search: Search }).search);
}

/** The active account's outbox, or the caller-owned one passed in. Null is empty and inert. */
export function useOutbox(outbox?: Outbox | null): UseOutboxResult {
  const context = useContext(SuiteSdkContext);
  return useCallerOutbox(outbox === undefined ? (context?.snapshot.outbox ?? null) : outbox);
}

/**
 * The active account's preferences hook (`./preferences`), or null until its storage is
 * connected. Render the consumers of the returned hook only while it is non-null.
 */
export function usePreferencesStore(): PreferencesHook | null {
  const { snapshot } = useSuiteSdk("usePreferencesStore");
  const connected = snapshot.connected;
  return useMemo(() => {
    try {
      return connected ? connected.preferences() : null;
    } catch {
      // A profile outside the storage has no Type Index to remember the location in.
      return null;
    }
  }, [connected]);
}
