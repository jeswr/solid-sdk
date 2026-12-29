// AUTHORED-BY Claude Opus 5.5
/** purgeForWebId outcome reporting for every IndexedDB/Cache API delete result. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CacheStorageLike, purgeForWebId } from '../src/logout.js';

const ALICE = 'https://alice.example/profile#me';

type Script =
  | 'success'
  | 'error'
  | 'blocked'
  | 'blocked-then-success'
  | 'success-then-error'
  | 'throw';

/** A fake IDBFactory whose deleteDatabase answers each call from `scripts` in order. */
function factory(scripts: Script[]) {
  const names: string[] = [];
  const idb = {
    deleteDatabase(name: string) {
      names.push(name);
      const script = scripts.shift() ?? 'success';
      if (script === 'throw') throw new DOMException('denied', 'SecurityError');
      const request = {
        error: new DOMException('failed', 'UnknownError'),
      } as unknown as IDBOpenDBRequest & {
        onsuccess: () => void;
        onerror: () => void;
        onblocked: () => void;
      };
      queueMicrotask(() => {
        if (script === 'success') request.onsuccess();
        if (script === 'error') request.onerror();
        if (script === 'blocked') request.onblocked();
        if (script === 'blocked-then-success') {
          request.onblocked();
          request.onsuccess();
          request.onerror();
          request.onblocked();
        }
        if (script === 'success-then-error') {
          request.onsuccess();
          request.onerror();
          request.onblocked();
        }
      });
      return request;
    },
  } as unknown as IDBFactory;
  return { idb, names };
}

function cacheStore(deleteImpl: (name: string) => Promise<boolean>): CacheStorageLike {
  return { delete: vi.fn(deleteImpl) } as unknown as CacheStorageLike;
}

afterEach(() => vi.unstubAllGlobals());

describe('purgeForWebId outcomes', () => {
  it('reports deleted only on success, and guards late events', async () => {
    const { idb, names } = factory(['success-then-error', 'blocked-then-success']);
    const result = await purgeForWebId(ALICE, {
      caches: cacheStore(async () => true),
      indexedDB: idb,
    });
    expect(result).toMatchObject({
      cacheDeleted: true,
      dbDeleted: true,
      dbBlocked: true,
      errors: [],
    });
    expect(names).toHaveLength(2);
  });

  it('collects request errors and synchronous throws without claiming success', async () => {
    const { idb } = factory(['error', 'throw']);
    const result = await purgeForWebId(ALICE, {
      caches: cacheStore(async (name) => {
        if (name.includes('solid-offline')) throw new Error('cache gone');
        return false;
      }),
      indexedDB: idb,
    });
    expect(result.dbDeleted).toBe(false);
    expect(result.dbBlocked).toBe(false);
    expect(result.cacheDeleted).toBe(false);
    expect(result.errors).toHaveLength(4);
  });

  it('reports a blocked primary deletion as blocked, not deleted', async () => {
    const { idb } = factory(['blocked', 'success']);
    const result = await purgeForWebId(ALICE, {
      caches: cacheStore(async () => true),
      indexedDB: idb,
    });
    expect(result).toMatchObject({ dbDeleted: false, dbBlocked: true });
  });

  it('skips stores that do not exist in this runtime', async () => {
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('indexedDB', undefined);
    const result = await purgeForWebId(ALICE);
    expect(result).toMatchObject({ cacheDeleted: false, dbDeleted: false, errors: [] });
  });

  it('uses the global stores when none are injected', async () => {
    const globalCaches = cacheStore(async () => true);
    const { idb } = factory(['success', 'success']);
    vi.stubGlobal('caches', globalCaches);
    vi.stubGlobal('indexedDB', idb);
    const result = await purgeForWebId(ALICE);
    expect(result).toMatchObject({ cacheDeleted: true, dbDeleted: true });
    expect(globalCaches.delete).toHaveBeenCalledTimes(2);
  });
});

describe('openMetadataDb failures', () => {
  it('refuses when no IndexedDB exists and surfaces open errors', async () => {
    const { openMetadataDb } = await import('../src/metadata-store.js');
    vi.stubGlobal('indexedDB', undefined);
    await expect(openMetadataDb('no-idb')).rejects.toThrow('no IndexedDB');
    const failing = {
      open() {
        const request = {
          error: new DOMException('quota', 'QuotaExceededError'),
        } as unknown as IDBOpenDBRequest & {
          onerror: () => void;
        };
        queueMicrotask(() => request.onerror());
        return request;
      },
    } as unknown as IDBFactory;
    await expect(openMetadataDb('failing', failing)).rejects.toThrow('quota');
  });
});
