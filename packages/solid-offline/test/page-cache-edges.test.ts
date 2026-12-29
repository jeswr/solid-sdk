// AUTHORED-BY Claude Opus 5.5
/** Page cache edges: resource watches racing close or failing, HEAD without a store, start. */
import {
  createNotifications,
  type NotificationsClient,
  type Subscription,
} from '@jeswr/pod-notifications';
import { createSolidBackend } from '@jeswr/storage-client/solid';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cacheProvenance } from '../src/cache-policy.js';
import { MetadataStore } from '../src/metadata-store.js';
import { createPageCache, type PageCache } from '../src/page-cache.js';

vi.mock('@jeswr/storage-client', async (original) => ({
  ...(await original<typeof import('@jeswr/storage-client')>()),
  createPodClient: vi.fn(async (options: { storage: string; fetch: typeof globalThis.fetch }) => ({
    storage: createSolidBackend({ root: options.storage, fetch: options.fetch }),
  })),
}));

vi.mock('@jeswr/pod-notifications', async (original) => {
  const actual = await original<typeof import('@jeswr/pod-notifications')>();
  return { ...actual, createNotifications: vi.fn(actual.createNotifications) };
});

const root = 'https://pod.example/alice/';
const url = `${root}doc`;
const webId = `${root}profile#me`;
const cleanups: PageCache[] = [];
afterEach(() => {
  for (const cache of cleanups.splice(0)) cache.close();
  vi.restoreAllMocks();
});

function subscription(close = vi.fn(async () => {})): Subscription {
  return { on: () => () => {}, close } as unknown as Subscription;
}
function make(options: { client?: NotificationsClient; idb?: IDBFactory } = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response('body', { headers: { etag: 'v1', 'content-type': 'text/turtle' } }),
  );
  const cache = createPageCache({
    webId,
    storageRoot: root,
    fetch,
    usable: () => true,
    indexedDB: options.idb ?? new IDBFactory(),
    isOnline: () => true,
    ...(options.client ? { notificationsClient: options.client } : {}),
  });
  cleanups.push(cache);
  return { cache, fetch };
}

it('closes a resource subscription that opens after the cache closed', async () => {
  const lateClose = vi.fn(async () => {});
  let release: ((value: Subscription) => void) | undefined;
  const subscribe = vi
    .fn()
    .mockResolvedValueOnce(subscription())
    .mockImplementationOnce(
      () =>
        new Promise<Subscription>((resolve) => {
          release = resolve;
        }),
    );
  const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
  await cache.start();
  await cache.fetch(url);
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
  cache.close();
  release?.(subscription(lateClose));
  await vi.waitFor(() => expect(lateClose).toHaveBeenCalledOnce());
});

it('starts again without harm when what it keeps cannot be read then', async () => {
  const subscribe = vi.fn().mockResolvedValue(subscription());
  const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
  await cache.start();
  const reading = vi
    .spyOn(MetadataStore.prototype, 'getAll')
    .mockRejectedValue(new Error('Disk failure'));
  await cache.start();
  await vi.waitFor(() => expect(reading).toHaveBeenCalled());
  expect(subscribe).toHaveBeenCalledOnce();
});

it('retries a resource watch whose subscription failed', async () => {
  const subscribe = vi
    .fn()
    .mockResolvedValueOnce(subscription())
    .mockRejectedValueOnce(new Error('refused'))
    .mockResolvedValue(subscription());
  const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
  await cache.start();
  await cache.fetch(url);
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
  // The failed topic is forgotten, so the next read watches it again.
  await vi.waitFor(async () => {
    await cache.fetch(url);
    expect(subscribe).toHaveBeenCalledTimes(3);
  });
});

