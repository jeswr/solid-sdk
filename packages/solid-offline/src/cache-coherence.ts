// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Shared byte-cache ↔ metadata COHERENCE primitives (internal).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ONE REVIEWED IMPLEMENTATION of the tricky cache-coherence rules that BOTH the
 * SWR engine (`swr.ts`) and the notification-invalidation pipeline
 * (`invalidation.ts`) must obey identically:
 *
 *   - the byte cache is keyed on a SYNTHETIC canonical `(url, varyKey)` Request
 *     (`cache-policy.ts#keyRequest`), so every read/delete passes `ignoreVary`
 *     and the stored response is written UN-mutated (its `Vary` is not stripped,
 *     `ignoreVary` stops the Cache API re-applying header matching) — that keeps
 *     `url`/`redirected`/`type` intact;
 *   - a metadata record is the 1:1 companion of those bytes (the client analogue
 *     of QLever): the SAME builder produces it from a (request, response) pair,
 *     including the short-TTL `negativeUntil` for a cacheable 403/404;
 *   - a change/revoke affects the WHOLE resource, so dropping bytes drops EVERY
 *     `Vary` variant for the URL, plus a defensive sweep of the canonical Turtle
 *     key in case an orphan byte entry exists with no metadata row (a no-leak hole).
 *
 * Previously each of these lived twice (once per file) — and the negative-cache
 * TTL was even hardcoded as a bare `30_000` in one copy while the other used the
 * named `NEGATIVE_CACHE_TTL_MS`, a latent drift. Consolidating here means the
 * reviewer audits the never-authoritative / no-leak coherence rules ONCE, and a
 * future change to (say) the negative-cache TTL or the synthetic-key write cannot
 * silently diverge between the two consumers.
 *
 * The per-file PURGE ORCHESTRATION (which broadcasts fire, whether to keep a
 * to-be-rewritten variant, how metadata rows are deleted) stays in each file —
 * those genuinely differ between the SWR and the notification paths and reading
 * them in place is clearer than a flag-driven shared function.
 *
 * Pure decisions over the same injected ports (`ByteCache`, `MetadataStore`) as
 * its callers — no `caches`/`indexedDB`/`fetch`/SW globals.
 * ────────────────────────────────────────────────────────────────────────────
 */

import {
  aclStatusFor,
  computeCacheKey,
  computeVaryKey,
  keyRequest,
  NEGATIVE_CACHE_TTL_MS,
  type RequestLike,
  type ResponseLike,
} from './cache-policy.js';
import { nextPages } from './listing-pages.js';
import { type MetadataStore, responseBytes, type Superseded } from './metadata-store.js';
import type { ByteCache } from './swr.js';
import type { CacheMetadata } from './types.js';

/**
 * We key the byte cache on our own synthetic canonical Request, so the stored
 * response's own `Vary` must NOT cause the Cache API to re-apply header matching
 * on top. We pass `ignoreVary` on every match/delete instead of mutating the
 * stored response — preserving its metadata (`url`, `redirected`, `type`).
 */
export const IGNORE_VARY: CacheQueryOptions = { ignoreVary: true };

/** The canonical RDF variant's varyKey — also the defensive orphan-sweep key. */
export const CANONICAL_TURTLE_VARY_KEY = 'accept=text/turtle';

/** The minimal Cache-API surface the coherence helpers touch (subset of `ByteCache`). */
export interface CoherenceByteCache {
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request, options?: CacheQueryOptions): Promise<boolean>;
  /** IndexedDB stores can commit both halves together after buffering. */
  replace?(
    request: Request,
    response: Response,
    record: CacheMetadata,
    superseded?: Superseded,
    asked?: number,
  ): Promise<void>;
  /** They can also drop both halves together. */
  drop?: MetadataStore['drop'];
}

/** Response headers as they may be kept on the device: no credentials, and none of our own. */
export function storedHeaders(source: Headers): Headers {
  const headers = new Headers(source);
  for (const name of [
    'authorization',
    'proxy-authorization',
    'dpop',
    'cookie',
    'set-cookie',
    'authentication-info',
    'proxy-authentication-info',
    'x-solid-offline-cache',
    'x-offline',
  ])
    headers.delete(name);
  return headers;
}

