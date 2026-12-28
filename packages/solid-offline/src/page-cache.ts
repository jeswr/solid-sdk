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
import { createDiscoveryMemo } from './discovery-memo.js';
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
   * must not start again for the same cache.
   */
  savedOnly?(): boolean;
  /**
   * Who can read something changed while this had only saved answers. Apps remember such answers,
   * so this cache sends no change any more: start a new session, with a new cache.
   */
  onOutdated?(): void;
  /** The same session's cache before this one, which may still have such answers to compare. */
  after?: Pick<PageCache, 'compared'>;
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
  /** Resolves once no saved answer is left to compare, and rejects while no change may be sent. */
  compared(): Promise<void>;
  /**
   * The app has closed but may still be saving, or be asked to try again: end the subscriptions
   * and events now. Once nothing was asked for `graceMs`, let go of the database and call
   * `rested`. A request after that opens it again, and rests again after it.
   */
  retire(graceMs: number, rested?: () => void): void;
  /** Fence retained handles and release resources, retaining durable reads. */
  close(): void;
  /** Fence immediately, close handles, then run the shared per-WebID purge. */
  logout(): Promise<PurgeResult>;
}

/** A change notice arrived while this resource was being read, so what was read may be older. */
class ChangedDuringRead extends Error {}
/** Access rules and descriptions change with their resource, and servers refuse to watch them. */
const UNWATCHED = /\.(acl|acr|meta)$/;
/** An app opened again this soon does not ask about everything it keeps once more. */
export const CHECKED_MS = 10 * 60_000;
/** Reads through the cache before a resource that keeps changing is read past it. */
const READ_ATTEMPTS = 3;

