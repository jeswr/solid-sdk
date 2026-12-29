// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { ResponseBodyLimitError, readBoundedText } from "@jeswr/guarded-fetch";

/**
 * An app's saved copy of the pod documents it reads, for offline use (Contacts and Calendar).
 *
 * The copy is the documents of the last load that reached the pod: each GET body, its content
 * type and ETag, kept in one storage entry (`key`: the app's key per WebID and storage). When a
 * later GET cannot reach the pod at all, the saved body stands in. "Cannot reach" is narrow:
 * fetch's own network failure (a `TypeError`) while the device is known to be offline
 * (`offline()`: the browser's flag by default). A session or permission error, or a `TypeError`
 * from a bug while the device is online, is passed on unchanged, so an expired session never
 * looks like an offline app. HTTP errors are never replaced: a 404 or 410 removes the saved
 * document, and so does a 401 or 403 at once, whether or not a load is running or succeeds:
 * someone who may no longer read a document must not read it offline either. Writes never read
 * the copy.
 *
 * The copy is capped at `MAX_CACHE_CHARS`. By default a copy over the cap (or one storage
 * refuses) is not kept at all, because a partial copy would look complete offline (Contacts).
 * With `evict`, the least recently read documents are dropped first instead, never those of the
 * newest saved load of each group (`begin(group)`: Calendar keeps its calendar list and its
 * current window); only when those alone are too large is the whole copy dropped. Each kept
 * document's groups are saved with it (`pinned`), so the protection survives a reload, and a
 * document served from the copy while offline counts as read again: it becomes recent and is
 * recorded by the loads running, as a document read from the pod would be.
 */

/** The largest document body kept by default, in bytes (the apps' own RDF read limit). */
export const MAX_DOCUMENT_BYTES = 512 * 1024;

/** Remove every storage entry whose key starts with `prefix`. Never throws. */
export function removeSavedEntries(
  prefix: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
): void {
  try {
    const target = storage ?? globalThis.localStorage;
    const keys = Array.from({ length: target.length }, (_, index) => target.key(index));
    for (const key of keys) if (key?.startsWith(prefix)) target.removeItem(key);
  } catch {
    /* Storage may be blocked or unavailable. */
  }
}

/** The largest saved copy, in UTF-16 code units (localStorage's own unit). */
export const MAX_CACHE_CHARS = 2 * 1024 * 1024;

export interface CachedDocument {
  body: string;
  etag: string | null;
  type: string;
}
export type CacheStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export interface ReadCacheOptions {
  /** Whether the device is known to be offline. Default: the browser's `navigator.onLine`. */
  offline?: () => boolean;
  /** Settings > Offline; `null` while the settings are still loading. Default: on. */
  enabled?: boolean | null;
  /** The largest document body kept, in bytes. Default: `MAX_DOCUMENT_BYTES`. */
  maxBodyBytes?: number;
  /**
   * Over the cap, drop the least recently read documents (never the newest saved load's of each
   * group) instead of the whole copy. Default: off.
   */
  evict?: boolean;
  /** With `evict`: documents that may be dropped even when the newest load read them. */
  expendable?: (url: string) => boolean;
}
/** One load's record of the documents it read (or found missing: null). */
export interface CacheLoad {
  readonly id: number;
}
/** A saved document as stored: with eviction, the groups whose newest load read it. */
interface StoredDocument extends CachedDocument {
  pinned?: unknown;
}
interface ActiveLoad extends CacheLoad {
  group: string;
  changes: Map<string, CachedDocument | null>;
}

const browserOffline = () => globalThis.navigator?.onLine === false;

/** What a call to `fetch` asks for, without reading its body. */
export function requestOf(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request ? request.url : String(input));
  url.hash = "";
  return {
    url: url.href,
    method: (init?.method ?? request?.method ?? "GET").toUpperCase(),
    signal: init?.signal ?? request?.signal,
  };
}

function valid(entry: unknown): entry is [string, CachedDocument] {
  if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") return false;
  const doc = entry[1] as Partial<CachedDocument> | null;
  return (
    typeof doc === "object" &&
    doc !== null &&
    typeof doc.body === "string" &&
    typeof doc.type === "string" &&
    (doc.etag === null || typeof doc.etag === "string")
  );
}

