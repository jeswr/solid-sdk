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
  private enabled = true;
  private saved: Map<string, CachedDocument> | undefined;
  /** Documents read (or found missing: null) since the copy was last saved. */
  private changes = new Map<string, CachedDocument | null>();
  constructor(
    private readonly storage: CacheStorage | null,
    private readonly key: string,
    private readonly options: ContactsReadCacheOptions = {},
  ) {}

  /** Off: nothing is saved or served, and the existing copy is removed. */
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  clear() {
    this.saved = new Map();
    this.changes.clear();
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
      let response: Response;
      try {
        response = await fetch(input, init);
      } catch (error) {
        if (signal?.aborted || !this.unreachable(error)) throw error;
        this.failures++;
        const saved = method === "GET" && this.enabled ? this.load().get(url) : undefined;
        if (!saved) throw error;
        this.hits++;
        const headers = new Headers({ "content-type": saved.type });
        if (saved.etag !== null) headers.set("etag", saved.etag);
        return new Response(saved.body, { status: 200, headers });
      }
      if (method !== "GET" || !this.enabled) return response;
      if (response.status === 404 || response.status === 410) this.changes.set(url, null);
      else if (response.ok) {
        try {
          this.changes.set(url, {
            body: await readBoundedText(response.clone(), MAX_RDF_BYTES, signal),
            etag: response.headers.get("etag"),
            type: response.headers.get("content-type") ?? "text/turtle",
          });
        } catch (error) {
          // Too large to keep: the transport refuses it as well. Anything else is the reader's.
          if (!(error instanceof ResponseBodyLimitError)) throw error;
          this.changes.delete(url);
        }
      }
      return response;
    };
  }

  /** fetch's network failure, while the device is known to be offline. */
  private unreachable(error: unknown) {
    return error instanceof TypeError && (this.options.offline ?? browserOffline)();
  }

  /**
   * Save what was read since the last save. `replace` (a full load with discovery) keeps only
   * those documents, so contacts deleted elsewhere leave the copy; otherwise they are merged in.
   */
  persist(replace: boolean) {
    if (!this.enabled) return;
    const next = replace ? new Map<string, CachedDocument>() : new Map(this.load());
    for (const [url, doc] of this.changes) {
      if (doc) next.set(url, doc);
      else next.delete(url);
    }
    this.changes.clear();
    this.saved = next;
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
