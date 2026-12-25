// AUTHORED-BY Claude Opus 5.5
/** App-shell edges: failing Cache API calls, bucket reconstruction choices, odd configs. */
import { describe, expect, it } from 'vitest';
import {
  cleanupOldShellCaches,
  handleNavigation,
  handlePrecachedAsset,
  isPrecachedAsset,
  type ResolvedAppShellConfig,
  resolveAssetShellConfig,
  resolveServingShellConfig,
  type ShellCache,
  type ShellCacheStorage,
  shellBucketComplete,
  shellCacheName,
} from '../src/app-shell.js';

const ORIGIN = 'https://app.example';
const html = (body = '<!doctype html>') =>
  new Response(body, { headers: { 'content-type': 'text/html' } });

class Bucket implements ShellCache {
  store = new Map<string, Response>();
  failPut = false;
  constructor(urls: string[] = []) {
    for (const url of urls) this.store.set(new URL(url, ORIGIN).href, html(url));
  }
  async match(request: Request | string) {
    const key = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    return this.store.get(key)?.clone();
  }
  async put(request: Request | string, response: Response) {
    if (this.failPut) throw new DOMException('quota', 'QuotaExceededError');
    const key = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    this.store.set(key, response);
  }
  async addAll() {}
  async keys() {
    return [...this.store.keys()].map((url) => new Request(url));
  }
}

function storage(buckets: Record<string, ShellCache>, opts: { failKeys?: boolean } = {}) {
  const caches: ShellCacheStorage = {
    open: async (name) => {
      const bucket = buckets[name];
      if (!bucket) throw new DOMException('denied', 'SecurityError');
      return bucket;
    },
    keys: async () => {
      if (opts.failKeys) throw new DOMException('denied', 'SecurityError');
      return Object.keys(buckets);
    },
    delete: async () => true,
  };
  return caches;
}
const config = (
  version: string,
  precache: string[],
  fallback?: string,
): ResolvedAppShellConfig => ({
  version,
  precache,
  fallback,
});
const name = shellCacheName;

describe('bucket checks with failing Cache API calls', () => {
  it('treats a bucket that cannot be opened as incomplete', async () => {
    expect(await shellBucketComplete(storage({}), config('v1', ['/index.html']))).toBe(false);
  });

  it('serves the current config when buckets cannot be enumerated', async () => {
    const current = config('v2', ['/index.html']);
    expect(await resolveServingShellConfig(storage({}, { failKeys: true }), current)).toBe(current);
  });

  it('skips retained buckets that cannot be opened, enumerated, read or are empty', async () => {
    // A Cache without keys() (the interface allows it) cannot be reconstructed.
    const noKeys: ShellCache = Object.assign(new Bucket(['/index.html']), { keys: undefined });
    const failingKeys = new Bucket(['/index.html']);
    failingKeys.keys = async () => {
      throw new Error('broken');
    };
    const caches = storage({
      [name('v2')]: new Bucket(),
      [name('v1d')]: noKeys,
      [name('v1c')]: failingKeys,
      [name('v1b')]: new Bucket(),
    });
    const keys = caches.keys;
    // v1e is listed but its bucket cannot be opened.
    caches.keys = async () => [...(await keys()), name('v1e')];
    const current = config('v2', ['/index.html']);
    expect(await resolveServingShellConfig(caches, current)).toBe(current);
  });
});

describe('fallback reconstruction from a retained bucket', () => {
  async function fallbackOf(urls: string[]) {
    const caches = storage({ [name('v2')]: new Bucket(), [name('v1')]: new Bucket(urls) });
    return (await resolveServingShellConfig(caches, config('v2', ['/index.html']))).fallback;
  }

  it('has no fallback when the bucket holds no HTML-ish entry', async () => {
    expect(await fallbackOf(['/assets/app.js'])).toBeUndefined();
  });

  it('prefers the root-most base-path index', async () => {
    expect(await fallbackOf(['/app/sub/index.html', '/app/index.html', '/app/404.html'])).toBe(
      `${ORIGIN}/app/index.html`,
    );
  });

  it('orders equally deep base-path indexes by path', async () => {
    expect(await fallbackOf(['/b/index.html', '/c/index.html', '/a/index.html'])).toBe(
      `${ORIGIN}/a/index.html`,
    );
    expect(await fallbackOf(['/a/index.html', '/c/index.html', '/b/index.html'])).toBe(
      `${ORIGIN}/a/index.html`,
    );
  });

  it('falls back to the root-most directory route', async () => {
    expect(await fallbackOf(['/app/deep/', '/app/', '/app/other/'])).toBe(`${ORIGIN}/app/`);
  });

  it('orders equally deep directory routes by path', async () => {
    expect(await fallbackOf(['/b/', '/c/', '/a/'])).toBe(`${ORIGIN}/a/`);
    expect(await fallbackOf(['/a/', '/c/', '/b/'])).toBe(`${ORIGIN}/a/`);
  });

  it('otherwise picks the first HTML page by sort order', async () => {
    expect(await fallbackOf(['/zeta.html', '/alpha.html'])).toBe(`${ORIGIN}/alpha.html`);
  });
});