export class OfflineReadCache {
  /** GETs answered from the saved copy, ever. The controller compares it around one load. */
  hits = 0;
  /** Requests that could not reach the pod (a network failure while offline), ever. */
  failures = 0;
  /** On, off, or not yet known (`null`: read and keep in memory, write nothing yet). */
  private enabled: boolean | null;
  private saved: Map<string, CachedDocument> | undefined;
  /** A load finished while the setting was unknown: write `saved` once it is known to be on. */
  private unsaved = false;
  /** Loads in progress, each recording every document read while it runs. */
  private readonly active = new Set<ActiveLoad>();
  private nextLoad = 0;
  /** The newest load saved so far; an older load finishing later is superseded. */
  private newestSaved = -1;
  /** Each group's newest saved documents, which eviction never drops (saved with the copy). */
  private readonly pinned = new Map<string, Set<string>>();
  constructor(
    private readonly storage: CacheStorage | null,
    private readonly key: string,
    private readonly options: ReadCacheOptions = {},
  ) {
    this.enabled = options.enabled === undefined ? true : options.enabled;
  }

  /** Off: nothing is saved or served, and the existing copy is removed. */
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) return this.clear();
    if (this.unsaved) this.write(this.load());
  }

  clear() {
    this.saved = new Map();
    this.unsaved = false;
    this.pinned.clear();
    // A load running now missed documents while the copy was off: it saves nothing.
    this.active.clear();
    try {
      this.storage?.removeItem(this.key);
    } catch {
      /* Storage may be blocked. */
    }
  }

  private load(): Map<string, CachedDocument> {
    if (this.saved) return this.saved;
    let entries: unknown = [];
    try {
      entries = JSON.parse(this.storage?.getItem(this.key) ?? "[]");
    } catch {
      /* A blocked store or a corrupt copy is no copy. */
    }
    this.saved = new Map();
    for (const [url, stored] of Array.isArray(entries) ? entries.filter(valid) : []) {
      const { pinned, ...doc } = stored as StoredDocument;
      // The protection of the previous session's newest loads, until each group saves again.
      for (const group of Array.isArray(pinned) ? pinned : []) {
        if (typeof group !== "string") continue;
        const urls = this.pinned.get(group) ?? new Set<string>();
        this.pinned.set(group, urls.add(url));
      }
      this.saved.set(url, doc);
    }
    return this.saved;
  }

  /** The copy as stored: with eviction, each pinned document names the groups pinning it. */
  private serialize(docs: Map<string, CachedDocument>): string {
    if (!this.options.evict) return JSON.stringify([...docs]);
    const groups = new Map<string, string[]>();
    for (const [group, urls] of this.pinned) {
      for (const url of urls) groups.set(url, [...(groups.get(url) ?? []), group]);
    }
    return JSON.stringify(
      [...docs].map(([url, doc]) => {
        const pinned = groups.get(url);
        return pinned ? [url, { ...doc, pinned }] : [url, doc];
      }),
    );
  }

  wrap(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
      const { url, method, signal } = requestOf(input, init);
      // Only loads already running when the request starts record its answer.
      const loads = [...this.active];
      let response: Response;
      try {
        response = await fetch(input, init);
      } catch (error) {
        if (signal?.aborted || !this.unreachable(error)) throw error;
        this.failures++;
        const copy = method === "GET" && this.enabled !== false ? this.load() : undefined;
        const saved = copy?.get(url);
        if (!copy || !saved) throw error;
        this.hits++;
        if (this.options.evict) {
          // Read again: the document becomes recent, and the loads running record it.
          copy.delete(url);
          copy.set(url, saved);
          for (const load of loads) load.changes.set(url, saved);
        }
        const headers = new Headers({ "content-type": saved.type });
        if (saved.etag !== null) headers.set("etag", saved.etag);
        return new Response(saved.body, { status: 200, headers });
      }
      if (method !== "GET" || this.enabled === false) return response;
      const refused = response.status === 401 || response.status === 403;
      if (refused) this.forget(url);
      if (!loads.length) return response;
      let doc: CachedDocument | null | undefined;
      if (refused || response.status === 404 || response.status === 410) doc = null;
      else if (response.ok) {
        try {
          doc = {
            body: await readBoundedText(
              response.clone(),
              this.options.maxBodyBytes ?? MAX_DOCUMENT_BYTES,
              signal,
            ),
            etag: response.headers.get("etag"),
            type: response.headers.get("content-type") ?? "text/turtle",
          };
        } catch (error) {
          // Too large to keep: the transport refuses it as well. Anything else is the reader's.
          if (!(error instanceof ResponseBodyLimitError)) throw error;
        }
      }
      for (const load of loads) {
        if (doc === undefined) load.changes.delete(url);
        else load.changes.set(url, doc);
      }
      return response;
    };
  }

  /** Take one document out of the saved copy now. */
  private forget(url: string) {
    const saved = this.load();
    if (!saved.has(url)) return;
    const next = new Map(saved);
    next.delete(url);
    for (const urls of this.pinned.values()) urls.delete(url);
    this.saved = next;
    if (this.enabled === null) this.unsaved = true;
    else this.write(next);
  }

  /** fetch's network failure, while the device is known to be offline. */
  private unreachable(error: unknown) {
    return error instanceof TypeError && (this.options.offline ?? browserOffline)();
  }

  /**
   * Start recording the documents one load reads. End it with `persist` or `end`. With `evict`,
   * the newest saved load of each `group` is kept whole.
   */
  begin(group = ""): CacheLoad {
    const load: ActiveLoad = { id: this.nextLoad++, group, changes: new Map() };
    this.active.add(load);
    return load;
  }

  /** Stop recording a load without saving it (it failed, or used the saved copy). */
  end(load: CacheLoad) {
    this.active.delete(load as ActiveLoad);
  }

  /**
   * Save what one load read. `replace` (a full load with discovery) keeps only those documents,
   * so documents removed elsewhere leave the copy; otherwise they are merged in. A load that
   * started before one already saved is superseded and saves nothing.
   */
  persist(load: CacheLoad, replace: boolean) {
    const current = load as ActiveLoad;
    const running = this.active.delete(current);
    if (!running || this.enabled === false || current.id < this.newestSaved) return;
    this.newestSaved = current.id;
    const next = replace ? new Map<string, CachedDocument>() : new Map(this.load());
    for (const [url, doc] of current.changes) {
      // Re-inserted, so the copy stays in order of last read (oldest first).
      next.delete(url);
      if (doc) next.set(url, doc);
    }
    this.pinned.set(
      current.group,
      new Set(
        [...current.changes].flatMap(([url, doc]) =>
          doc && !this.options.expendable?.(url) ? [url] : [],
        ),
      ),
    );
    this.saved = next;
    if (this.enabled === null) this.unsaved = true;
    else this.write(next);
  }

  private write(next: Map<string, CachedDocument>) {
    this.unsaved = false;
    try {
      const text = this.serialize(next);
      if (text.length <= MAX_CACHE_CHARS) {
        try {
          this.storage?.setItem(this.key, text);
          return;
        } catch (error) {
          if (!this.options.evict) throw error;
        }
      } else if (!this.options.evict) throw new RangeError("Saved copy is too large.");
      this.writeEvicted(next, text.length);
    } catch {
      // A partial copy would show a partial address book offline: keep none on this device.
      try {
        this.storage?.removeItem(this.key);
      } catch {
        /* Storage may be blocked. */
      }
    }
  }

  /**
   * Save the copy without its least recently read documents: first only as many as the cap
   * needs (or, when storage refused a copy within the cap, half of it, so the same full copy is
   * never offered again), then (storage still refusing) every one that is not pinned. Throws
   * when even the pinned documents cannot be saved.
   */
  private writeEvicted(all: Map<string, CachedDocument>, length: number) {
    const keep = new Set<string>();
    for (const urls of this.pinned.values()) for (const url of urls) keep.add(url);
    const trimmed = new Map(all);
    const target = length > MAX_CACHE_CHARS ? MAX_CACHE_CHARS : Math.floor(length / 2);
    let size = length;
    for (const entry of all) {
      if (size <= target) break;
      if (keep.has(entry[0])) continue;
      trimmed.delete(entry[0]);
      // The entry and the comma before or after it.
      size -= JSON.stringify(entry).length + 1;
    }
    const pinnedOnly = new Map([...all].filter(([url]) => keep.has(url)));
    for (const attempt of trimmed.size > pinnedOnly.size ? [trimmed, pinnedOnly] : [pinnedOnly]) {
      const text = this.serialize(attempt);
      if (text.length > MAX_CACHE_CHARS) continue;
      try {
        this.storage?.setItem(this.key, text);
        this.saved = attempt;
        return;
      } catch {
        /* Storage refused it: try the smaller copy. */
      }
    }
    throw new RangeError("The documents to keep are too large to save.");
  }
}
