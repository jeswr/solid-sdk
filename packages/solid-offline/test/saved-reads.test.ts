// AUTHORED-BY Claude Opus 5.6
/** What a phone shows when it opens without a network: the last answer to everything it read. */
import type { NotificationsClient, Subscription } from '@jeswr/pod-notifications';
import { createSolidBackend } from '@jeswr/storage-client/solid';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cacheProvenance } from '../src/cache-policy.js';
import { MetadataStore } from '../src/metadata-store.js';
import { createPageCache, type PageCache } from '../src/page-cache.js';
import { createSavedReads, READ_BACK_MS, type SavedReadsOptions } from '../src/saved-reads.js';
import { failedBody } from './mocks.js';

vi.mock('@jeswr/storage-client', async (original) => ({
  ...(await original<typeof import('@jeswr/storage-client')>()),
  createPodClient: vi.fn(async (options: { storage: string; fetch: typeof globalThis.fetch }) => ({
    storage: createSolidBackend({ root: options.storage, fetch: options.fetch }),
  })),
}));

const root = 'https://pod.example/alice/';
const url = `${root}notes/one`;
const webId = `${root}profile#me`;
const caches: PageCache[] = [];
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
  for (const cache of caches.splice(0)) cache.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A pod by address, and a phone that opens it with or without a network. */
function phone(idb = new IDBFactory()) {
  const pod = new Map<string, { body: string; status?: number; headers?: HeadersInit }>();
  let at = 1;
  const state = { savedOnly: false, online: true, outdated: vi.fn() };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (!state.online) throw new TypeError('Load failed');
    const request = new Request(input, init);
    if (request.method === 'PUT') {
      pod.set(request.url, { body: await request.text() });
      return new Response(null, { status: 201 });
    }
    if (request.method === 'DELETE') {
      pod.delete(request.url);
      return new Response(null, { status: 205 });
    }
    const found = pod.get(request.url) ?? { body: '', status: 404 };
    const empty = request.method === 'HEAD' || found.status === 204;
    return new Response(empty ? null : found.body, {
      status: found.status ?? 200,
      headers: found.headers ?? { etag: `"${found.body}"`, 'content-type': 'text/turtle' },
    });
  });
  const open = (after?: PageCache, notificationsClient?: NotificationsClient) => {
    const cache = createPageCache({
      ...(after && { after }),
      ...(notificationsClient && { notificationsClient }),
      webId,
      storageRoot: root,
      fetch,
      usable: () => true,
      savedOnly: () => state.savedOnly,
      onOutdated: state.outdated,
      isOnline: () => state.online,
      indexedDB: idb,
      now: () => at++,
    });
    caches.push(cache);
    return cache;
  };
  const rows = async () => {
    const store = await MetadataStore.open(webId, idb);
    const all = await store.getReads();
    store.close();
    return all;
  };
  const shared = async () => {
    const store = await MetadataStore.open(webId, idb);
    const all = await store.getAll();
    store.close();
    return all;
  };
  return {
    idb,
    shared,
    pod,
    fetch,
    open,
    rows,
    state,
    /** Saving happens beside the read: wait until this many are kept. */
    kept: (count: number) =>
      vi.waitFor(async () => expect(await rows()).toHaveLength(count), { interval: 1 }),
    /** The network is back. */
    back() {
      state.savedOnly = false;
      state.online = true;
      fetch.mockClear();
    },
    /** Launch again without a network. */
    away() {
      state.savedOnly = true;
      state.online = false;
      fetch.mockClear();
      return open();
    },
  };
}
const fresh = { cache: 'no-store' } as const;

it('opens with every kind of read an app makes, and sends nothing', async () => {
  const h = phone();
  h.pod.set(url, { body: 'note' });
  h.pod.set(`${root}list`, { body: 'list' });
  const description = 'https://pod.example/.well-known/solid';
  h.pod.set(description, { body: 'description' });
  const cache = h.open();
  await cache.fetch(url, { method: 'HEAD' });
  await cache.fetch(url, fresh);
  await cache.fetch(url, { headers: { 'cache-control': 'no-store', accept: 'text/plain' } });
  await cache.fetch(`${url}.acl`, { method: 'HEAD' });
  await cache.fetch(`${root}list`);
  await cache.fetch(description);
  await h.kept(5);
  const away = h.away();
  const head = await away.fetch(url, { method: 'HEAD' });
  expect([head.status, head.headers.get('etag'), head.body]).toEqual([200, '"note"', null]);
  const note = await away.fetch(url, { ...fresh, headers: { accept: 'application/ld+json' } });
  expect(await note.text()).toBe('note');
  expect(cacheProvenance(note)).toBe('stale');
  expect(note.headers.get('x-offline')).toBe('stale');
  expect((await away.fetch(`${url}.acl`, { method: 'HEAD' })).status).toBe(404);
  // An ordinary read is held by the shared cache, once.
  expect(await (await away.fetch(`${root}list`, fresh)).text()).toBe('list');
  expect((await away.fetch(`${root}list`, { method: 'HEAD' })).headers.get('etag')).toBe('"list"');
  expect(await (await away.fetch(description)).text()).toBe('description');
  expect((await away.fetch(url, { headers: { 'if-none-match': '"note"' } })).status).toBe(304);
  expect(h.fetch).not.toHaveBeenCalled();
});

