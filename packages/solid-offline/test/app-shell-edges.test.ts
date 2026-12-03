// AUTHORED-BY Claude Fable 5.2
/** Failure and edge paths of the app-shell helpers that the scenario tests do not reach. */
import { describe, expect, it, vi } from 'vitest';
import {
  handleNavigation,
  handlePrecachedAsset,
  isPrecachedAsset,
  type ResolvedAppShellConfig,
  resolveAppShellConfig,
  resolveAssetShellConfig,
  resolveServingShellConfig,
  type ShellCache,
  type ShellCacheStorage,
  type ShellDeps,
  shellBucketComplete,
  shellCacheName,
} from '../src/app-shell.js';

const ORIGIN = 'https://app.example';
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } });

class Bucket implements ShellCache {
  store = new Map<string, Response>();
  failPut = false;
  private key(request: Request | string) {
    return typeof request === 'string' ? new URL(request, `${ORIGIN}/`).href : request.url;
  }
  async match(request: Request | string) {
    return this.store.get(this.key(request))?.clone();
  }
  async put(request: Request | string, response: Response) {
    if (this.failPut) throw new Error('QuotaExceededError');
    this.store.set(this.key(request), response.clone());
  }
  async addAll(requests: string[]) {
    for (const url of requests) this.store.set(this.key(url), html(url));
  }
  async keys(): Promise<readonly Request[]> {
    return [...this.store.keys()].map((url) => new Request(url));
  }
}

class Storage implements ShellCacheStorage {
  buckets = new Map<string, ShellCache>();
  failOpen = new Set<string>();
  failKeys = false;
  async open(name: string) {
    if (this.failOpen.has(name)) throw new Error('cache unavailable');
    let bucket = this.buckets.get(name);
    if (!bucket) {
      bucket = new Bucket();
      this.buckets.set(name, bucket);
    }
    return bucket;
  }
  async keys() {
    if (this.failKeys) throw new Error('cache unavailable');
    return [...this.buckets.keys()];
  }
  async delete(name: string) {
    return this.buckets.delete(name);
  }
  bucket(version: string) {
    const bucket = new Bucket();
    this.buckets.set(shellCacheName(version), bucket);
    return bucket;
  }
}

const config = (precache: string[], version = 'v2', fallback?: string): ResolvedAppShellConfig =>
  resolveAppShellConfig({ precache, version, ...(fallback ? { fallback } : {}) });

const deps = (
  caches: ShellCacheStorage,
  shell: ResolvedAppShellConfig,
  fetchImpl: typeof fetch,
  online = true,
): ShellDeps => ({ caches, fetch: fetchImpl, isOnline: () => online, config: shell });

describe('unparseable URLs', () => {
  it('never match a precached asset or a canonical shell document', async () => {
    const shell = config(['/index.html', 'http://[bad'], 'v1', '/index.html');
    expect(isPrecachedAsset('http://[bad', shell)).toBe(false);
    expect(isPrecachedAsset(`${ORIGIN}/index.html`, shell)).toBe(true);
    // A request whose URL cannot be parsed is passed straight to the network.
    const response = html('live');
    const fetchImpl = vi.fn(async () => response) as unknown as typeof fetch;
    const result = await handleNavigation(
      { url: 'http://[bad' } as Request,
      deps(new Storage(), shell, fetchImpl),
    );
    expect(result).toEqual({ response, source: 'shell-network' });
  });

  it('an unparseable configured fallback is skipped when matching the exact document', async () => {
    const caches = new Storage();
    const shell: ResolvedAppShellConfig = {
      precache: ['http://[bad', '/about.html'],
      fallback: 'http://[bad',
      version: 'v1',
    };
    const fetchImpl = vi.fn(async () => html('about')) as unknown as typeof fetch;
    const result = await handleNavigation(
      new Request(`${ORIGIN}/about.html`),
      deps(caches, shell, fetchImpl),
    );
    expect(result.source).toBe('shell-network-cached');
    expect(await (await caches.open(shellCacheName('v1'))).match('/about.html')).toBeDefined();
  });
});