it('passes a HEAD through without provenance when IndexedDB is unavailable', async () => {
  const idb = new IDBFactory();
  vi.spyOn(idb, 'open').mockImplementation(() => {
    throw new Error('Unavailable');
  });
  const { cache, fetch } = make({ idb });
  const response = await cache.fetch(url, { method: 'HEAD' });
  expect(response.status).toBe(200);
  expect(cacheProvenance(response)).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

it('shares one start between concurrent callers', async () => {
  const subscribe = vi.fn(async () => subscription());
  const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
  await Promise.all([cache.start(), cache.start()]);
  expect(subscribe).toHaveBeenCalledOnce();
});

it('builds its own notifications client over the authenticated transport', async () => {
  const { cache } = make();
  await expect(cache.start()).resolves.toBeUndefined();
  expect(createNotifications).toHaveBeenCalledOnce();
  expect(createNotifications).toHaveBeenCalledWith({
    storage: expect.objectContaining({ read: expect.any(Function) }),
    fetch: expect.any(Function),
  });
});

/** A subscription whose events the test raises by hand. */
function wired(close = vi.fn(async () => {})) {
  const handlers = new Map<string, (event: unknown) => void>();
  const opened = {
    on: (event: string, handler: (event: unknown) => void) => {
      handlers.set(event, handler);
      return () => {};
    },
    close,
  } as unknown as Subscription;
  return { opened, close, raise: (name: string, event?: unknown) => handlers.get(name)?.(event) };
}

describe('background work that fails', () => {
  // Vitest fails the run on an unhandled rejection, so these also prove each one is contained.
  it('keeps serving when event handling cannot read the store', async () => {
    const live = wired();
    const subscribe = vi.fn(async () => live.opened);
    const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
    const rows = MetadataStore.prototype.getAll;
    const getAll = vi.spyOn(MetadataStore.prototype, 'getAll');
    // The start reads its rows, then its first sweep fails; so does each event's sweep.
    getAll
      .mockImplementationOnce(function (this: MetadataStore) {
        return rows.call(this);
      })
      .mockRejectedValue(new Error('store unavailable'));
    await cache.start();
    expect(getAll).toHaveBeenCalledTimes(2);
    live.raise('resync');
    await vi.waitFor(() => expect(getAll).toHaveBeenCalledTimes(3));
    await expect(cache.resync()).rejects.toThrow('store unavailable');
    const calls = getAll.mock.calls.length;
    live.raise('state', 'live');
    await vi.waitFor(() => expect(getAll.mock.calls.length).toBeGreaterThan(calls));
    await expect(cache.resync()).rejects.toThrow('store unavailable');
    expect(await (await cache.fetch(url)).text()).toBe('body');
  });

  it('ignores a change that arrives after the cache closed', async () => {
    const live = wired();
    const subscribe = vi.fn(async () => live.opened);
    const { cache, fetch } = make({ client: { subscribe } as unknown as NotificationsClient });
    await cache.start();
    cache.close();
    live.raise('change', { type: 'Update', object: url });
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('closes every subscription even when closing them fails', async () => {
    const refuse = () => vi.fn(() => Promise.reject(new Error('close refused')));
    const root = wired(refuse());
    const resource = wired(refuse());
    const subscribe = vi.fn().mockResolvedValueOnce(root.opened).mockResolvedValue(resource.opened);
    const { cache } = make({ client: { subscribe } as unknown as NotificationsClient });
    await cache.start();
    await cache.fetch(url);
    // The resource is retained once its own sweep has started.
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
    await cache.resync();
    cache.close();
    expect(root.close).toHaveBeenCalledOnce();
    expect(resource.close).toHaveBeenCalledOnce();
  });

  it('closes and purges an account whose database never opened', async () => {
    const idb = new IDBFactory();
    vi.spyOn(idb, 'open').mockImplementationOnce(() => {
      throw new Error('Unavailable');
    });
    const { cache } = make({ idb });
    await cache.fetch(url);
    await expect(cache.logout()).resolves.toBeDefined();
    await expect(cache.fetch(url)).rejects.toThrow('Sign in to continue');
  });
});