/** Project a `Response` onto the header-only shape the policy functions read. */
export function resLike(response: Response): ResponseLike {
  return {
    status: response.status,
    headers: response.headers,
    type: response.type,
    redirected: response.redirected,
  };
}

/**
 * Build the {@link CacheMetadata} record that is the 1:1 companion of a cacheable
 * response's bytes. `negative` (a cacheable 403/404) sets the short-TTL
 * `negativeUntil`; `lastState` records the notification ETag the invalidation
 * path carries (omitted on the SWR write path).
 */
export function metadataFromResponse(
  req: RequestLike,
  res: ResponseLike,
  now: number,
  negative: boolean,
  lastState?: string,
): CacheMetadata {
  const pages = nextPages(req.url, res.headers.get('link'));
  return {
    key: computeCacheKey(req, res),
    url: req.url,
    varyKey: computeVaryKey(req, res),
    etag: res.headers.get('etag') ?? undefined,
    contentType: res.headers.get('content-type') ?? undefined,
    fetchedAt: now,
    vary: res.headers.get('vary') ?? undefined,
    aclStatus: aclStatusFor(res.status),
    status: res.status,
    ...(pages.length ? { nextPages: pages } : {}),
    ...(lastState !== undefined ? { lastState } : {}),
    ...(negative ? { negativeUntil: now + NEGATIVE_CACHE_TTL_MS } : {}),
  };
}

/**
 * Make a cacheable answer the device's copy of its resource, in the place of the old cursor chain
 * and, with `variants`, of every other variant. Nothing is dropped until the whole body is here:
 * an app that is closed, or loses its network, half way through an update keeps the copy it had.
 * An answer that can't be kept, being too large or the device full, still ends the old copies,
 * which it has shown to be outdated. One `asked` for before the resource was refused, deleted or
 * replaced changes nothing.
 *
 * The bytes go under the CANONICAL `(url, varyKey)` key with the response's own headers, less
 * credentials; reads pass `ignoreVary` so the stored `Vary` can't re-apply header matching. The
 * caller's response stays readable.
 */
export async function replaceCopies(
  rl: RequestLike,
  response: Response,
  record: CacheMetadata,
  deps: {
    cache: CoherenceByteCache & ByteCache;
    meta: MetadataStore;
    beforeChange?(url: string): void;
  },
  { asked, variants }: { asked: number; variants: boolean },
  isWithinStorage?: (url: string) => boolean,
): Promise<void> {
  const { cache, meta } = deps;
  const copy = response.clone();
  const stale = () => meta.overtaken(record, asked);
  let arrived = false;
  try {
    const body = await responseBytes(copy);
    arrived = true;
    if (await stale()) return;
    // An answer for one variant voids older ones for that variant only. Before the rows are read,
    // so that one already being written is among them.
    await meta.writing(variants ? rl.url : record.key, asked);
    const rows = await meta.getByUrl(rl.url);
    const pages = await listingPages(rl.url, rows, deps, isWithinStorage);
    for (const page of pages) {
      deps.beforeChange?.(page.url);
      await meta.dropping(page.url, asked);
    }
    const old = [...(variants ? rows : []), ...pages.flatMap((page) => page.records)];
    // Their canonical key as well, whose bytes may have been left without their metadata.
    const swept = [...(variants ? [rl.url] : []), ...pages.map((page) => page.url)];
    const superseded: Superseded = {
      bytes: [
        ...old.map((row) => keyRequest(row.url, row.varyKey)),
        ...swept.map((url) => keyRequest(url, CANONICAL_TURTLE_VARY_KEY)),
      ],
      rows: old.map((row) => row.key),
    };
    const key = keyRequest(rl.url, record.varyKey);
    const kept = new Response(copy.body && body, {
      status: copy.status,
      statusText: copy.statusText,
      headers: storedHeaders(copy.headers),
    });
    if (cache.replace) return await cache.replace(key, kept, record, superseded, asked);
    // Consumers with a separate byte store, such as the Cache API, can't do it in one step: the
    // new copy is there before the old ones go.
    await cache.put(key, kept);
    await meta.put(record);
    for (const each of superseded.bytes)
      if (each.url !== key.url) await cache.delete(each, IGNORE_VARY).catch(() => false);
    for (const row of superseded.rows) if (row !== record.key) await meta.delete(row);
  } catch (error) {
    // Where the session ended or the resource changed, the same fence stops this as well.
    if (variants && (arrived || error instanceof RangeError) && !(await stale().catch(() => true)))
      await dropCopies(rl.url, deps, isWithinStorage).catch(() => {});
    throw error;
  }
}

