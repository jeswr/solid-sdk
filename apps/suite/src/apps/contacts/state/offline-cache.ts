// AUTHORED-BY Claude Opus 5.5
import { ResponseBodyLimitError, readBoundedText } from "@jeswr/guarded-fetch";
import { MAX_RDF_BYTES } from "../lib/model/transport";

/**
 * Contacts' saved copy for offline use (07-parity-backlog, "Offline: full address book warmed").
 *
 * The address book is small and every load already reads all of it, so the copy is simply the
 * documents of the last load that reached the pod: each GET body, its content type and ETag,
 * kept in localStorage per WebID and storage. When a later GET cannot reach the pod at all, the
 * saved body stands in and the controller marks the state as `offline`. "Cannot reach" is
 * narrow: fetch's own network failure (a `TypeError`) while the device is known to be offline
 * (`offline()`: the browser's flag, or the shell's connection state). A session or permission
 * error, or a `TypeError` from a bug while the device is online, is passed on unchanged, so an
 * expired session never looks like an offline address book. HTTP errors are never replaced: a
 * 404 removes the saved document.
 *
 * Writes never use the copy. The controller refuses changes while it shows the copy, and the
 * ETags it holds make any later write conditional on the pod still matching it.
 */
export const CONTACTS_CACHE_PREFIX = "suite.contacts.cache.v1.";
export const contactsCacheKey = (webId: string, storageUrl: string) =>
  `${CONTACTS_CACHE_PREFIX}${webId}\u0000${storageUrl}`;
/** The offline outbox's keys (`outbox.ts`), here so the shell can count them without loading it. */
export const CONTACTS_OUTBOX_PREFIX = "suite.contacts.outbox.v1.";
export const contactsOutboxKey = (webId: string, storageUrl: string) =>
  `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000${storageUrl}`;
/** How many Contacts changes this account made offline that still wait on this device. Never throws. */
export function countQueuedContactChanges(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "getItem">,
): number {
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000`;
    let count = 0;
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (!key?.startsWith(prefix)) continue;
      const value: unknown = JSON.parse(String(target.getItem(key)));
      if (Array.isArray(value)) count += value.length;
    }
    return count;
  } catch {
    return 0;
  }
}
/** Delete every Contacts change this account made offline that still waits here. Never throws. */
export function discardQueuedContactChangesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
): void {
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000`;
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
export interface ContactsReadCacheOptions {
  /** Whether the device is known to be offline. Default: the browser's `navigator.onLine`. */
  offline?: () => boolean;
  /** Settings > Offline; `null` while the settings are still loading. Default: on. */
  enabled?: boolean | null;
}
/** One load's record of the documents it read (or found missing: null). */
export interface CacheLoad {
  readonly id: number;
}
interface ActiveLoad extends CacheLoad {
  changes: Map<string, CachedDocument | null>;
}

const browserOffline = () => globalThis.navigator?.onLine === false;

function requestOf(input: RequestInfo | URL, init?: RequestInit) {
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

export class ContactsReadCache {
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
  constructor(
    private readonly storage: CacheStorage | null,
    private readonly key: string,
    private readonly options: ContactsReadCacheOptions = {},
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
    this.saved = new Map(Array.isArray(entries) ? entries.filter(valid) : []);
    return this.saved;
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
        const saved = method === "GET" && this.enabled !== false ? this.load().get(url) : undefined;
        if (!saved) throw error;
        this.hits++;
        const headers = new Headers({ "content-type": saved.type });
        if (saved.etag !== null) headers.set("etag", saved.etag);
        return new Response(saved.body, { status: 200, headers });
      }
      if (method !== "GET" || this.enabled === false || !loads.length) return response;
      let doc: CachedDocument | null | undefined;
      if (response.status === 404 || response.status === 410) doc = null;
      else if (response.ok) {
        try {
          doc = {
            body: await readBoundedText(response.clone(), MAX_RDF_BYTES, signal),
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

  /** fetch's network failure, while the device is known to be offline. */
  private unreachable(error: unknown) {
    return error instanceof TypeError && (this.options.offline ?? browserOffline)();
  }

  /** Start recording the documents one load reads. End it with `persist` or `end`. */
  begin(): CacheLoad {
    const load: ActiveLoad = { id: this.nextLoad++, changes: new Map() };
    this.active.add(load);
    return load;
  }

  /** Stop recording a load without saving it (it failed, or used the saved copy). */
  end(load: CacheLoad) {
    this.active.delete(load as ActiveLoad);
  }

  /**
   * Save what one load read. `replace` (a full load with discovery) keeps only those documents,
   * so contacts deleted elsewhere leave the copy; otherwise they are merged in. A load that
   * started before one already saved is superseded and saves nothing.
   */
  persist(load: CacheLoad, replace: boolean) {
    const current = load as ActiveLoad;
    const running = this.active.delete(current);
    if (!running || this.enabled === false || current.id < this.newestSaved) return;
    this.newestSaved = current.id;
    const next = replace ? new Map<string, CachedDocument>() : new Map(this.load());
    for (const [url, doc] of current.changes) {
      if (doc) next.set(url, doc);
      else next.delete(url);
    }
    this.saved = next;
    if (this.enabled === null) this.unsaved = true;
    else this.write(next);
  }

  private write(next: Map<string, CachedDocument>) {
    this.unsaved = false;
    try {
      const text = JSON.stringify([...next]);
      if (text.length > MAX_CACHE_CHARS) throw new RangeError("Contacts copy is too large.");
      this.storage?.setItem(this.key, text);
    } catch {
      // A partial copy would show a partial address book offline: keep none on this device.
      try {
        this.storage?.removeItem(this.key);
      } catch {
        /* Storage may be blocked. */
      }
    }
  }
}

/** Remove every saved Contacts copy of one account, whichever storage it was read from. */
export function clearContactsCachesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
) {
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CONTACTS_CACHE_PREFIX}${webId}\u0000`;
    const keys: string[] = [];
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) target.removeItem(key);
  } catch {
    /* Storage may be blocked or unavailable. */
  }
}