describe('asset bucket choice', () => {
  it('tries the next candidate when a bucket cannot be opened', async () => {
    const retained = config('v1', ['/assets/app.js']);
    const caches = storage({ [name('v1')]: new Bucket(['/assets/app.js']) });
    const chosen = await resolveAssetShellConfig(caches, `${ORIGIN}/assets/app.js`, [
      config('v2', ['/assets/app.js']),
      retained,
    ]);
    expect(chosen).toBe(retained);
  });

  it('never matches an unparseable request URL', () => {
    expect(isPrecachedAsset('http://[bad', config('v1', ['/assets/app.js']))).toBe(false);
  });
});

describe('navigation and asset handlers', () => {
  it('returns the live document when refreshing the cached shell fails', async () => {
    const bucket = new Bucket();
    bucket.failPut = true;
    const result = await handleNavigation(new Request(`${ORIGIN}/index.html`), {
      caches: storage({ [name('v1')]: bucket }),
      fetch: async () => html('fresh'),
      isOnline: () => true,
      config: config('v1', ['/index.html'], '/index.html'),
    });
    expect(result.source).toBe('shell-network');
    expect(await result.response.text()).toBe('fresh');
  });

  it('caches an exact precached page that is not the fallback, despite a malformed entry', async () => {
    const bucket = new Bucket();
    const result = await handleNavigation(new Request(`${ORIGIN}/about.html`), {
      caches: storage({ [name('v1')]: bucket }),
      fetch: async () => html('about'),
      isOnline: () => true,
      config: config('v1', ['http://[bad', '/about.html'], undefined),
    });
    expect(result.source).toBe('shell-network-cached');
    expect(bucket.store.has(`${ORIGIN}/about.html`)).toBe(true);
  });

  it('does not cache a shell answer without a content type', async () => {
    const bucket = new Bucket();
    const result = await handleNavigation(new Request(`${ORIGIN}/index.html`), {
      caches: storage({ [name('v1')]: bucket }),
      // A byte body gets no implicit content type (a string would get text/plain).
      fetch: async () => new Response(new Uint8Array([120])),
      isOnline: () => true,
      config: config('v1', ['/index.html'], '/index.html'),
    });
    expect(result.source).toBe('shell-network');
    expect(bucket.store.size).toBe(0);
  });

  it('never pairs an empty-path request with an unparseable configured entry', async () => {
    const bucket = new Bucket(['/index.html']);
    const result = await handleNavigation(new Request('foo:'), {
      caches: storage({ [name('v1')]: bucket }),
      fetch: async () => new Response('network', { status: 503 }),
      isOnline: () => false,
      config: config('v1', ['http://[bad'], '/index.html'),
    });
    expect(result.source).toBe('shell-cache-fallback');
  });

  it('surfaces the network when offline with nothing cached', async () => {
    const result = await handleNavigation(new Request(`${ORIGIN}/index.html`), {
      caches: storage({ [name('v1')]: new Bucket() }),
      fetch: async () => new Response('network', { status: 503 }),
      isOnline: () => false,
      config: config('v1', ['/index.html'], '/index.html'),
    });
    expect(result.source).toBe('shell-miss');
    expect(result.response.status).toBe(503);
  });

  it('returns a fetched asset when caching it fails', async () => {
    const bucket = new Bucket();
    bucket.failPut = true;
    const result = await handlePrecachedAsset(new Request(`${ORIGIN}/assets/app.js`), {
      caches: storage({ [name('v1')]: bucket }),
      fetch: async () => new Response('js'),
      isOnline: () => true,
      config: config('v1', ['/assets/app.js']),
    });
    expect(result.source).toBe('asset-network');
    expect(await result.response.text()).toBe('js');
  });
});

describe('shell answers with nothing to cache or remove', () => {
  it('reports only the old buckets that were really deleted', async () => {
    const caches = storage({ [name('v1')]: new Bucket(), [name('v2')]: new Bucket() });
    caches.delete = async (bucket) => bucket !== name('v1');
    expect(await cleanupOldShellCaches(caches, 'v3')).toEqual([name('v2')]);
  });

  it('asks the network for an uncached route when offline without a fallback', async () => {
    const response = html('from network');
    const result = await handleNavigation(new Request(`${ORIGIN}/deep/route`), {
      caches: storage({ [name('v1')]: new Bucket() }),
      config: config('v1', ['/index.html']),
      fetch: async () => response,
      isOnline: () => false,
    });
    expect(result.source).toBe('shell-miss');
    expect(result.response).toBe(response);
  });

  it('returns a failed asset response without caching it', async () => {
    const bucket = new Bucket();
    const result = await handlePrecachedAsset(new Request(`${ORIGIN}/assets/app.js`), {
      caches: storage({ [name('v1')]: bucket }),
      config: config('v1', ['/assets/app.js']),
      fetch: async () => new Response('gone', { status: 404 }),
      isOnline: () => true,
    });
    expect(result.response.status).toBe(404);
    expect(bucket.store.size).toBe(0);
  });
});