export function createPageCache(options: PageCacheOptions): PageCache {
  if (!options.webId) throw new Error('Offline cache requires an account');
  let closed = false;
  const revisions = new Map<string, { value: number; readers: number }>();
  const overtake = (url: string) => {
    const revision = revisions.get(url);
    if (revision) revision.value++;
  };
  const beforeChange = (url: string) => {
    overtake(url);
    saved?.changed(url);
  };
  let retired: { graceMs: number; rested?: (() => void) | undefined } | undefined;
  let resting: ReturnType<typeof setTimeout> | undefined;
  /** Requests under way, which nothing but the account's end may cut off. */
  let busy = 0;
  const rest = () => {
    clearTimeout(resting);
    if (!retired || busy || closed) return;
    const { graceMs, rested } = retired;
    resting = setTimeout(() => {
      const store = opening;
      opening = undefined;
      void store?.then((each) => each.close()).catch(() => {});
      rested?.();
    }, graceMs);
  };
  let before = options.after;
  /** Whether what the device said while it was alone has been compared with the server. */
  let comparing: Promise<boolean> | undefined;
  let alone = false;
  let opening: Promise<MetadataStore> | undefined;
  let subscription: Subscription | undefined;
  let starting: Promise<void> | undefined;
  let sweeping: Promise<void> | undefined;
  let notificationClient: NotificationsClient | undefined;
  const watched = new Set<string>();
  const resources = new Set<Subscription>();
  const controller = new AbortController();
  /** Ends the subscriptions, which can be before the reads and saves end. */
  const watching = new AbortController();
  const isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine !== false);
  const now = options.now ?? Date.now;
  /** `live` runs each time the subscription connects, `resync` also after a gap in it. */
  const wire = (
    opened: Subscription,
    live: () => Promise<void>,
    resync: () => Promise<void> = live,
  ) => {
    opened.on('change', (frame) => {
      void adapter.notify(frame).catch(() => {});
    });
    opened.on('resync', () => {
      void resync().catch(() => {});
    });
    opened.on('state', (state) => {
      if (state === 'live') void live().catch(() => {});
    });
  };
  const watch = async (url: string) => {
    if (!notificationClient || retired || watched.has(url) || watched.size >= 49 || !isOnline())
      return;
    if (UNWATCHED.test(new URL(url).pathname)) return;
    watched.add(url);
    try {
      const opened = await notificationClient.subscribe([url], {
        depth: 'resource',
        signal: watching.signal,
      });
      if (closed || retired || !options.usable()) {
        await opened.close();
        return;
      }
      resources.add(opened);
      // It may have changed between its read and now. Only it: the storage's own
      // subscription checks everything.
      wire(opened, async () => {
        await resyncSweep(await invalidationDeps(), new Set([url]));
      });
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
  const discovery = createDiscoveryMemo(transport, now, controller.signal);
  const boundary = createSolidBackend({ root: options.storageRoot, fetch: transport });
  const meta = async () => {
    check();
    if (!opening) {
      opening = MetadataStore.open(options.webId, options.indexedDB);
      // Checks that outlast the app open it as well as requests do.
      rest();
    }
    const store = await opening;
    check();
    return store;
  };
  const saved =
    options.savedOnly &&
    createSavedReads({
      storageRoot: options.storageRoot,
      isWithinStorage: boundary.isWithinStorage,
      open: async () => (await meta()).withFence(check),
      transport,
      overtake,
      refresh: async (url) => {
        // What is kept beside the shared copy has just been read back.
        const deps = { ...(await invalidationDeps()), beforeChange: overtake };
        await resyncSweep(deps, new Set([url]));
      },
      isOnline,
      now,
    });
  const broadcast = {
    postMessage: (event: OfflineEvent) => {
      if (!closed && !retired && options.usable()) {
        try {
          options.onEvent?.(event);
        } catch {
          /* Observers cannot interrupt reads. */
        }
      }
    },
  };
  const storage = () =>
    createPolicyStorage(async (fetch) => {
      let finding = true;
      const client = await createPodClient({
        storage: options.storageRoot,
        // A check of a resource always asks; only finding the services is shared.
        fetch: (input, init) => (finding ? discovery : fetch)(input, init),
        signal: controller.signal,
      });
      finding = false;
      return client.storage;
    }, transport);
  const invalidationDeps = async () => {
    const store = (await meta()).withFence(check);
    const client = await storage();
    check();
    return { cache: store.bytes, meta: store, storage: client, broadcast, now, beforeChange };
  };
  let checking: Promise<void> | undefined;
  /** Check what is kept and was not confirmed lately. Starting and connecting both ask for it. */
  const checkOlder = () => {
    checking ??= (async () => {
      const before = now() - CHECKED_MS;
      const rows = await (await meta()).getAll();
      const older = rows.filter((row) => row.fetchedAt <= before).map((row) => row.url);
      if (older.length) await resyncSweep(await invalidationDeps(), new Set(older));
    })().finally(() => {
      checking = undefined;
    });
    return checking;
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
  /** Before a change is sent: is what the app learnt from saved answers still so? */
  const compared = async (): Promise<void> => {
    if (before) {
      await before.compared();
      before = undefined;
    }
    if (!saved || !alone) return;
    comparing ??= saved.stillTrue().then(
      (same) => {
        if (!same) options.onOutdated?.();
        return same;
      },
      (error) => {
        comparing = undefined;
        throw error;
      },
    );
    if (!(await comparing)) throw new TypeError('Failed to fetch');
    check();
  };
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const reads = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (saved && options.savedOnly?.()) {
      alone = true;
      if (!reads) {
        // "Make this folder unless it exists" is how some apps open. It exists.
        if (request.headers.get('if-none-match') === '*') {
          const known = await saved
            .answer(new Request(request.url, { method: 'HEAD' }))
            .catch(() => undefined);
          check();
          if (known?.ok) return new Response(null, { status: 412 });
        }
        // As fetch words it, so that apps treat it as the lost connection it is.
        throw new TypeError('Failed to fetch');
      }
      const answer = await saved.answer(request).catch(() => undefined);
      check();
      request.signal.throwIfAborted();
      if (options.savedOnly()) return answer ?? transport(request);
      // The network came back meanwhile: ask it instead.
    }
    if (!reads) {
      await compared();
      let response: Response;
      try {
        response = await transport(request);
      } catch (error) {
        // The answer is lost, but the change may have been made.
        saved?.wrote(request.url);
        throw error;
      }
      if (response.ok) saved?.wrote(request.url, request.method === 'DELETE');
      else if (response.status >= 500) saved?.wrote(request.url);
      return response;
    }
    const ticket = saved?.sending() ?? 0;
    const response =
      request.method === 'OPTIONS' ? await transport(request) : await readLive(request);
    saved?.remember(request, response, ticket);
    return response;
  };
  const adapter: PageCache = {
    fetch: async (input, init) => {
      check();
      busy++;
      try {
        return await send(input, init);
      } finally {
        busy--;
        rest();
      }
    },
    compared,
    notify: async (frame) => {
      check();
      if (boundary.isWithinStorage(frame.object)) {
        if (frame.type === 'Delete') saved?.deleted(frame.object);
        else saved?.changed(frame.object);
      }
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
      if (!isOnline() || retired) return Promise.resolve();
      // Again on each start: a page that was without a network has reads left to finish.
      void saved?.start().catch(() => {});
      // Early, so that an app learns of it before someone saves.
      if (!options.savedOnly?.()) void compared().catch(() => {});
      if (starting) {
        void checkOlder().catch(() => {});
        return starting;
      }
      starting = (async () => {
        const client =
          options.notificationsClient ??
          createNotifications({
            storage: await storage(),
            fetch: discovery,
          });
        check();
        notificationClient = client;
        const opened = await client.subscribe([options.storageRoot], {
          depth: 'recursive',
          signal: watching.signal,
        });
        if (closed || retired || !options.usable()) {
          await opened.close();
          return;
        }
        subscription = opened;
        wire(opened, checkOlder, () => adapter.resync());
        // The app is reading what it opens with: let that go first, one check at a time.
        await checkOlder().catch(() => {});
        for (const row of await (await meta()).getAll()) void watch(row.url);
      })().catch(() => {
        starting = undefined;
      });
      return starting;
    },
    retire: (graceMs, rested) => {
      if (closed || retired) return;
      retired = { graceMs, rested };
      rest();
      watching.abort();
      void subscription?.close().catch(() => {});
      for (const resource of resources) void resource.close().catch(() => {});
    },
    close: () => {
      if (closed) return;
      closed = true;
      clearTimeout(resting);
      watching.abort();
      saved?.close();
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
