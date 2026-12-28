// AUTHORED-BY Claude Opus 5.6
/**
 * An update used to delete the old copy and only then wait for the new one's body. An app that was
 * closed, or lost its network, in between had nothing left to show offline.
 */
import { createSolidBackend } from '@jeswr/storage-client/solid';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropCopies, replaceCopies } from '../src/cache-coherence.js';
import { keyRequest } from '../src/cache-policy.js';
import { handleNotification } from '../src/invalidation.js';
import { MetadataStore } from '../src/metadata-store.js';
import { createPolicyStorage } from '../src/storage.js';
import { type ByteCache, handleFetch, type SwrDeps } from '../src/swr.js';
import type { CacheMetadata } from '../src/types.js';
import { MockBroadcaster, MockByteCache, makeGet, turtleResponse } from './mocks.js';

const url = 'https://pod.example/alice/doc';
const page = `${url}?page=2`;
const turtle = 'accept=text/turtle';
const german = 'accept-language=de';
const get = { url, method: 'GET', headers: new Headers({ accept: 'text/turtle' }) };

const stores: MetadataStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});
const row = (address: string, varyKey: string, more: Partial<CacheMetadata> = {}) => ({
  key: `${address} ${varyKey}`,
  url: address,
  varyKey,
  etag: '"v1"',
  contentType: 'text/turtle',
  fetchedAt: 1,
  vary: 'Accept',
  aclStatus: 'ok' as const,
  status: 200,
  nextPages: [],
  ...more,
});
/** The resource in two variants and a second page, all as `v1`. */
async function kept(separate = false) {
  const meta = await MetadataStore.openNamed('solid-offline:replace', new IDBFactory());
  stores.push(meta);
  const cache: ByteCache = separate ? new MockByteCache() : meta.bytes;
  for (const each of [
    row(url, turtle, { nextPages: [page] }),
    row(url, german),
    row(page, turtle),
  ]) {
    await cache.put(keyRequest(each.url, each.varyKey), new Response('v1'));
    await meta.put(each);
  }
  const text = async (address: string, varyKey: string) =>
    (await cache.match(keyRequest(address, varyKey)))?.text();
  return {
    cache,
    meta,
    /** Bytes of each copy, and the metadata there is. */
    state: async () => ({
      bytes: [await text(url, turtle), await text(url, german), await text(page, turtle)],
      rows: (await meta.getAll()).map(({ key }) => key).sort(),
    }),
  };
}
const whole = {
  bytes: ['v1', 'v1', 'v1'],
  rows: [`${page} ${turtle}`, `${url} ${german}`, `${url} ${turtle}`].sort(),
};
/** An answer whose headers have arrived, and whose body does when told. */
function slow() {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      body = controller;
    },
  });
  const response = new Response(stream, {
    headers: { 'content-type': 'text/turtle', vary: 'Accept', etag: '"v2"' },
  });
  return {
    response,
    arrive: () => {
      body.enqueue(new TextEncoder().encode('v2'));
      body.close();
    },
    fail: () => body.error(new TypeError('network error')),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const reading = (
  { cache, meta }: { cache: ByteCache; meta: MetadataStore },
  response: Response,
  more: Partial<SwrDeps> = {},
): SwrDeps => ({
  cache,
  meta,
  fetch: async () => response,
  broadcast: new MockBroadcaster(),
  now: () => 5,
  isOnline: () => true,
  ...more,
});

describe.each(['network-first', undefined] as const)('an update read %s', (strategy) => {
  const read = async (deps: SwrDeps) => {
    const result = await handleFetch(makeGet(url), { ...deps, ...(strategy && { strategy }) });
    return { result, outcome: await result.revalidation };
  };

  it('keeps every old copy until the whole new one has arrived', async () => {
    const device = await kept();
    const answer = slow();
    const done = read(reading(device, answer.response));
    await settle();
    expect(await device.state()).toEqual(whole);
    answer.arrive();
    await done;
    expect(await device.state()).toEqual({
      bytes: ['v2', undefined, undefined],
      rows: [`${url} ${turtle}`],
    });
  });

  it('keeps them when the network goes half way, and shows the old one', async () => {
    const device = await kept();
    const answer = slow();
    const done = read(reading(device, answer.response));
    await settle();
    answer.fail();
    const { result } = await done;
    expect(await result.response.text()).toBe('v1');
    expect(await device.state()).toEqual(whole);
  });

  it.each([
    401, 403, 404, 410,
  ])('drops them at once after a %s, whose body never comes', async (status) => {
    const device = await kept();
    const denied = new Response(slow().response.body, { status });
    void read(reading(device, denied)).catch(() => {});
    await vi.waitFor(async () =>
      expect(await device.state()).toEqual({ bytes: [undefined, undefined, undefined], rows: [] }),
    );
  });

  it('drops them when the new one is too large to keep', async () => {
    const device = await kept();
    const large = turtleResponse('v2', { etag: '"v2"' });
    large.headers.set('content-length', String(26 * 1024 * 1024));
    await read(reading(device, large)).catch(() => {});
    expect(await device.state()).toEqual({ bytes: [undefined, undefined, undefined], rows: [] });
  });
});

it('writes the new copy before the old ones go where they are stored apart', async () => {
  const device = await kept(true);
  const order: string[] = [];
  const { cache } = device;
  const watched: ByteCache = {
    match: (request) => cache.match(request),
    put: async (request, response) => {
      order.push('put');
      await cache.put(request, response);
    },
    delete: async (request) => {
      order.push('delete');
      await cache.delete(request);
      throw new Error("a sweep that fails is not the read's problem");
    },
  };
  await replaceCopies(
    get,
    turtleResponse('v2'),
    row(url, turtle),
    { cache: watched, meta: device.meta },
    { asked: 1, variants: true },
  );
  expect(order[0]).toBe('put');
  expect(await device.state()).toEqual({
    bytes: ['v2', undefined, undefined],
    rows: [`${url} ${turtle}`],
  });
});

it('leaves other variants alone when it only fills a gap, even with one too large', async () => {
  const device = await kept();
  const large = turtleResponse('v2');
  large.headers.set('content-length', String(26 * 1024 * 1024));
  await expect(
    replaceCopies(get, large, row(url, turtle), device, { asked: 1, variants: false }),
  ).rejects.toThrow(RangeError);
  expect(await device.state()).toEqual(whole);
  await replaceCopies(get, turtleResponse('v2'), row(url, turtle), device, {
    asked: 1,
    variants: false,
  });
  expect((await device.state()).bytes).toEqual(['v2', 'v1', undefined]);
});

it('keeps an answer that has no body', async () => {
  const device = await kept();
  await replaceCopies(get, new Response(null, { status: 204 }), row(url, turtle), device, {
    asked: 1,
    variants: true,
  });
  expect((await device.state()).bytes).toEqual(['', undefined, undefined]);
});

it('stops reads of the later pages that go with an old listing', async () => {
  const device = await kept();
  const changed: string[] = [];
  const beforeChange = (each: string) => changed.push(each);
  await replaceCopies(
    get,
    turtleResponse('v2'),
    row(url, turtle),
    { ...device, beforeChange },
    { asked: 1, variants: true },
  );
  expect(changed).toEqual([page]);
});

const gone = { bytes: [undefined, undefined, undefined], rows: [] };
const updated = { bytes: ['v2', undefined, undefined], rows: [`${url} ${turtle}`] };

/** A change notice for the resource, whose read is answered with `response`. */
async function notified(
  device: { cache: ByteCache; meta: MetadataStore },
  type: 'Update' | 'Add',
  response: Response,
) {
  const root = 'https://pod.example/alice/';
  const storage = await createPolicyStorage(
    (fetch) => createSolidBackend({ root, fetch }),
    async () => response,
  );
  const deps = { ...device, storage, broadcast: new MockBroadcaster(), now: () => 5 };
  return {
    deps,
    done: handleNotification(
      type === 'Add' ? { type, object: `${url}/new`, target: url } : { type, object: url },
      deps,
    ),
  };
}

describe.each(['Update', 'Add'] as const)('an update after a notice of %s', (type) => {
  it('keeps every old copy until the whole new one has arrived', async () => {
    const device = await kept();
    const answer = slow();
    const { done } = await notified(device, type, answer.response);
    await settle();
    expect(await device.state()).toEqual(whole);
    answer.arrive();
    await done;
    expect(await device.state()).toEqual(updated);
  });

  it('keeps them when the network goes half way', async () => {
    const device = await kept();
    const answer = slow();
    const { done } = await notified(device, type, answer.response);
    await settle();
    answer.fail();
    expect((await done).kind).toBe('error');
    expect(await device.state()).toEqual(whole);
  });

  it.each(['refused', 'deleted'])('writes nothing once the resource was %s', async (how) => {
    const device = await kept();
    const answer = slow();
    const { deps, done } = await notified(device, type, answer.response);
    await settle();
    if (how === 'deleted') await handleNotification({ type: 'Delete', object: url }, deps);
    else
      await handleFetch(
        makeGet(url),
        reading(device, new Response('no', { status: 403 }), { strategy: 'network-first' }),
      );
    const after = await device.state();
    expect(after.bytes).not.toContain('v1');
    answer.arrive();
    await done;
    expect(await device.state()).toEqual(after);
  });
});

it.each([
  'network-first',
  undefined,
] as const)('writes no slow answer of one read after another was refused (%s)', async (strategy) => {
  const device = await kept();
  const answer = slow();
  const more = strategy && { strategy };
  const first = handleFetch(makeGet(url), reading(device, answer.response, more));
  await settle();
  const refusal = new Response(null, { status: 403, headers: { 'cache-control': 'no-store' } });
  await (await handleFetch(makeGet(url), reading(device, refusal, more))).revalidation;
  expect(await device.state()).toEqual(gone);
  answer.arrive();
  await (await first).revalidation;
  expect(await device.state()).toEqual(gone);
});

it('writes no slow answer over one that was asked for later', async () => {
  const device = await kept();
  const answer = slow();
  const strategy = 'network-first';
  const first = handleFetch(makeGet(url), reading(device, answer.response, { strategy }));
  await settle();
  await handleFetch(makeGet(url), reading(device, turtleResponse('v3'), { strategy }));
  answer.arrive();
  await first;
  expect((await device.state()).bytes).toEqual(['v3', undefined, undefined]);
});

it('writes no slow later page after its listing changed', async () => {
  const device = await kept();
  const answer = slow();
  const strategy = 'network-first';
  const second = handleFetch(makeGet(page), reading(device, answer.response, { strategy }));
  await settle();
  await handleFetch(makeGet(url), reading(device, turtleResponse('v2'), { strategy }));
  answer.arrive();
  await second;
  expect(await device.state()).toEqual(updated);
});

it('checks the order again as the store writes', async () => {
  const { meta, state } = await kept();
  const asked = await meta.asking();
  await meta.dropping(url);
  await meta.replace(
    keyRequest(url, turtle),
    new Response('v2'),
    row(url, turtle),
    undefined,
    asked,
  );
  expect(await state()).toEqual(whole);
});

it('drops the outdated copies when the device has no room for the new one', async () => {
  const device = await kept();
  const full: ByteCache & { replace(): Promise<void> } = {
    match: (request) => device.cache.match(request),
    put: (request, response) => device.cache.put(request, response),
    delete: (request) => device.cache.delete(request),
    replace: async () => {
      throw new DOMException('no room', 'QuotaExceededError');
    },
  };
  const write = replaceCopies(
    get,
    turtleResponse('v2'),
    row(url, turtle),
    { cache: full, meta: device.meta },
    { asked: 1, variants: true },
  );
  await expect(write).rejects.toThrow('no room');
  expect(await device.state()).toEqual(gone);
});

it('drops them no more once the session has ended', async () => {
  const device = await kept();
  let ended = false;
  const meta = device.meta.withFence(() => {
    if (ended) throw new Error('Sign in to continue');
  });
  const answer = slow();
  const write = replaceCopies(
    get,
    answer.response,
    row(url, turtle),
    { cache: meta.bytes, meta },
    { asked: 1, variants: true },
  );
  ended = true;
  answer.arrive();
  await expect(write).rejects.toThrow('Sign in');
  expect(await device.state()).toEqual(whole);
});

describe('answers that arrive out of order', () => {
  const png = 'accept=image/png';
  const large = (body: ReadableStream<Uint8Array> | null) =>
    new Response(body, {
      headers: { 'content-type': 'text/turtle', vary: 'Accept', etag: '"big"' },
    });
  const forced = { strategy: 'network-first' } as const;

  it('drops a variant that was saved while the refusal was on its way', async () => {
    const device = await kept();
    const root = 'https://pod.example/alice/';
    let refuse!: (response: Response) => void;
    const storage = await createPolicyStorage(
      (fetch) => createSolidBackend({ root, fetch }),
      () =>
        new Promise((resolve) => {
          refuse = resolve;
        }),
    );
    const deps = { ...device, storage, broadcast: new MockBroadcaster(), now: () => 5 };
    const done = handleNotification({ type: 'Update', object: url }, deps);
    await settle();
    await device.meta.replace(keyRequest(url, png), new Response('v1'), row(url, png));
    refuse(new Response(null, { status: 403 }));
    expect((await done).kind).toBe('deleted');
    expect(await device.state()).toEqual(gone);
    expect(await device.cache.match(keyRequest(url, png))).toBeUndefined();
  });

  it('writes no first answer once a notice said that the resource was deleted', async () => {
    const meta = await MetadataStore.openNamed('solid-offline:first', new IDBFactory());
    stores.push(meta);
    const device = { meta, cache: meta.bytes as ByteCache };
    const answer = slow();
    const first = handleFetch(makeGet(url), reading(device, answer.response));
    await settle();
    const { deps } = await notified(device, 'Update', new Response(null, { status: 404 }));
    await handleNotification({ type: 'Delete', object: url }, deps);
    answer.arrive();
    await first;
    expect(await meta.getAll()).toEqual([]);
  });

  it('keeps the later of two first answers, and other variants beside it', async () => {
    const meta = await MetadataStore.openNamed('solid-offline:misses', new IDBFactory());
    stores.push(meta);
    const device = { meta, cache: meta.bytes as ByteCache };
    const [answer, other] = [slow(), slow()];
    const first = handleFetch(makeGet(url), reading(device, answer.response));
    const picture = handleFetch(makeGet(url, 'image/png'), reading(device, other.response));
    await settle();
    await handleFetch(makeGet(url), reading(device, turtleResponse('v3')));
    answer.arrive();
    other.arrive();
    await Promise.all([first, picture]);
    const text = async (key: string) => (await device.cache.match(keyRequest(url, key)))?.text();
    expect([await text(turtle), await text(png)]).toEqual(['v3', 'v2']);
  });

  it('keeps a newer copy when an older answer turns out too large', async () => {
    const device = await kept();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller;
      },
    });
    const first = handleFetch(makeGet(url), reading(device, large(stream), forced));
    first.catch(() => {});
    await settle();
    await handleFetch(makeGet(url), reading(device, turtleResponse('v3'), forced));
    body.enqueue(new Uint8Array(26 * 1024 * 1024));
    body.close();
    await expect(first).rejects.toThrow(RangeError);
    expect((await device.state()).bytes).toEqual(['v3', undefined, undefined]);
  });

  it('keeps what was read again after a 304 whose bytes were gone', async () => {
    const device = await kept();
    let calls = 0;
    const fetch = async () => {
      if (++calls > 1) return turtleResponse('v2');
      const refusal = new Response(null, { status: 410 });
      await handleFetch(makeGet(url), reading(device, refusal, forced));
      return new Response(null, { status: 304 });
    };
    await handleFetch(makeGet(url), reading(device, new Response(), { ...forced, fetch }));
    expect((await device.state()).bytes).toEqual(['v2', undefined, undefined]);
  });
});