it('refuses changes as a lost connection, and leaves what was never read to the network', async () => {
  const h = phone();
  const away = h.away();
  await expect(away.fetch(url, { method: 'PUT', body: 'x' })).rejects.toThrow(TypeError);
  expect(h.fetch).not.toHaveBeenCalled();
  await expect(away.fetch(url)).rejects.toThrow('Load failed');
  await expect(away.fetch(url, { headers: { range: 'bytes=0-1' } })).rejects.toThrow('Load failed');
  await expect(away.fetch('https://other.example/x')).rejects.toThrow('Load failed');
});

it('never answers from the device once the network is there', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  await h.open().fetch(url, fresh);
  await h.kept(1);
  const cache = h.away();
  expect(await (await cache.fetch(url, fresh)).text()).toBe('old');
  h.pod.set(url, { body: 'new' });
  h.state.savedOnly = false;
  await expect(cache.fetch(url, fresh)).rejects.toThrow('Load failed');
  await expect(cache.fetch(url, { method: 'HEAD' })).rejects.toThrow('Load failed');
  h.state.online = true;
  expect(await (await cache.fetch(url, fresh)).text()).toBe('new');
});

it('answers with whichever read is the newest', async () => {
  const h = phone();
  h.pod.set(url, { body: 'first' });
  const cache = h.open();
  await cache.fetch(url);
  h.pod.set(url, { body: 'second' });
  await cache.fetch(url, fresh);
  await h.kept(1);
  let away = h.away();
  expect(await (await away.fetch(url)).text()).toBe('second');
  expect((await away.fetch(url, { method: 'HEAD' })).headers.get('etag')).toBe('"second"');
  h.state.savedOnly = false;
  h.state.online = true;
  h.pod.set(url, { body: 'third' });
  await cache.fetch(url, { method: 'HEAD' });
  await h.kept(2);
  await cache.fetch(url);
  away = h.away();
  expect(await (await away.fetch(url, fresh)).text()).toBe('third');
  // The shared cache's own bytes can be gone while its record is still there.
  vi.spyOn(MetadataStore.prototype, 'bytes', 'get').mockReturnValue({
    match: async () => undefined,
  } as never);
  expect(await (await away.fetch(url, fresh)).text()).toBe('second');
});

it('reads back what this account changed, with its folder', async () => {
  const h = phone();
  h.pod.set(url, { body: 'before' });
  h.pod.set(`${root}notes/`, { body: 'one' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await cache.fetch(`${root}notes/`, fresh);
  await h.kept(2);
  h.pod.set(`${root}notes/`, { body: 'one, edited' });
  for (const body of ['a', 'ab', 'after']) await cache.fetch(url, { method: 'PUT', body });
  await vi.waitFor(async () => expect((await h.rows()).every(({ due }) => due)).toBe(true));
  h.fetch.mockClear();
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  await vi.waitFor(async () => expect((await h.rows()).some(({ due }) => due)).toBe(false));
  // Once each, not once for every change.
  expect(h.fetch).toHaveBeenCalledTimes(2);
  const away = h.away();
  expect(await (await away.fetch(url)).text()).toBe('after');
  expect(await (await away.fetch(`${root}notes/`)).text()).toBe('one, edited');
});

it('reads back the folder above a deleted folder, and nothing after closing', async () => {
  const h = phone();
  h.pod.set(root, { body: 'notes' });
  const cache = h.open();
  await cache.fetch(root, fresh);
  await h.kept(1);
  h.pod.set(root, { body: 'empty' });
  await cache.fetch(`${root}notes/`, { method: 'DELETE' });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(new TextDecoder().decode((await h.rows())[0]?.body)).toBe('empty');
  });
  // A change of the storage itself has no folder above it.
  await cache.fetch(root, { method: 'PUT', body: 'x' });
  let answer!: (response: Response) => void;
  h.fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const late = cache.fetch(root, { method: 'PUT', body: 'y' });
  await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
  cache.close();
  h.fetch.mockClear();
  answer(new Response(null, { status: 201 }));
  await expect(late).rejects.toThrow('Sign in');
  await cache.notify({ type: 'Update', object: root }).catch(() => {});
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  expect(h.fetch).not.toHaveBeenCalled();
});

