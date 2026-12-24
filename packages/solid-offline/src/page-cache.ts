// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Page driver for the same policy, IndexedDB and invalidation used by the worker. */
import {
  createNotifications,
  type NotificationsClient,
  type Subscription,
} from '@jeswr/pod-notifications';
import { createPodClient } from '@jeswr/storage-client';
import { createSolidBackend } from '@jeswr/storage-client/solid';
import { isPodCacheRequest, withCacheProvenance } from './cache-policy.js';
import { handleNotification, resyncSweep } from './invalidation.js';
import { type PurgeResult, purgeForWebId } from './logout.js';
import { MetadataStore } from './metadata-store.js';
import { createSavedReads } from './saved-reads.js';
import { createPolicyStorage } from './storage.js';
import { handleFetch } from './swr.js';
import type { NotificationFrame, OfflineEvent } from './types.js';

export interface PageCacheOptions {
  webId: string;
  storageRoot: string;
  fetch: typeof fetch;
  /** The session's live account/generation check, including uncommitted sign-out. */
  usable(): boolean;
  /**
   * Whether this session has nothing but the device to read from: opened without a network, or not
   * checked yet. While it holds, every read is answered with what was last read here, whatever
   * freshness it asks for, and every change is refused before it is sent. Once it stops holding it
   * must not start again for the same session: a change could then rest on an old answer.
   */
  savedOnly?(): boolean;
  indexedDB?: IDBFactory;
  isOnline?(): boolean;
  now?(): number;
  notificationsClient?: NotificationsClient;
  onEvent?(event: OfflineEvent): void;
}

export interface PageCache {
  fetch: typeof fetch;
  /** Start change subscriptions; optional for consumers supplying notifications themselves. */
  start(): Promise<void>;
  notify(frame: NotificationFrame): Promise<void>;
  resync(): Promise<void>;
  /** Fence retained handles and release resources, retaining durable reads. */
  close(): void;
  /** Fence immediately, close handles, then run the shared per-WebID purge. */
  logout(): Promise<PurgeResult>;
}

/** A change notice arrived while this resource was being read, so what was read may be older. */
class ChangedDuringRead extends Error {}
/** Reads through the cache before a resource that keeps changing is read past it. */
const READ_ATTEMPTS = 3;