it('leaves the refusal that is kept when the copies from before it go', async () => {
  const device = await kept();
  const refusal = row(url, turtle, { status: 403, aclStatus: 'forbidden' });
  await device.cache.put(keyRequest(url, turtle), new Response('refused'));
  await device.meta.put(refusal);
  await device.meta.put(row(url, german, { nextPages: [page] }));
  await dropCopies(url, device, undefined, ({ status }) => status < 400);
  const { bytes, rows } = await device.state();
  expect([bytes, rows]).toEqual([['refused', undefined, undefined], [refusal.key]]);
});

it('leaves a refusal alone when an older check then confirms the copies from before it', async () => {
  const device = await kept();
  const root = 'https://pod.example/alice/';
  let confirm!: (response: Response) => void;
  const storage = await createPolicyStorage(
    (fetch) => createSolidBackend({ root, fetch }),
    () =>
      new Promise((resolve) => {
        confirm = resolve;
      }),
  );
  const deps = { ...device, storage, broadcast: new MockBroadcaster(), now: () => 5 };
  const done = handleNotification({ type: 'Update', object: url }, deps);
  await settle();
  const refusal = new Response('no', { status: 403, headers: { vary: 'Accept' } });
  await handleFetch(makeGet(url), reading(device, refusal, { strategy: 'network-first' }));
  const refused = await device.meta.getAll();
  expect(refused.map(({ status }) => status)).toEqual([403]);
  confirm(new Response(null, { status: 304 }));
  expect((await done).kind).toBe('304-confirmed');
  expect(await device.meta.getAll()).toEqual(refused);
});

it('leaves no first copy whose write began as the notice of deletion came', async () => {
  // The write and the notice meet at another step each time.
  for (let wait = 0; wait < 40; wait++) {
    const meta = await MetadataStore.openNamed(`solid-offline:meet-${wait}`, new IDBFactory());
    stores.push(meta);
    const device = { meta, cache: meta.bytes as ByteCache };
    const { deps } = await notified(device, 'Update', new Response(null, { status: 404 }));
    const first = handleFetch(makeGet(url), reading(device, turtleResponse('v1')));
    for (let step = 0; step < wait; step++) await new Promise((next) => setImmediate(next));
    // Only an answer asked for before the notice is older than it.
    if ((await meta.asking()) < 2) continue;
    await handleNotification({ type: 'Delete', object: url }, deps);
    await first;
    expect(await meta.getAll()).toEqual([]);
  }
});
