// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * IndexedDB metadata store — the client analogue of QLever: it makes the cache
 * queryable + revalidatable offline. Holds {@link CacheMetadata} records keyed
 * by the composite (url, varyKey). Response bytes live in the companion `responses` store in this same database.
 *
 * The store is scoped per identity (`solid-offline:<webId-hash>`, §7) via the
 * shared {@link dbNameForWebId} (see `scope.ts`) so logout-purge (P5) can drop
 * exactly one identity's DB.
 */

import { DEFAULT_DB_NAME, dbNameForWebId } from './scope.js';
import type { ByteCache } from './swr.js';
import type { CacheMetadata } from './types.js';

/** The last answer to a read that the shared cache does not hold (see `saved-reads.ts`). */
export interface SavedRead {
  /** Method, address and what was asked for: one row for each. */
  key: string;
  method: 'GET' | 'HEAD' | 'OPTIONS';
  url: string;
  accept: string;
  status: number;
  headers: [string, string][];
  body: ArrayBuffer;
  savedAt: number;
  /** Something changed after this was read, and the new answer is not here yet. */
  due?: boolean;
}

// Re-export the scoping helpers from their canonical home so existing importers
// (and the public API surface) keep working unchanged.
export { DEFAULT_DB_NAME, dbNameForWebId };

const STORE = 'metadata';
const DB_VERSION = 3;
const BYTES = 'responses';
const READS = 'reads';
const MAX_BODY_BYTES = 25 * 1024 * 1024;

/** What a new copy takes the place of: the keys of its bytes and of its metadata. */
export interface Superseded {
  bytes: Request[];
  rows: string[];
}

/**
 * The order in which the reads of one open store were sent and its copies settled. An answer that was
 * asked for before its resource was refused, deleted or replaced must not be written after that,
 * however late its body arrives, whether an app, a check or a change notice asked for it. Another
 * tab's store keeps an order of its own.
 */
class ReadOrder {
  private last = 0;
  private readonly dropped = new Map<string, number>();
  private readonly written = new Map<string, number>();
  next = (): number => ++this.last;
  drop(url: string, asked = this.next()): void {
    this.dropped.set(url, Math.max(asked, this.dropped.get(url) ?? 0));
  }
  write(of: string, asked: number): void {
    this.written.set(of, Math.max(asked, this.written.get(of) ?? 0));
  }
  overtaken({ url, key, status }: CacheMetadata, asked: number): boolean {
    const later = (each: number | undefined) => each !== undefined && asked < each;
    return (
      later(this.written.get(url)) ||
      later(this.written.get(key)) ||
      // A refusal brings nothing back, so it may follow another one.
      (status < 400 && later(this.dropped.get(url)))
    );
  }
}