describe('handleNavigation', () => {
  const shell = config(['/index.html', '/about.html'], 'v1', '/index.html');

  it('refreshes a precached non-fallback document from an exact online navigation', async () => {
    const caches = new Storage();
    const fetchImpl = vi.fn(async () => html('fresh about')) as unknown as typeof fetch;
    const result = await handleNavigation(
      new Request(`${ORIGIN}/about.html`),
      deps(caches, shell, fetchImpl),
    );
    expect(result.source).toBe('shell-network-cached');
    const cached = await (await caches.open(shellCacheName('v1'))).match('/about.html');
    expect(await cached?.text()).toBe('fresh about');
  });

  it('does not cache a query variant, a non-HTML body or a response without a type', async () => {
    const caches = new Storage();
    const bucket = caches.bucket('v1');
    for (const [url, response] of [
      [`${ORIGIN}/about.html?draft=1`, html('variant')],
      [`${ORIGIN}/about.html`, new Response('{}', { headers: { 'content-type': 'application/json' } })],
      [`${ORIGIN}/about.html`, new Response(new Uint8Array([1]))],
    ] as const) {
      const result = await handleNavigation(
        new Request(url),
        deps(caches, shell, (async () => response) as unknown as typeof fetch),
      );
      expect(result.source).toBe('shell-network');
    }
    expect(bucket.store.size).toBe(0);
  });

  it('still returns the live response when the cache write fails', async () => {
    const caches = new Storage();
    caches.bucket('v1').failPut = true;
    const response = html('live');
    const result = await handleNavigation(
      new Request(`${ORIGIN}/index.html`),
      deps(caches, shell, (async () => response) as unknown as typeof fetch),
    );
    expect(result).toEqual({ response, source: 'shell-network' });
  });

  it('offline with nothing cached and no fallback surfaces the network result', async () => {
    const bare: ResolvedAppShellConfig = { precache: ['/app.js'], fallback: undefined, version: 'v1' };
    const response = new Response(null, { status: 503 });
    const fetchImpl = vi.fn(async () => response) as unknown as typeof fetch;
    const result = await handleNavigation(
      new Request(`${ORIGIN}/somewhere`),
      deps(new Storage(), bare, fetchImpl, false),
    );
    expect(result).toEqual({ response, source: 'shell-miss' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe('handlePrecachedAsset', () => {
  it('returns a network asset even when it cannot be stored, and never stores an error', async () => {
    const shell = config(['/app.js'], 'v1');
    const caches = new Storage();
    const bucket = caches.bucket('v1');
    bucket.failPut = true;
    const ok = new Response('js');
    expect(
      await handlePrecachedAsset(
        new Request(`${ORIGIN}/app.js`),
        deps(caches, shell, (async () => ok) as unknown as typeof fetch),
      ),
    ).toEqual({ response: ok, source: 'asset-network' });
    bucket.failPut = false;
    const missing = new Response(null, { status: 404 });
    await handlePrecachedAsset(
      new Request(`${ORIGIN}/app.js`),
      deps(caches, shell, (async () => missing) as unknown as typeof fetch),
    );
    expect(bucket.store.size).toBe(0);
  });
});

describe('bucket resolution', () => {
  it('an unopenable bucket is incomplete', async () => {
    const caches = new Storage();
    caches.failOpen.add(shellCacheName('v2'));
    expect(await shellBucketComplete(caches, config(['/index.html']))).toBe(false);
  });

  it('keeps the current config when cache names cannot be listed', async () => {
    const caches = new Storage();
    caches.failKeys = true;
    const current = config(['/index.html']);
    expect(await resolveServingShellConfig(caches, current)).toBe(current);
  });

  it('skips older buckets that cannot be opened, enumerated, or are empty', async () => {
    const caches = new Storage();
    const current = config(['/index.html', '/app-new.js']);
    caches.bucket('v1e'); // empty
    caches.buckets.set(shellCacheName('v1d'), {
      match: async () => undefined,
      put: async () => {},
      addAll: async () => {},
    }); // no keys()
    caches.buckets.set(shellCacheName('v1c'), {
      match: async () => undefined,
      put: async () => {},
      addAll: async () => {},
      keys: async () => {
        throw new Error('broken');
      },
    });
    caches.bucket('v1b');
    caches.failOpen.add(shellCacheName('v1b'));
    expect(await resolveServingShellConfig(caches, current)).toBe(current);
    // An older complete bucket is reconstructed from what it holds.
    await caches.bucket('v1a').addAll(['/index.html', '/app-old.js']);
    const serving = await resolveServingShellConfig(caches, current);
    expect(serving.version).toBe('v1a');
    expect(serving.fallback).toBe(`${ORIGIN}/index.html`);
  });

  it.each([
    [['/app.js', '/logo.png'], undefined],
    [['/docs/guide/index.html', '/docs/index.html', '/blog/index.html'], '/blog/index.html'],
    [['/docs/guide/', '/docs/', '/blog/'], '/blog/'],
    [['/b.html', '/a.html'], '/a.html'],
    [['/404.html', '/other.html'], '/404.html'],
  ])('reconstructs the fallback of %j as %s', async (urls, expected) => {
    const caches = new Storage();
    await caches.bucket('v1').addAll(urls);
    const serving = await resolveServingShellConfig(caches, config(['/index.html']));
    expect(serving.version).toBe('v1');
    expect(serving.fallback).toBe(expected ? `${ORIGIN}${expected}` : undefined);
  });

  it('tries the next asset candidate when one bucket cannot be opened', async () => {
    const caches = new Storage();
    const next = config(['/app.js'], 'v2');
    const previous = config(['/app.js'], 'v1');
    caches.failOpen.add(shellCacheName('v2'));
    await caches.bucket('v1').addAll(['/app.js']);
    expect(await resolveAssetShellConfig(caches, `${ORIGIN}/app.js`, [next, previous])).toBe(
      previous,
    );
  });
});