it('finishes on the next start what a closed page left', async () => {
  const h = phone();
  h.pod.set(url, { body: 'before' });
  const first = h.open();
  await first.fetch(url, fresh);
  await h.kept(1);
  await first.fetch(url, { method: 'PUT', body: 'after' });
  await vi.waitFor(async () => expect((await h.rows())[0]?.due).toBe(true));
  first.close();
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  expect((await h.rows())[0]?.due).toBe(true);
  const next = h.open();
  void next.start();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect((await h.rows())[0]?.due).toBeUndefined();
  });
  expect(new TextDecoder().decode((await h.rows())[0]?.body)).toBe('after');
});

it('waits for the network before it reads back, and keeps the copy when the server fails', async () => {
  const h = phone();
  h.pod.set(url, { body: 'before' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await h.kept(1);
  await cache.fetch(url, { method: 'PUT', body: 'after' });
  await vi.waitFor(async () => expect((await h.rows())[0]?.due).toBe(true));
  h.state.online = false;
  h.fetch.mockClear();
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  expect(h.fetch).not.toHaveBeenCalled();
  h.state.online = true;
  h.fetch.mockResolvedValueOnce(new Response(null, { status: 502 }));
  await cache.notify({ type: 'Update', object: url });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(h.fetch).toHaveBeenCalledOnce();
  });
  expect((await h.rows())[0]).toMatchObject({ due: true, status: 200 });
  h.fetch.mockResolvedValueOnce(new Response('try later', { status: 503 }));
  await cache.notify({ type: 'Update', object: url });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });
  expect((await h.rows())[0]).toMatchObject({ due: true, status: 200 });
});