/** Drop every variant of a resource, and its cursor chain: refused, gone or not to be kept. */
export async function dropCopies(
  url: string,
  deps: { cache: ByteCache; meta: MetadataStore; beforeChange?(url: string): void },
  isWithinStorage?: (url: string) => boolean,
  which: (record: CacheMetadata) => boolean = () => true,
): Promise<void> {
  // First: an older answer may be about to be written. One already being written is among the
  // rows read after this.
  await deps.meta.dropping(url);
  const records = (await deps.meta.getByUrl(url)).filter(which);
  // The old pagination links stay until every page they lead to is gone.
  for (const page of await listingPages(url, records, deps, isWithinStorage)) {
    deps.beforeChange?.(page.url);
    await deps.meta.dropping(page.url);
    await dropRecords(page.url, () => true, deps);
  }
  await dropRecords(url, which, deps);
}

async function dropRecords(
  url: string,
  which: (record: CacheMetadata) => boolean,
  { cache, meta }: { cache: CoherenceByteCache; meta: MetadataStore },
): Promise<void> {
  if (cache.drop)
    return cache.drop(
      url,
      which,
      (record) => keyRequest(url, record.varyKey).url,
      keyRequest(url, CANONICAL_TURTLE_VARY_KEY).url,
    );
  const records = (await meta.getByUrl(url)).filter(which);
  await deleteVariantBytes(
    cache,
    url,
    records.map((record) => record.varyKey),
  );
  for (const record of records) await meta.delete(record.key);
}

/**
 * Delete the BYTE entries for the given variant `varyKey`s of a URL, plus a
 * defensive sweep of the canonical Turtle key (in case an orphan byte entry
 * exists with no metadata row — a no-leak hole from a partial write).
 *
 * This is the byte half of "a change/revoke affects the whole resource". Metadata
 * rows are deleted by the caller, whose ordering + broadcast policy differs
 * between the SWR and notification paths.
 */
export async function deleteVariantBytes(
  cache: CoherenceByteCache,
  url: string,
  varyKeys: Iterable<string>,
): Promise<void> {
  let sawTurtle = false;
  for (const varyKey of varyKeys) {
    if (varyKey === CANONICAL_TURTLE_VARY_KEY) sawTurtle = true;
    await cache.delete(keyRequest(url, varyKey), IGNORE_VARY).catch(() => false);
  }
  if (!sawTurtle) {
    await cache.delete(keyRequest(url, CANONICAL_TURTLE_VARY_KEY), IGNORE_VARY).catch(() => false);
  }
}

/** The later pages that a listing's kept copies lead to, with what is kept of each. */
async function listingPages(
  container: string,
  records: CacheMetadata[],
  deps: { cache: ByteCache; meta: MetadataStore },
  // SWR has no StorageClient; stay within the listing's origin.
  isWithinStorage: (url: string) => boolean = (url) =>
    URL.canParse(url) && new URL(url).origin === new URL(container).origin,
): Promise<{ url: string; records: CacheMetadata[] }[]> {
  const pending = [{ url: container, records }];
  const seen = new Set([container]);
  for (const page of pending) {
    for (const record of page.records) {
      // Legacy records predate nextPages; their cached headers remain usable.
      const cached = record.nextPages
        ? undefined
        : await deps.cache.match(keyRequest(page.url, record.varyKey), IGNORE_VARY);
      for (const next of record.nextPages ??
        nextPages(page.url, cached?.headers.get('link') ?? null)) {
        if (seen.has(next) || !isWithinStorage(next)) continue;
        seen.add(next);
        pending.push({ url: next, records: await deps.meta.getByUrl(next) });
      }
      void cached?.body?.cancel().catch(() => undefined);
    }
  }
  return pending.slice(1);
}
