// AUTHORED-BY Codex GPT-6
/**
 * MetadataStore over fake-indexeddb: CRUD, byUrl index, touch, per-identity
 * DB naming (§7 cache scoping).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { keyRequest } from '../src/cache-policy.js';
import {
  DEFAULT_DB_NAME,
  dbNameForWebId,
  MetadataStore,
  responseBytes,
} from '../src/metadata-store.js';
import { DB_PREFIX } from '../src/scope.js';
import type { CacheMetadata } from '../src/types.js';
import { failedBody } from './mocks.js';

function record(over: Partial<CacheMetadata> = {}): CacheMetadata {
  return {
    key: 'https://pod/a accept=text/turtle',
    url: 'https://pod/a',
    varyKey: 'accept=text/turtle',
    etag: '"v1"',
    contentType: 'text/turtle',
    fetchedAt: 1000,
    vary: 'Accept, Origin',
    aclStatus: 'ok',
    status: 200,
    ...over,
  };
}

let stores: MetadataStore[] = [];
afterEach(() => {
  for (const s of stores) s.close();
  stores = [];
});

async function freshStore(webId?: string): Promise<MetadataStore> {
  // Unique name per test to avoid cross-test bleed in the shared fake IDB.
  const name = `solid-offline:test-${Math.random().toString(36).slice(2)}`;
  const s = await MetadataStore.openNamed(name);
  stores.push(s);
  void webId;
  return s;
}

describe('dbNameForWebId — §7 per-identity scoping', () => {
  it('uses the anonymous DB when no WebID', () => {
    expect(dbNameForWebId(undefined)).toBe(DEFAULT_DB_NAME);
  });
  it('is deterministic + distinct per WebID', () => {
    const a = dbNameForWebId('https://alice.example/profile/card#me');
    const b = dbNameForWebId('https://bob.example/profile/card#me');
    expect(a).toBe(dbNameForWebId('https://alice.example/profile/card#me'));
    expect(a).not.toBe(b);
    expect(a.startsWith(DB_PREFIX)).toBe(true);
  });
});

describe('MetadataStore CRUD', () => {
  it('rolls back both halves of a replacement when metadata cannot be stored', async () => {
    const s = await freshStore();
    const previous = record();
    const key = keyRequest(previous.url, previous.varyKey);
    await s.replace(key, new Response('old bytes'), previous);
    const invalid = { ...previous, etag: 'new', uncloneable: () => {} };
    await expect(s.replace(key, new Response('new bytes'), invalid)).rejects.toMatchObject({
      name: 'DataCloneError',
    });
    expect(await s.get(previous.key)).toEqual(previous);
    expect(await (await s.bytes.match(key))?.text()).toBe('old bytes');
  });

  it('puts and gets a record', async () => {
    const s = await freshStore();
    await s.put(record());
    expect(await s.get('https://pod/a accept=text/turtle')).toMatchObject({
      url: 'https://pod/a',
      etag: '"v1"',
      status: 200,
    });
  });

  it('returns undefined for a missing key', async () => {
    const s = await freshStore();
    expect(await s.get('nope')).toBeUndefined();
  });

  it('deletes a record', async () => {
    const s = await freshStore();
    await s.put(record());
    await s.delete('https://pod/a accept=text/turtle');
    expect(await s.get('https://pod/a accept=text/turtle')).toBeUndefined();
  });

  it('finds all variants of a URL via the byUrl index', async () => {
    const s = await freshStore();
    await s.put(record({ key: 'https://pod/a accept=text/turtle', varyKey: 'accept=text/turtle' }));
    await s.put(record({ key: 'https://pod/a accept=image/png', varyKey: 'accept=image/png' }));
    const all = await s.getByUrl('https://pod/a');
    expect(all).toHaveLength(2);
  });

  it('touch updates fetchedAt without altering other fields (304 confirm)', async () => {
    const s = await freshStore();
    await s.put(record({ fetchedAt: 1000 }));
    await s.touch('https://pod/a accept=text/turtle', 9999);
    const got = await s.get('https://pod/a accept=text/turtle');
    expect(got?.fetchedAt).toBe(9999);
    expect(got?.etag).toBe('"v1"');
  });

  it('touch on a missing key is a no-op', async () => {
    const s = await freshStore();
    await expect(s.touch('missing', 1)).resolves.toBeUndefined();
  });

  it('clear empties the store', async () => {
    const s = await freshStore();
    await s.put(record());
    await s.clear();
    expect(await s.get('https://pod/a accept=text/turtle')).toBeUndefined();
  });
});

describe('MetadataStore request failures', () => {
  it('rejects a read whose transaction aborts before the request completes', async () => {
    const s = await freshStore();
    await s.put(record());
    const proto = IDBObjectStore.prototype;
    const original = proto.getAll;
    // Abort the transaction right after the request is issued, as the browser does on
    // quota exhaustion or a closing connection: the pending request fires `error`.
    proto.getAll = function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
      const request = original.apply(this, args);
      this.transaction.abort();
      return request;
    };
    try {
      await expect(s.getAll()).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      proto.getAll = original;
    }
    expect(await s.getAll()).toHaveLength(1);
  });
});

describe('responseBytes with a body that has failed', () => {
  it('reports the budget, not the cancel failure, for an oversized declared body', async () => {
    const response = new Response(failedBody(), {
      headers: { 'content-length': String(26 * 1024 * 1024) },
    });
    await expect(responseBytes(response)).rejects.toThrow('Offline cache body budget exceeded');
  });

  it('reports the read failure when the reader cannot be cancelled either', async () => {
    await expect(responseBytes(new Response(failedBody()))).rejects.toThrow('connection reset');
  });
});

it.each([
  false,
  true,
])('upgrades an older database without recreating the stores it already has (reads: %s)', async (reads) => {
  const name = `solid-offline:upgrade-${Math.random().toString(36).slice(2)}`;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const metadata = request.result.createObjectStore('metadata', { keyPath: 'key' });
      metadata.createIndex('byUrl', 'url', { unique: false });
      metadata.put(record());
      request.result.createObjectStore('responses');
      if (reads)
        request.result.createObjectStore('reads', { keyPath: 'key' }).createIndex('byUrl', 'url');
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
  const store = await MetadataStore.openNamed(name);
  stores.push(store);
  expect(await store.getByUrl(record().url)).toEqual([record()]);
});