/** Bound the cache's tee branch; leave the caller's network stream available. */
export async function responseBytes(response: Response): Promise<ArrayBuffer> {
  if (Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new RangeError('Offline cache body budget exceeded');
  }
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new RangeError('Offline cache body budget exceeded');
      chunks.push(value);
    }
  } catch (error) {
    // Awaiting cancellation of a tee branch waits for the caller's body too.
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Open (or upgrade) the metadata DB. The caller may inject an `indexedDB`
 * factory (the test suite injects `fake-indexeddb`); defaults to the global.
 */
export async function openMetadataDb(
  dbName: string,
  factory: IDBFactory = globalThis.indexedDB,
): Promise<IDBDatabase> {
  if (!factory) {
    throw new Error('[solid-offline] no IndexedDB available in this context');
  }
  return new Promise((resolve, reject) => {
    const req = factory.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'key' });
        os.createIndex('byUrl', 'url', { unique: false });
      }
      if (!db.objectStoreNames.contains(BYTES)) db.createObjectStore(BYTES);
      if (!db.objectStoreNames.contains(READS))
        db.createObjectStore(READS, { keyPath: 'key' }).createIndex('byUrl', 'url');
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

/** A thin, promise-based handle over the metadata object store. */
export class MetadataStore {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly check: () => void = () => {},
    private readonly order = new ReadOrder(),
  ) {}

  /** Take before a read is sent, for the write of its answer. */
  async asking(): Promise<number> {
    return this.order.next();
  }

  /** Whether the resource was refused, deleted or replaced since this answer was asked for. */
  async overtaken(record: CacheMetadata, asked: number): Promise<boolean> {
    return this.order.overtaken(record, asked);
  }

  /** The copies of `url` go: what was asked for before `asked`, or before now, is void. */
  async dropping(url: string, asked?: number): Promise<void> {
    this.order.drop(url, asked);
  }

  /** The answer to `asked` takes its place, under a whole address or one key: older ones are void. */
  async writing(of: string, asked: number): Promise<void> {
    this.order.write(of, asked);
  }

  /** Share the connection with a live session/resource fence checked at each commit. */
  withFence(check: () => void): MetadataStore {
    const both = () => {
      this.check();
      check();
    };
    return new MetadataStore(this.db, both, this.order);
  }

  private transaction(stores: string | string[], mode: IDBTransactionMode): IDBTransaction {
    this.check();
    return this.db.transaction(stores, mode);
  }

  /**
   * Buffer within the body budget, then atomically replace bytes and their metadata, and drop
   * what they `supersede`. An app closed at any moment keeps either the old copy or the new one.
   * Nothing is written when the resource settled otherwise since the answer was `asked` for.
   */
  async replace(
    request: Request,
    response: Response,
    record: CacheMetadata,
    superseded: Superseded = { bytes: [], rows: [] },
    asked = Number.POSITIVE_INFINITY,
  ): Promise<void> {
    const body = await responseBytes(response);
    if (this.order.overtaken(record, asked)) return;
    const tx = this.transaction([BYTES, STORE], 'readwrite');
    const done = txDone(tx);
    try {
      for (const old of superseded.bytes) tx.objectStore(BYTES).delete(old.url);
      for (const key of superseded.rows) tx.objectStore(STORE).delete(key);
      tx.objectStore(BYTES).put(this.byteRecord(response, body), request.url);
      tx.objectStore(STORE).put(record);
    } catch (error) {
      tx.abort();
      await done.catch(() => {});
      throw error;
    }
    await done;
  }

  /**
   * Drop the copies of one address that `which` picks, bytes and metadata together, and any bytes
   * under `orphan` that no other copy has.
   */
  async drop(
    url: string,
    which: (record: CacheMetadata) => boolean,
    bytesOf: (record: CacheMetadata) => string,
    orphan: string,
  ): Promise<void> {
    const tx = this.transaction([BYTES, STORE], 'readwrite');
    const done = txDone(tx);
    const rows = await promisifyRequest<CacheMetadata[]>(
      tx.objectStore(STORE).index('byUrl').getAll(url),
    );
    const left = new Set(rows.filter((row) => !which(row)).map(bytesOf));
    if (!left.has(orphan)) tx.objectStore(BYTES).delete(orphan);
    for (const row of rows.filter(which)) {
      tx.objectStore(BYTES).delete(bytesOf(row));
      tx.objectStore(STORE).delete(row.key);
    }
    await done;
  }

  private byteRecord(response: Response, body: ArrayBuffer) {
    return {
      body,
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
    };
  }

  /** Shared pod-body store. No Request or request headers are persisted. */
  get bytes(): ByteCache & Partial<Pick<MetadataStore, 'replace' | 'drop'>> {
    return this.byteCache;
  }

  private readonly byteCache = {
    replace: (...args: Parameters<MetadataStore['replace']>): Promise<void> =>
      this.replace(...args),
    drop: (...args: Parameters<MetadataStore['drop']>): Promise<void> => this.drop(...args),
    match: async (request: Request): Promise<Response | undefined> => {
      const tx = this.transaction(BYTES, 'readonly');
      const row = await promisifyRequest<
        | {
            body: ArrayBuffer;
            status: number;
            statusText: string;
            headers: [string, string][];
          }
        | undefined
      >(tx.objectStore(BYTES).get(request.url));
      return row && new Response(row.status === 204 || row.status === 205 ? null : row.body, row);
    },
    put: async (request: Request, response: Response): Promise<void> => {
      const body = await responseBytes(response);
      const tx = this.transaction(BYTES, 'readwrite');
      tx.objectStore(BYTES).put(this.byteRecord(response, body), request.url);
      await txDone(tx);
    },
    delete: async (request: Request): Promise<boolean> => {
      const tx = this.transaction(BYTES, 'readwrite');
      const store = tx.objectStore(BYTES);
      const existed = await promisifyRequest(store.count(request.url));
      store.delete(request.url);
      await txDone(tx);
      return existed > 0;
    },
  };

  async putRead(row: SavedRead): Promise<void> {
    const tx = this.transaction(READS, 'readwrite');
    tx.objectStore(READS).put(row);
    await txDone(tx);
  }

  /** Change or drop (undefined) each saved read of one address, in one transaction. */
  async updateReads(
    url: string,
    change: (row: SavedRead) => SavedRead | undefined,
  ): Promise<number> {
    const tx = this.transaction(READS, 'readwrite');
    const done = txDone(tx);
    const store = tx.objectStore(READS);
    const rows = await promisifyRequest<SavedRead[]>(store.index('byUrl').getAll(url));
    for (const row of rows) {
      const next = change(row);
      if (next) store.put(next);
      else store.delete(row.key);
    }
    await done;
    return rows.length;
  }

  /**
   * Drop saved reads older than `oldest`, then the oldest ones beyond `maxBytes` of bodies.
   * Resolves to the addresses that are still to be read back. One body is in memory at a time.
   */
  async pruneReads(oldest: number, maxBytes: number): Promise<string[]> {
    const tx = this.transaction(READS, 'readwrite');
    const done = txDone(tx);
    const store = tx.objectStore(READS);
    const rows: { key: string; url: string; savedAt: number; size: number; due: boolean }[] = [];
    const walked = new Promise<void>((resolve) => {
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resolve();
        const { key, url, savedAt, body, due } = cursor.value as SavedRead;
        rows.push({ key, url, savedAt, size: body.byteLength, due: due === true });
        cursor.continue();
      };
    });
    // A walk that fails ends the transaction, which rejects.
    await Promise.race([walked, done]);
    rows.sort((a, b) => b.savedAt - a.savedAt);
    let total = 0;
    const due = new Set<string>();
    for (const row of rows) {
      total += row.size;
      if (row.savedAt < oldest || total > maxBytes) store.delete(row.key);
      else if (row.due) due.add(row.url);
    }
    await done;
    return [...due];
  }

  /** Every saved read, or those of one address. */
  async getReads(url?: string): Promise<SavedRead[]> {
    const store = this.transaction(READS, 'readonly').objectStore(READS);
    return promisifyRequest<SavedRead[]>(
      url === undefined ? store.getAll() : store.index('byUrl').getAll(url),
    );
  }

  static async open(webId: string | undefined, factory?: IDBFactory): Promise<MetadataStore> {
    const db = await openMetadataDb(dbNameForWebId(webId), factory);
    return new MetadataStore(db);
  }

  /** For tests / advanced callers: open against an explicit DB name. */
  static async openNamed(dbName: string, factory?: IDBFactory): Promise<MetadataStore> {
    const db = await openMetadataDb(dbName, factory);
    return new MetadataStore(db);
  }

  async get(key: string): Promise<CacheMetadata | undefined> {
    const tx = this.transaction(STORE, 'readonly');
    const result = await promisifyRequest<CacheMetadata | undefined>(
      tx.objectStore(STORE).get(key),
    );
    return result;
  }

  async put(record: CacheMetadata): Promise<void> {
    const tx = this.transaction(STORE, 'readwrite');
    await promisifyRequest(tx.objectStore(STORE).put(record));
    await txDone(tx);
  }

  async delete(key: string): Promise<void> {
    const tx = this.transaction(STORE, 'readwrite');
    await promisifyRequest(tx.objectStore(STORE).delete(key));
    await txDone(tx);
  }

  /** All metadata entries for a given URL (across varyKeys). */
  async getByUrl(url: string): Promise<CacheMetadata[]> {
    const tx = this.transaction(STORE, 'readonly');
    const index = tx.objectStore(STORE).index('byUrl');
    return promisifyRequest<CacheMetadata[]>(index.getAll(url));
  }

  /**
   * All metadata entries (every (url, varyKey)). Used by P3's reconnect
   * ETag-resync sweep and disconnected `If-None-Match` polling to enumerate the
   * warmed set. Cheap relative to the network it saves; the warm budget bounds it.
   */
  async getAll(): Promise<CacheMetadata[]> {
    const tx = this.transaction(STORE, 'readonly');
    return promisifyRequest<CacheMetadata[]>(tx.objectStore(STORE).getAll());
  }

  /**
   * Record the last notification `state` (ETag carried in a change frame) for a
   * resource, across every cached variant of that URL. Lets the SW short-circuit
   * a self-caused change (`frame.state === lastState`) without a network round-trip.
   */
  async setLastState(url: string, state: string): Promise<void> {
    const records = await this.getByUrl(url);
    for (const record of records) {
      record.lastState = state;
      await this.put(record);
    }
  }

  /** Touch fetchedAt (used on a 304 — confirms provisional bytes are still fresh). */
  async touch(key: string, at: number = Date.now()): Promise<void> {
    await this.change(key, (row) => ({ ...row, fetchedAt: at }));
  }

  /**
   * The server confirmed these copies. One that was dropped or replaced since it was read, by a
   * refusal for example, stays as it is now.
   */
  async confirm(
    records: CacheMetadata[],
    news: Partial<Pick<CacheMetadata, 'fetchedAt' | 'lastState'>>,
  ): Promise<void> {
    for (const { key, etag, status } of records)
      await this.change(key, (row) =>
        row.etag === etag && row.status === status ? { ...row, ...news } : row,
      );
  }

  private async change(key: string, to: (row: CacheMetadata) => CacheMetadata): Promise<void> {
    const tx = this.transaction(STORE, 'readwrite');
    const done = txDone(tx);
    const store = tx.objectStore(STORE);
    const row = await promisifyRequest<CacheMetadata | undefined>(store.get(key));
    if (row) store.put(to(row));
    await done;
  }

  async clear(): Promise<void> {
    const tx = this.transaction(STORE, 'readwrite');
    await promisifyRequest(tx.objectStore(STORE).clear());
    await txDone(tx);
  }

  close(): void {
    this.db.close();
  }
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