it('drops what it kept once access is refused or the thing is gone', async () => {
  const h = phone();
  h.pod.set(url, { body: 'private' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await cache.fetch(url, { ...fresh, headers: { accept: 'text/plain' } });
  await h.kept(2);
  h.pod.set(url, { body: 'no', status: 403 });
  await cache.fetch(url);
  await h.kept(0);
  h.pod.set(url, { body: 'gone', status: 410 });
  await cache.fetch(url, fresh);
  await h.kept(1);
  await cache.fetch(url, { method: 'HEAD' });
  await h.kept(2);
  expect((await h.away().fetch(url, fresh)).status).toBe(410);
});

it('keeps only what the server lets a person keep', async () => {
  const h = phone();
  const keep = (headers: HeadersInit, status = 200) =>
    h.pod.set(url, { body: 'x', headers, status });
  const cache = h.open();
  keep({ 'cache-control': 'private', 'set-cookie': 'a=b', dpop: 'proof' });
  await cache.fetch(url);
  await h.kept(1);
  const headers = new Headers((await h.rows())[0]?.headers);
  expect(headers.get('cache-control')).toBe('private');
  for (const name of ['set-cookie', 'dpop', 'x-solid-offline-cache'])
    expect(headers.has(name)).toBe(false);
  await cache.fetch(url, { method: 'HEAD' });
  await h.kept(2);
  keep({ 'cache-control': 'no-store' });
  await cache.fetch(url, fresh);
  await h.kept(1);
  await cache.fetch(url, { method: 'HEAD' });
  await h.kept(0);
  keep({ vary: '*' });
  await cache.fetch(url, fresh);
  keep({}, 500);
  await cache.fetch(url, fresh);
  const redirected = new Response('x');
  Object.defineProperty(redirected, 'redirected', { value: true });
  h.fetch.mockResolvedValueOnce(redirected);
  await cache.fetch(url, fresh);
  await cache.fetch('https://pod.example/.well-known/openid-configuration', fresh);
  await cache.fetch(`${root}.notifications/x`, fresh);
  keep({}, 204);
  await cache.fetch(url, fresh);
  await h.kept(1);
  expect((await h.away().fetch(url)).status).toBe(204);
});

it('keeps answering from the network when the device cannot save', async () => {
  const h = phone();
  h.pod.set(url, { body: 'note' });
  const cache = h.open();
  const fail = async () => {
    throw new Error('Disk full');
  };
  vi.spyOn(MetadataStore.prototype, 'putRead').mockImplementation(fail);
  vi.spyOn(MetadataStore.prototype, 'updateReads').mockImplementation(fail);
  vi.spyOn(MetadataStore.prototype, 'getReads').mockImplementation(fail);
  expect(await (await cache.fetch(url, fresh)).text()).toBe('note');
  expect((await cache.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
  expect((await cache.fetch(`${root}missing`, fresh)).status).toBe(404);
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  await cache.start();
  await expect(h.away().fetch(url)).rejects.toThrow('Load failed');
});

it('works from the network alone when the device refuses its storage', async () => {
  const refused = {
    open: () => {
      throw new DOMException('Blocked', 'SecurityError');
    },
  } as unknown as IDBFactory;
  const h = phone(refused);
  h.pod.set(url, { body: 'note' });
  const subscription = { on: () => () => {}, close: async () => {} } as unknown as Subscription;
  const cache = h.open(undefined, {
    subscribe: async () => subscription,
  } as unknown as NotificationsClient);
  await cache.start();
  await cache.start();
  expect(await (await cache.fetch(url, fresh)).text()).toBe('note');
  expect((await cache.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
  expect((await cache.fetch(url, { method: 'DELETE' })).ok).toBe(true);
  const rested = vi.fn();
  cache.retire(1, rested);
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  expect(rested).toHaveBeenCalled();
  // Alone, it can't tell whether the folder is there, so that is a lost connection too.
  const make = { method: 'PUT', headers: { 'if-none-match': '*' }, body: '' };
  await expect(h.away().fetch(`${root}forms/`, make)).rejects.toThrow(TypeError);
});

it('takes only a link to access rules for one, and an answer that broke off for no answer', async () => {
  const h = phone();
  h.pod.set(url, { body: 'note', headers: { link: '<one.meta>; rel="describedby"' } });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await h.kept(1);
  h.fetch.mockResolvedValueOnce(new Response(null, { status: 201 }));
  h.fetch.mockResolvedValueOnce(new Response(failedBody(), { status: 503 }));
  await cache.fetch(url, { method: 'PUT', body: 'x' });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });
  const away = h.away();
  expect(await (await away.fetch(url)).text()).toBe('note');
  // Nothing it said was about access, so the first change is sent without asking again.
  h.back();
  expect((await away.fetch(url, { method: 'PUT', body: 'y' })).ok).toBe(true);
  expect(h.fetch).toHaveBeenCalledOnce();
});

it('takes no more notice of changes once it is closed', async () => {
  const open = vi.fn(async () => {
    throw new Error('Unused');
  });
  const reads = createSavedReads({ open } as unknown as SavedReadsOptions);
  reads.changed(url);
  expect(open).toHaveBeenCalledOnce();
  reads.close();
  reads.changed(url);
  reads.deleted(url);
  expect(open).toHaveBeenCalledOnce();
});

it('forgets everything at sign-out', async () => {
  const h = phone();
  h.pod.set(url, { body: 'note' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await h.kept(1);
  await cache.logout();
  await expect(cache.fetch(url)).rejects.toThrow('Sign in');
  await expect(h.away().fetch(url)).rejects.toThrow('Load failed');
});

it('keeps what a person named like a sign-in address, and never a sign-in address itself', async () => {
  const h = phone();
  const own = [`${root}wallet/credentials/`, `${root}notes/authors`, `${root}notes/login`];
  for (const address of own) h.pod.set(address, { body: address });
  const never = [
    `${root}idp/token`,
    `${root}api/auth/session`,
    `${root}login`,
    `${root}%6Cogin/x`,
    `${root}.account/x`,
    `${root}notes/%ZZ`,
  ];
  for (const address of never) h.pod.set(address, { body: address });
  h.pod.set(`${root}notes/one?token=x`, { body: 'token' });
  const cache = h.open();
  for (const address of [...own, ...never, `${root}notes/one?token=x`])
    await cache.fetch(address, fresh);
  await cache.fetch(own[1] as string);
  await h.kept(own.length);
  const away = h.away();
  for (const address of own) expect(await (await away.fetch(address)).text()).toBe(address);
  for (const address of never) await expect(away.fetch(address)).rejects.toThrow('Load failed');
});

it('tells an app that makes its folder on opening that the folder is there', async () => {
  const h = phone();
  h.pod.set(`${root}forms/`, { body: 'forms' });
  const cache = h.open();
  await cache.fetch(`${root}forms/`, { method: 'HEAD' });
  await cache.fetch(`${root}gone/`, { method: 'HEAD' });
  await h.kept(2);
  const away = h.away();
  const make = { method: 'PUT', headers: { 'if-none-match': '*' }, body: '' };
  expect((await away.fetch(`${root}forms/`, make)).status).toBe(412);
  await expect(away.fetch(`${root}gone/`, make)).rejects.toThrow(TypeError);
  await expect(away.fetch(`${root}unknown/`, make)).rejects.toThrow(TypeError);
  expect(h.fetch).not.toHaveBeenCalled();
});

it('knows what the server allows, which an app asks before anything else', async () => {
  const h = phone();
  h.pod.set(root, { body: 'root', headers: { allow: 'GET, PUT', etag: '"root"' } });
  const cache = h.open();
  await cache.fetch(root);
  await cache.fetch(root, { method: 'OPTIONS' });
  // An address that cannot be asked says nothing about reading it.
  h.pod.set(url, { body: 'note' });
  await cache.fetch(url, fresh);
  h.pod.set(url, { body: '', status: 404 });
  await cache.fetch(url, { method: 'OPTIONS' });
  await h.kept(3);
  const away = h.away();
  const answer = await away.fetch(root, { method: 'OPTIONS' });
  expect([answer.status, answer.headers.get('allow')]).toEqual([200, 'GET, PUT']);
  expect(await (await away.fetch(url)).text()).toBe('note');
  expect((await away.fetch(url, { method: 'HEAD' })).status).toBe(200);
  expect(h.fetch).not.toHaveBeenCalled();
});

it('drops the shared copy too once anything about it is refused', async () => {
  const refusals: [string, RequestInit][] = [
    ['a fresh read', fresh],
    ['a check', { method: 'HEAD' }],
    ['another format', { headers: { accept: 'application/ld+json' } }],
  ];
  for (const [name, init] of refusals) {
    const h = phone();
    h.pod.set(url, { body: 'secret' });
    const cache = h.open();
    await cache.fetch(url);
    h.pod.set(url, { body: 'no', status: 403, headers: { 'cache-control': 'no-store' } });
    expect((await cache.fetch(url, init)).status, name).toBe(403);
    await vi.waitFor(async () =>
      expect((await h.shared()).map(({ status }) => status)).toEqual([]),
    );
    await expect(h.away().fetch(url), name).rejects.toThrow('Load failed');
  }
});

it('does not let a slow answer bring back what was refused or changed meanwhile', async () => {
  const h = phone();
  /** A read whose answer is there, but whose body is still on its way. */
  const slow = (cache: PageCache, text: string) => {
    let end = () => {};
    h.fetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(body) {
            end = () => {
              body.enqueue(new TextEncoder().encode(text));
              body.close();
            };
          },
        }),
        { headers: { etag: '"slow"', 'content-type': 'text/turtle' } },
      ),
    );
    return cache.fetch(url, fresh).then(() => () => end());
  };
  const cache = h.open();
  let finish = await slow(cache, 'secret');
  h.pod.set(url, { body: 'no', status: 403 });
  await cache.fetch(url, fresh);
  await h.kept(1);
  finish();
  await cache.fetch(`${root}other`, fresh);
  await h.kept(2);
  expect((await h.rows()).find((row) => row.url === url)?.status).toBe(403);
  // The other way round: an old refusal does not remove what was allowed after it.
  let refuse!: (response: Response) => void;
  h.fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      refuse = resolve;
    }),
  );
  const late = cache.fetch(url, fresh);
  await vi.waitFor(() => expect(h.fetch.mock.calls.length).toBeGreaterThan(3));
  h.pod.set(url, { body: 'allowed again' });
  await cache.fetch(url, fresh);
  await vi.waitFor(async () =>
    expect((await h.rows()).find((row) => row.url === url)?.status).toBe(200),
  );
  refuse(new Response('no', { status: 403 }));
  await late;
  expect((await h.rows()).find((row) => row.url === url)?.status).toBe(200);
  // Changed while its body was arriving: kept, but read back.
  finish = await slow(cache, 'before the change');
  await cache.fetch(url, { method: 'PUT', body: 'after' });
  finish();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    const row = (await h.rows()).find((one) => one.url === url);
    expect([new TextDecoder().decode(row?.body), row?.due]).toEqual(['after', undefined]);
  });
});

