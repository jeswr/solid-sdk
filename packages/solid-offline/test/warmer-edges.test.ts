// AUTHORED-BY Claude Opus 5.5
/** Warmer edges: budgets at their bounds, size evidence, odd bodies, controller failures. */
import type { StorageClient } from '@jeswr/storage-client';
import { createSolidBackend } from '@jeswr/storage-client/solid';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPolicyStorage } from '../src/storage.js';
import { LARGE_RESOURCE_BYTES } from '../src/warm-transport.js';
import { createWarmController, resolveBudget, type WarmVisit, warm } from '../src/warmer.js';
import { failedBody } from './mocks.js';

vi.mock('../src/warm-transport.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/warm-transport.js')>()),
  warmStorage: async (storage: StorageClient) => ({ storage, close: async () => undefined }),
}));

const BASE = 'https://alice.example';
const WEBID = `${BASE}/profile/card#me`;
const LDP = 'http://www.w3.org/ns/ldp#';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Responder = (request: Request) => Response;
function routes(table: Record<string, Responder>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const responder = table[`${request.method} ${request.url}`] ?? table[request.url];
    return responder ? responder(request) : new Response(null, { status: 404 });
  }) as typeof fetch;
}
function turtle(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { headers: { 'content-type': 'text/turtle', ...headers } });
}
function listing(members: string[]): Response {
  return turtle(members.map((m) => `<> <${LDP}contains> <${m}> .`).join('\n'), {
    link: `<${LDP}BasicContainer>; rel="type"`,
  });
}
function solid(table: Record<string, Responder>): StorageClient {
  return createSolidBackend({ fetch: routes(table), root: `${BASE}/` });
}
function policy(table: Record<string, Responder>): Promise<StorageClient> {
  return createPolicyStorage(
    (fetch) => createSolidBackend({ fetch, root: `${BASE}/` }),
    routes(table),
  );
}
function crawl(storage: StorageClient, seeds: string[], budget = resolveBudget()) {
  const visits: WarmVisit[] = [];
  const signal = new AbortController().signal;
  return warm(WEBID, { storage, signal, onVisit: (v) => visits.push(v) }, budget, '', {
    seeds,
  }).then((result) => ({ ...result, visits }));
}