export function createPageCache(options: PageCacheOptions): PageCache {
  if (!options.webId) throw new Error('Offline cache requires an account');
  let closed = false;
  const revisions = new Map<string, { value: number; readers: number }>();
  const beforeChange = (url: string) => {
    const revision = revisions.get(url);
    if (revision) revision.value++;
    saved.changed(url);
  };
  let opening: Promise<MetadataStore> | undefined;
  let subscription: Subscription | undefined;
  let starting: Promise<void> | undefined;
  let sweeping: Promise<void> | undefined;
  let notificationClient: NotificationsClient | undefined;
  const watched = new Set<string>();
  const resources = new Set<Subscription>();
  const controller = new AbortController();
  const isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine !== false);
  const now = options.now ?? Date.now;
  const wire = (opened: Subscription) => {
    opened.on('change', (frame) => {
      void adapter.notify(frame).catch(() => {});
    });
    opened.on('resync', () => {
      void adapter.resync().catch(() => {});
    });
    opened.on('state', (state) => {
      if (state === 'live') void adapter.resync().catch(() => {});
    });
  };
  const watch = async (url: string) => {
    if (!notificationClient || watched.has(url) || watched.size >= 49 || !isOnline()) return;
    watched.add(url);
    try {
      const opened = await notificationClient.subscribe([url], {
        depth: 'resource',
        signal: controller.signal,
      });
      if (closed || !options.usable()) {
        await opened.close();
        return;
      }
      resources.add(opened);
      wire(opened);
      await adapter.resync().catch(() => {});
    } catch {
      watched.delete(url);
    }
  };
  const check = () => {
    if (closed || !options.usable()) throw new Error('Sign in to continue');
  };
  const transport: typeof fetch = async (input, init) => {
    check();
    const request = new Request(input, init);
    const response = await options.fetch(
      new Request(request, {
        signal: AbortSignal.any([request.signal, controller.signal]),
      }),
    );
    check();
    return response;
  };
  const boundary = createSolidBackend({ root: options.storageRoot, fetch: transport });
  const meta = async () => {
    check();
    opening ??= MetadataStore.open(options.webId, options.indexedDB);
    const store = await opening;
    check();
    return store;
  };
  const saved = createSavedReads({
    storageRoot: options.storageRoot,
    isWithinStorage: boundary.isWithinStorage,
    open: async () => (await meta()).withFence(check),
    transport,
    isOnline,
    now,
  });
  const broadcast = {
    postMessage: (event: OfflineEvent) => {
      if (!closed && options.usable()) {
        try {
          options.onEvent?.(event);
        } catch {
          /* Observers cannot interrupt reads. */
        }
      }
    },
  };
  const storage = () =>
    createPolicyStorage(
      async (fetch) =>
        (await createPodClient({ storage: options.storageRoot, fetch, signal: controller.signal }))
          .storage,
      transport,
    );
  const invalidationDeps = async () => {
    const store = (await meta()).withFence(check);
    const client = await storage();
    check();
    return { cache: store.bytes, meta: store, storage: client, broadcast, now, beforeChange };
  };
  const readThrough = async (request: Request): Promise<Response> => {
    const revision = revisions.get(request.url) ?? { value: 0, readers: 0 };
    revisions.set(request.url, revision);
    revision.readers++;
    const captured = revision.value;
    const current = () => {
      check();
      request.signal.throwIfAborted();
      if (captured !== revision.value) throw new ChangedDuringRead();
    };
    try {
      let store: MetadataStore;
      try {
        store = await meta();
      } catch {
        current();
        const response = await transport(request);
        return request.method === 'GET' ? withCacheProvenance(response, 'miss') : response;
      }
      // Every operation checks after awaiting: disk and network replies are as
      // untrusted as a late authenticated response after a live account switch.
      const guardedMeta = new Proxy(store.withFence(current), {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (typeof value !== 'function') return value;
          return async (...args: unknown[]) => {
            current();
            const result = await value.apply(target, args);
            current();
            return result;
          };
        },
      });
      let network: Response | undefined;
      let response: Response;
      try {
        const result = await handleFetch(request, {
          cache: guardedMeta.bytes,
          meta: guardedMeta,
          fetch: async (input, init) => {
            current();
            const response = await transport(input, init);
            current();
            network = response;
            return response;
          },
          broadcast,
          now,
          isOnline,
          strategy: 'network-first',
        });
        response = result.response;
      } catch (error) {
        current();
        // Cache failures cannot discard a complete authoritative network answer.
        // A 304 requires intact bytes and cannot use this escape path.
        if (!network || network.status === 304) throw error;
        response = withCacheProvenance(network, 'miss');
      }
      current();
      return response;
    } finally {
      if (--revision.readers === 0) revisions.delete(request.url);
    }
  };
  const readLive = async (request: Request): Promise<Response> => {
    if (!isPodCacheRequest(request, boundary.isWithinStorage)) return transport(request);
    // A change notice for a resource being read is ordinary: the server announces this account's
    // own writes too. The caller must not see it as a failure, so the resource is read again.
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      try {
        const response = await readThrough(request);
        void watch(request.url);
        return response;
      } catch (error) {
        if (!(error instanceof ChangedDuringRead)) throw error;
      }
    }
    const response = await transport(request);
    return request.method === 'GET' ? withCacheProvenance(response, 'miss') : response;
  };
  const adapter: PageCache = {
    fetch: async (input, init) => {
      check();
      const request = new Request(input, init);
      request.signal.throwIfAborted();
      const reads = request.method === 'GET' || request.method === 'HEAD';
      if (options.savedOnly?.()) {
        // As fetch words it, so that apps treat it as the lost connection it is.
        if (!reads) throw new TypeError('Failed to fetch');
        const answer = await saved.answer(request).catch(() => undefined);
        check();
        request.signal.throwIfAborted();
        return answer ?? transport(request);
      }
      if (!reads) {
        const response = await transport(request);
        if (response.ok) saved.wrote(request.url);
        return response;
      }
      const response = await readLive(request);
      saved.remember(request, response);
      return response;
    },
    notify: async (frame) => {
      check();
      // Local Delete eviction must work without discovery or a network.
      const store = (await meta()).withFence(check);
      let discovered: ReturnType<typeof storage> | undefined;
      const deps = {
        cache: store.bytes,
        meta: store,
        broadcast,
        now,
        beforeChange,
        storage: {
          ...boundary,
          read: async (...args: Parameters<typeof boundary.read>) => {
            discovered ??= storage();
            return (await discovered).read(...args);
          },
        },
      };
      await handleNotification(frame, deps);
      check();
    },
    resync: () => {
      check();
      if (sweeping) return sweeping;
      sweeping = (async () => {
        await resyncSweep(await invalidationDeps());
        check();
      })().finally(() => {
        sweeping = undefined;
      });
      return sweeping;
    },
    start: () => {
      check();
      if (!isOnline()) return Promise.resolve();
      if (starting) return starting;
      starting = (async () => {
        void saved.start().catch(() => {});
        const client =
          options.notificationsClient ??
          createNotifications({
            storage: await storage(),
            fetch: transport,
          });
        check();
        notificationClient = client;
        const opened = await client.subscribe([options.storageRoot], {
          depth: 'recursive',
          signal: controller.signal,
        });
        if (closed || !options.usable()) {
          await opened.close();
          return;
        }
        subscription = opened;
        wire(opened);
        for (const row of await (await meta()).getAll()) void watch(row.url);
        await adapter.resync().catch(() => {});
      })().catch(() => {
        starting = undefined;
      });
      return starting;
    },
    close: () => {
      if (closed) return;
      closed = true;
      saved.close();
      controller.abort();
      void subscription?.close().catch(() => {});
      for (const resource of resources) void resource.close().catch(() => {});
      void opening?.then((store) => store.close()).catch(() => {});
    },
    logout: async () => {
      adapter.close();
      await opening?.then((store) => store.close()).catch(() => {});
      return purgeForWebId(options.webId, { indexedDB: options.indexedDB });
    },
  };
  return adapter;
}