it('shows its own edits and deletions later, without any change notice', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  h.pod.set(`${root}notes/`, { body: 'one' });
  const cache = h.open();
  await cache.fetch(url);
  await cache.fetch(`${root}notes/`);
  await cache.fetch(url, { method: 'PUT', body: 'new' });
  await vi.waitFor(async () =>
    expect((await h.shared()).every(({ fetchedAt }) => fetchedAt === 0)).toBe(true),
  );
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect((await h.shared()).some(({ fetchedAt }) => fetchedAt === 0)).toBe(false);
  });
  expect(await (await h.away().fetch(url)).text()).toBe('new');
  h.state.savedOnly = false;
  h.state.online = true;
  h.pod.set(`${root}notes/`, { body: 'none' });
  await cache.fetch(url, { method: 'DELETE' });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect((await h.shared()).map((row) => [row.url, row.fetchedAt > 0])).toEqual([
      [`${root}notes/`, true],
    ]);
  });
  const away = h.away();
  await expect(away.fetch(url)).rejects.toThrow('Load failed');
  expect(await (await away.fetch(`${root}notes/`)).text()).toBe('none');
});

it.each([
  ['its answer was lost', new TypeError('Load failed')],
  ['the server failed', new Response(null, { status: 502 })],
])('reads a change back when %s, and after the network returns', async (_, outcome) => {
  const h = phone();
  h.pod.set(url, { body: 'before' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await h.kept(1);
  void cache.start();
  if (outcome instanceof Error) h.fetch.mockRejectedValueOnce(outcome);
  else h.fetch.mockResolvedValueOnce(outcome);
  await cache.fetch(url, { method: 'PUT', body: 'after' }).catch(() => {});
  h.pod.set(url, { body: 'after' });
  await vi.waitFor(async () => expect((await h.rows())[0]?.due).toBe(true));
  h.state.online = false;
  await vi.advanceTimersByTimeAsync(READ_BACK_MS);
  h.state.online = true;
  void cache.start();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect((await h.rows())[0]?.due).toBeUndefined();
  });
  expect(new TextDecoder().decode((await h.rows())[0]?.body)).toBe('after');
});