describe('warm budgets at their bounds', () => {
  it('does not use a profile body that exceeds the byte budget', async () => {
    const profile = `<${WEBID}> <http://www.w3.org/ns/pim/space#storage> <${BASE}/> .`;
    const storage = solid({ [`${BASE}/profile/card`]: () => turtle(profile) });
    const read = vi.spyOn(storage, 'read');
    const result = await warm(WEBID, { storage }, resolveBudget({ maxBytes: 8 }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ warmed: 0, visited: 0, budgetHit: true, visits: [] });
  });

  it('crawls nothing when the depth budget is negative', async () => {
    const storage = solid({ [`${BASE}/`]: () => listing([]) });
    const read = vi.spyOn(storage, 'read');
    const result = await crawl(storage, [`${BASE}/`], resolveBudget({ maxDepth: -1 }));
    expect(result.visited).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('stops once the byte budget is met exactly', async () => {
    const storage = solid({
      [`${BASE}/a`]: () => turtle('12345678'),
      [`${BASE}/b`]: () => turtle('x'),
    });
    const result = await crawl(
      storage,
      [`${BASE}/a`, `${BASE}/b`],
      resolveBudget({ maxBytes: 8, concurrency: 1 }),
    );
    expect(result).toMatchObject({ warmed: 1, bytes: 8, budgetHit: true });
    expect(result.visits.map((v) => v.url)).toEqual([`${BASE}/a`]);
  });

  it('stops at the resource cap with an abortable crawl that never aborts', async () => {
    const storage = solid({
      [`${BASE}/a`]: () => turtle('<#a> .'),
      [`${BASE}/b`]: () => turtle('<#b> .'),
    });
    const result = await warm(
      WEBID,
      { storage, signal: new AbortController().signal },
      resolveBudget({ maxResources: 1, concurrency: 1 }),
      '',
      { seeds: [`${BASE}/a`, `${BASE}/b`] },
    );
    expect(result).toMatchObject({ warmed: 1, budgetHit: true });
    expect(result.visits.map((v) => v.url)).toEqual([`${BASE}/a`]);
  });

  it('visits a seed named twice only once', async () => {
    const storage = solid({ [`${BASE}/a`]: () => turtle('<#a> .') });
    const result = await crawl(storage, [`${BASE}/a`, `${BASE}/a`]);
    expect(result.visits.map((v) => v.url)).toEqual([`${BASE}/a`]);
  });
});

describe('warm size evidence', () => {
  it('skips a resource whose HEAD declares a length over the per-resource limit', async () => {
    const storage = await policy({
      [`HEAD ${BASE}/big`]: () =>
        turtle('', { 'content-length': String(LARGE_RESOURCE_BYTES + 1) }),
    });
    const read = vi.spyOn(storage, 'read');
    const result = await crawl(storage, [`${BASE}/big`]);
    expect(result.visits).toEqual([
      expect.objectContaining({ skipped: 'large-resource', bytes: LARGE_RESOURCE_BYTES + 1 }),
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it('skips a GET whose own headers reveal a large resource after an inconclusive HEAD', async () => {
    const cancel = vi.fn();
    const storage = await policy({
      [`HEAD ${BASE}/big`]: () => new Response(null, { status: 500 }),
      [`GET ${BASE}/big`]: () =>
        new Response(new ReadableStream({ cancel }), {
          headers: {
            'content-type': 'text/turtle',
            'content-length': String(LARGE_RESOURCE_BYTES + 1),
          },
        }),
    });
    const result = await crawl(storage, [`${BASE}/big`]);
    expect(result.visits).toEqual([
      expect.objectContaining({ url: `${BASE}/big`, skipped: 'large-resource', status: 200 }),
    ]);
    expect(result.warmed).toBe(0);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it('records a listed binary child without a size as zero bytes, unread', async () => {
    const storage = solid({ [`${BASE}/`]: () => listing([`${BASE}/photo`]) });
    vi.spyOn(storage, 'list').mockResolvedValue({
      items: [{ url: `${BASE}/photo`, kind: 'resource', contentType: 'image/png' }],
      next: null,
    } as unknown as Awaited<ReturnType<StorageClient['list']>>);
    const result = await crawl(storage, [`${BASE}/`]);
    expect(result.visits).toContainEqual(
      expect.objectContaining({ url: `${BASE}/photo`, skipped: 'large-binary', bytes: 0 }),
    );
  });
});

describe('warm traversal', () => {
  it('follows type index registrations and drops listing members outside the storage', async () => {
    const index = `${BASE}/settings/publicTypeIndex.ttl`;
    const storage = solid({
      [index]: () =>
        turtle(`<#r> <http://www.w3.org/ns/solid/terms#instance> <${BASE}/notes/n1> .`),
      [`${BASE}/notes/n1`]: () => turtle('<#n> .'),
      [`${BASE}/`]: () => listing([`${BASE}/a`]),
      [`${BASE}/a`]: () => turtle('<#a> .'),
    });
    vi.spyOn(storage, 'list').mockResolvedValue({
      items: [
        { url: 'https://elsewhere.example/x', kind: 'resource' },
        { url: `${BASE}/a`, kind: 'resource' },
      ],
      next: null,
    } as unknown as Awaited<ReturnType<StorageClient['list']>>);
    const profile = `<${WEBID}> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${index}> ;
      <http://www.w3.org/ns/pim/space#storage> <${BASE}/> .`;
    const visits: WarmVisit[] = [];
    await warm(WEBID, { storage, onVisit: (v) => visits.push(v) }, resolveBudget(), profile);
    const urls = visits.map((v) => v.url);
    expect(urls).toContain(`${BASE}/notes/n1`);
    expect(urls).toContain(`${BASE}/a`);
    expect(urls).not.toContain('https://elsewhere.example/x');
  });

  it('prunes a missing resource as not-found', async () => {
    const pruned: Array<[string, number]> = [];
    const storage = solid({});
    await warm(
      WEBID,
      { storage, negativeCache: (url, status) => pruned.push([url, status]) },
      resolveBudget(),
      '',
      { seeds: [`${BASE}/gone`] },
    ).then((result) => {
      expect(result.pruned).toEqual([`${BASE}/gone`]);
      expect(result.visits[0]?.skipped).toBe('not-found');
    });
    expect(pruned).toEqual([[`${BASE}/gone`, 404]]);
  });
});

describe('warm bodies', () => {
  it('counts a body-less read as an empty warmed resource', async () => {
    const storage = solid({ [`${BASE}/empty`]: () => turtle('') });
    vi.spyOn(storage, 'read').mockImplementation(
      async (url) =>
        ({
          url,
          status: 200,
          kind: 'resource',
          contentType: 'text/turtle',
          etag: null,
          links: new Map(),
          body: null,
        }) as unknown as Awaited<ReturnType<StorageClient['read']>>,
    );
    const result = await crawl(storage, [`${BASE}/empty`]);
    expect(result).toMatchObject({ warmed: 1, bytes: 0 });
  });

  it('records a body that fails mid-stream as a fetch error', async () => {
    const storage = solid({
      [`${BASE}/broken`]: () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new Error('connection reset'));
            },
          }),
          { headers: { 'content-type': 'text/turtle' } },
        ),
    });
    const result = await crawl(storage, [`${BASE}/broken`]);
    expect(result.warmed).toBe(0);
    expect(result.visits).toEqual([expect.objectContaining({ skipped: 'fetch-error' })]);
  });
});

describe('warm controller', () => {
  it('rejects result() waiters when the warm fails', async () => {
    const storage = solid({ [`${BASE}/a`]: () => turtle('<#a> .') });
    const controller = createWarmController({
      webId: WEBID,
      deps: {
        storage,
        onVisit: () => {
          throw new Error('observer failed');
        },
      },
      profileTurtle: '',
      seeds: [`${BASE}/a`],
      warmOnLogin: false,
      rewarmOnReconnect: false,
    });
    const waiting = controller.result();
    await expect(controller.run()).rejects.toThrow('observer failed');
    await expect(waiting).rejects.toThrow('observer failed');
    controller.stop();
  });

  it('runs the dedicated resync on reconnect instead of a full crawl', async () => {
    const target = new EventTarget();
    vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
    vi.stubGlobal('removeEventListener', target.removeEventListener.bind(target));
    const storage = solid({});
    const read = vi.spyOn(storage, 'read');
    const onReconnect = vi.fn();
    const controller = createWarmController({
      webId: WEBID,
      deps: { storage },
      warmOnLogin: false,
      onReconnect,
    });
    target.dispatchEvent(new Event('online'));
    expect(onReconnect).toHaveBeenCalledOnce();
    controller.stop();
    target.dispatchEvent(new Event('online'));
    expect(onReconnect).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
  });

  it('calls onReconnect as a method of the options, read at event time', async () => {
    const target = new EventTarget();
    vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
    vi.stubGlobal('removeEventListener', target.removeEventListener.bind(target));
    const receivers: unknown[] = [];
    const options = {
      webId: WEBID,
      deps: { storage: solid({}) },
      warmOnLogin: false,
      onReconnect(this: unknown) {
        receivers.push(this);
      },
    };
    const controller = createWarmController(options);
    target.dispatchEvent(new Event('online'));
    expect(receivers).toEqual([options]);
    // A cleared callback is honoured: the reconnect becomes a no-op, not a stale call.
    (options as { onReconnect?: () => void }).onReconnect = undefined;
    target.dispatchEvent(new Event('online'));
    expect(receivers).toHaveLength(1);
    controller.stop();
  });
});

describe('warm boundaries', () => {
  it('derives no seeds from a profile read that is not a 200', async () => {
    const storage = solid({ [`${BASE}/a`]: () => turtle('<#a> <#b> <#c> .') });
    const read = vi.spyOn(storage, 'read').mockResolvedValueOnce({
      url: `${BASE}/profile/card`,
      status: 304,
      body: null,
    } as Awaited<ReturnType<StorageClient['read']>>);
    const result = await warm(WEBID, { storage }, resolveBudget(), undefined, {
      seeds: [`${BASE}/a`],
    });
    expect(read.mock.calls.map(([url]) => url)).toEqual([`${BASE}/profile/card`, `${BASE}/a`]);
    expect(result.warmed).toBe(1);
  });

  it('does not follow type index targets beyond the depth budget', async () => {
    const solidTerms = 'http://www.w3.org/ns/solid/terms#';
    const index = `${BASE}/index`;
    const storage = solid({
      [index]: () => turtle(`<#r> <${solidTerms}instance> <${BASE}/deep> .`),
      [`${BASE}/deep`]: () => turtle('<#a> <#b> <#c> .'),
    });
    const read = vi.spyOn(storage, 'read');
    const profile = `<${WEBID}> <${solidTerms}publicTypeIndex> <${index}> .`;
    const result = await warm(WEBID, { storage }, resolveBudget({ maxDepth: 0 }), profile);
    expect(result.warmed).toBe(1);
    expect(read.mock.calls.map(([url]) => url)).toEqual([index]);
  });

  it('does not follow an ACL link that leaves the storage', async () => {
    const storage = solid({
      [`${BASE}/a`]: () =>
        turtle('<#a> <#b> <#c> .', { link: '<https://evil.example/a.acl>; rel="acl"' }),
    });
    const read = vi.spyOn(storage, 'read');
    const result = await crawl(storage, [`${BASE}/a`]);
    expect(result.warmed).toBe(1);
    expect(read.mock.calls.map(([url]) => url)).toEqual([`${BASE}/a`]);
  });

  it('records a binary whose body has already failed as metadata only', async () => {
    const url = `${BASE}/photo`;
    const storage = solid({ [url]: () => turtle('') });
    const read = storage.read;
    storage.read = async (...args) => ({
      ...(await read(...args)),
      contentType: 'image/png',
      body: failedBody(),
    });
    const result = await crawl(storage, [`${BASE}/photo`]);
    expect(result.visits).toMatchObject([{ url: `${BASE}/photo`, skipped: 'large-binary' }]);
  });
});