it('drops what it kept when it hears of a deletion, and refuses a change that was refused', async () => {
  const h = phone();
  h.pod.set(url, { body: 'note' });
  const cache = h.open();
  await cache.fetch(url, { method: 'HEAD' });
  await h.kept(1);
  h.fetch.mockResolvedValueOnce(new Response(null, { status: 412 }));
  await cache.fetch(url, { method: 'PUT', body: 'x' });
  expect((await h.rows())[0]?.due).toBeUndefined();
  await cache.notify({ type: 'Delete', object: url });
  await h.kept(0);
  await cache.notify({ type: 'Update', object: 'https://other.example/x' });
});

it('keeps nothing beside the shared cache unless it may open without a network', async () => {
  const h = phone();
  h.pod.set(url, { body: 'x', headers: { 'cache-control': 'private' } });
  const cache = createPageCache({
    webId,
    storageRoot: root,
    fetch: h.fetch,
    usable: () => true,
    isOnline: () => true,
    indexedDB: h.idb,
  });
  caches.push(cache);
  await cache.fetch(url);
  await cache.fetch(url, { method: 'HEAD' });
  await cache.fetch(url, { method: 'PUT', body: 'y' });
  await cache.notify({ type: 'Delete', object: url });
  await cache.start();
  expect(await h.rows()).toEqual([]);
});

it('lets go of old reads, and of the oldest beyond a size', async () => {
  const h = phone();
  const cache = h.open();
  for (const name of ['a', 'b', 'c']) {
    h.pod.set(`${root}${name}`, { body: name.repeat(10) });
    await cache.fetch(`${root}${name}`, fresh);
  }
  await h.kept(3);
  const store = await MetadataStore.open(webId, h.idb);
  const [first] = await store.getReads(`${root}a`);
  await store.updateReads(`${root}c`, (row) => ({ ...row, due: true }));
  expect(await store.pruneReads(0, 20)).toEqual([`${root}c`]);
  expect((await store.getReads()).map((row) => row.url)).toEqual([`${root}b`, `${root}c`]);
  expect(await store.pruneReads(Number.MAX_SAFE_INTEGER, 20)).toEqual([]);
  expect(await store.getReads()).toEqual([]);
  expect(first).toBeDefined();
  store.close();
});

const rules = (who: string) => `<#owner> <http://www.w3.org/ns/auth/acl#agent> <${who}>.`;
/** A folder with its access rules, wherever the server keeps them, read by an app that opened. */
async function guarded(link = '<notes/.rules>; rel="acl"') {
  const h = phone();
  const folder = `${root}notes/`;
  h.pod.set(folder, { body: 'one', headers: { etag: '"one"', link } });
  h.pod.set(`${folder}.rules`, { body: rules(webId) });
  h.pod.set(`${folder}one.acl`, { body: '', status: 404 });
  const cache = h.open();
  for (const address of [folder, `${folder}.rules`, `${folder}one.acl`])
    await cache.fetch(address, fresh);
  await h.kept(3);
  const away = h.away();
  for (const address of [folder, `${folder}.rules`, `${folder}one.acl`])
    await away.fetch(address, fresh);
  return { ...h, away, folder };
}

it('goes on with the same session once the access rules turn out to be the same', async () => {
  const h = await guarded();
  h.back();
  const asked = () => h.fetch.mock.calls.map(([input]) => (input as Request).url).sort();
  await Promise.all([
    h.away.fetch(url, { method: 'PUT', body: 'a' }),
    h.away.fetch(`${root}notes/two`, { method: 'PUT', body: 'b' }),
  ]);
  // The rules and the missing ones, once each, before either change. Not the folder's contents.
  expect(asked().slice(0, 4)).toEqual(
    [`${h.folder}.rules`, `${h.folder}one.acl`, url, `${root}notes/two`].sort(),
  );
  expect(h.state.outdated).not.toHaveBeenCalled();
});

it.each([
  [
    'someone was let in',
    (h: Awaited<ReturnType<typeof guarded>>) =>
      h.pod.set(`${h.folder}.rules`, { body: rules('https://other.example/#me') }),
  ],
  [
    'something got rules of its own',
    (h: Awaited<ReturnType<typeof guarded>>) =>
      h.pod.set(`${h.folder}one.acl`, { body: rules('https://other.example/#me') }),
  ],
])('sends no change after %s while the app was without a network', async (_, change) => {
  const h = await guarded();
  change(h);
  h.back();
  await h.away.start();
  await vi.waitFor(() => expect(h.state.outdated).toHaveBeenCalledOnce());
  await expect(h.away.fetch(url, { method: 'PUT', body: 'x' })).rejects.toThrow(TypeError);
  expect(h.pod.has(url)).toBe(false);
  // Reading goes on.
  expect((await h.away.fetch(h.folder)).ok).toBe(true);
  expect(h.state.outdated).toHaveBeenCalledOnce();
});

it('asks about the access rules again when the server could not be reached', async () => {
  const h = await guarded('<notes/.rules>; rel="http://www.w3.org/ns/solid/acp#accessControl"');
  h.back();
  h.fetch.mockRejectedValueOnce(new TypeError('Load failed'));
  await expect(h.away.fetch(url, { method: 'PUT', body: 'x' })).rejects.toThrow('Load failed');
  expect(h.pod.has(url)).toBe(false);
  // Some servers give no version: what the rules say decides.
  h.pod.set(`${h.folder}.rules`, { body: rules(webId), headers: {} });
  expect((await h.away.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
});

it('asks the server when the network returns during a read', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  await h.open().fetch(url, fresh);
  await h.kept(1);
  const away = h.away();
  h.pod.set(url, { body: 'new' });
  const reading = away.fetch(url);
  h.back();
  expect(await (await reading).text()).toBe('new');
});

it('stores nothing from an ordinary read that a refusal or a save overtook', async () => {
  const h = phone();
  const cache = h.open();
  const slow = async () => {
    let end = () => {};
    h.fetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(body) {
            end = () => {
              body.enqueue(new TextEncoder().encode('early'));
              body.close();
            };
          },
        }),
        { headers: { etag: '"early"', 'content-type': 'text/turtle' } },
      ),
    );
    const sent = h.fetch.mock.calls.length;
    const reading = cache.fetch(url);
    await vi.waitFor(() => expect(h.fetch.mock.calls.length).toBe(sent + 1));
    return { reading, end: () => end() };
  };
  const first = await slow();
  await cache.fetch(url, { method: 'PUT', body: 'saved' });
  first.end();
  expect(await (await first.reading).text()).toBe('saved');
  const second = await slow();
  h.pod.set(url, { body: 'no', status: 403 });
  await cache.fetch(url, { method: 'HEAD' });
  second.end();
  expect((await second.reading).status).toBe(403);
  expect((await h.away().fetch(url)).status).toBe(403);
});

it('is not talked out of a refusal by what the server allows on the address', async () => {
  const h = phone();
  h.pod.set(url, { body: 'secret' });
  const cache = h.open();
  await cache.fetch(url);
  let refuse!: (response: Response) => void;
  h.fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      refuse = resolve;
    }),
  );
  const check = cache.fetch(url, { method: 'HEAD' });
  await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(2));
  await cache.fetch(url, { method: 'OPTIONS' });
  await h.kept(1);
  refuse(new Response(null, { status: 403 }));
  await check;
  await vi.waitFor(async () => expect(await h.shared()).toEqual([]));
});

it('drops the shared copy when reading back finds a refusal', async () => {
  const h = phone();
  h.pod.set(url, { body: 'secret' });
  const cache = h.open();
  await cache.fetch(url);
  await cache.fetch(url, { method: 'HEAD' });
  await cache.fetch(url, { method: 'OPTIONS' });
  await h.kept(2);
  const store = await MetadataStore.open(webId, h.idb);
  await store.updateReads(url, (row) => ({ ...row, due: true }));
  store.close();
  h.pod.set(url, { body: 'no', status: 403 });
  void cache.start();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(await h.shared()).toEqual([]);
    // The check of the shared copy finds it too: wait for the reading back as well.
    const heads = (await h.rows()).filter(({ method }) => method === 'HEAD');
    expect(heads.map(({ status }) => status)).toEqual([403]);
  });
});

it('keeps an answer to be read back when the network fails at that moment', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  const cache = h.open();
  await cache.fetch(url, fresh);
  await h.kept(1);
  await cache.fetch(url, { method: 'PUT', body: 'new' });
  await vi.waitFor(async () => expect((await h.rows())[0]?.due).toBe(true));
  h.fetch.mockClear();
  h.fetch.mockRejectedValue(new TypeError('Load failed'));
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect(h.fetch).toHaveBeenCalled();
  });
  await vi.waitFor(() => expect(h.fetch.mock.settledResults[0]?.type).toBe('rejected'));
  expect((await h.rows())[0]).toMatchObject({ due: true, status: 200 });
});

it('hears of what a closed app was still saving, and rests until something is tried again', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  const cache = h.open();
  await cache.fetch(url);
  const rested = vi.fn();
  cache.retire(30_000, rested);
  cache.retire(1);
  await cache.start();
  await cache.fetch(url, { method: 'PUT', body: 'new' });
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    expect((await h.shared())[0]?.etag).toBe('"new"');
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(rested).toHaveBeenCalledOnce();
  await cache.fetch(url, { method: 'PUT', body: 'again' });
  expect(await (await cache.fetch(url)).text()).toBe('again');
  await vi.advanceTimersByTimeAsync(30_000);
  expect(rested).toHaveBeenCalledTimes(2);
  cache.close();
  await expect(cache.fetch(url)).rejects.toThrow('Sign in');
  expect(await (await h.away().fetch(url)).text()).toBe('again');
});

it('lets go again after a check that outlasts a closed app', async () => {
  const h = phone();
  h.pod.set(url, { body: 'old' });
  const cache = h.open();
  await cache.fetch(url);
  const rested = vi.fn();
  cache.retire(30_000, rested);
  await vi.advanceTimersByTimeAsync(30_000);
  await cache.resync();
  expect(rested).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(rested).toHaveBeenCalledTimes(2);
});

it('never cuts off a save that is slower than the time a closed app gets', async () => {
  const h = phone();
  const cache = h.open();
  let signal: AbortSignal | undefined;
  let finish = (_: Response) => {};
  h.fetch.mockImplementationOnce((input) => {
    signal = (input as Request).signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const rested = vi.fn();
  const saving = cache.fetch(url, { method: 'PUT', body: 'photo' });
  cache.retire(30_000, rested);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(signal?.aborted).toBe(false);
  expect(rested).not.toHaveBeenCalled();
  finish(new Response(null, { status: 201 }));
  expect((await saving).status).toBe(201);
});

it.each([
  401, 429, 503,
])('takes a %s for a failure of the moment, not for a change of access', async (status) => {
  const h = await guarded();
  h.back();
  h.fetch.mockResolvedValueOnce(new Response(null, { status }));
  await expect(h.away.fetch(url, { method: 'PUT', body: 'x' })).rejects.toThrow(TypeError);
  expect(h.pod.has(url)).toBe(false);
  expect(h.state.outdated).not.toHaveBeenCalled();
  expect((await h.away.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
});

it.each([
  true,
  false,
])('compares what the server says others may do (changed: %s)', async (changed) => {
  const h = phone();
  const folder = `${root}notes/`;
  const says = (who: string) => ({ body: '', headers: { 'wac-allow': who } });
  h.pod.set(folder, says('user="read write"'));
  await h.open().fetch(folder, { method: 'HEAD', ...fresh });
  await h.kept(1);
  const away = h.away();
  await away.fetch(folder, { method: 'HEAD', ...fresh });
  if (changed) h.pod.set(folder, says('user="read write",public="read"'));
  h.back();
  const saved = away.fetch(url, { method: 'PUT', body: 'x' });
  if (changed) await expect(saved).rejects.toThrow(TypeError);
  else expect((await saved).ok).toBe(true);
  expect(h.state.outdated).toHaveBeenCalledTimes(changed ? 1 : 0);
});

it('asks again before the first change when the server could not be asked on starting', async () => {
  const h = await guarded();
  h.back();
  const answer = h.fetch.getMockImplementation() as typeof globalThis.fetch;
  h.fetch.mockImplementation(async () => new Response(null, { status: 503 }));
  await h.away.start();
  await vi.waitFor(() =>
    expect(h.fetch.mock.calls.map(([input]) => (input as Request).url)).toContain(
      `${h.folder}.rules`,
    ),
  );
  await expect(h.away.compared()).rejects.toThrow(TypeError);
  h.fetch.mockImplementation(answer);
  expect((await h.away.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
  expect(h.state.outdated).not.toHaveBeenCalled();
});

it('compares what an earlier cache of the same session said, before the first change', async () => {
  const h = await guarded();
  h.away.retire(30_000);
  h.pod.set(`${h.folder}.rules`, { body: rules('https://other.example/#me') });
  h.back();
  const next = h.open(h.away);
  await expect(next.fetch(url, { method: 'PUT', body: 'x' })).rejects.toThrow(TypeError);
  expect(h.pod.has(url)).toBe(false);
  h.pod.set(`${h.folder}.rules`, { body: rules(webId) });
  const same = h.open(h.open());
  expect((await same.fetch(url, { method: 'PUT', body: 'x' })).ok).toBe(true);
});
