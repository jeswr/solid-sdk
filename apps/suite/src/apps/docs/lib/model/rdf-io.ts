// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Ported from apps/pod-docs/src/rdf-io.ts.
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * The Pod-Docs data layer's ONE way to touch pod RDF I/O: read (via
 * `@jeswr/fetch-rdf`, force-revalidated), serialise (via `n3.Writer`) and the
 * minimal write/delete primitives. App modules never call `fetch`/`fetchRdf`
 * directly and never parse or serialise RDF inline (house rule: go through
 * `@jeswr/fetch-rdf` + `n3.Writer`, never a bespoke parser).
 */
import { type FetchedRdf, fetchRdf } from "@jeswr/fetch-rdf";
import { serializeTurtle } from "@jeswr/solid-docs";
import type { DatasetCore } from "@rdfjs/types";
import { ConcurrencyValidatorError, ResourceDeleteError, ResourceWriteError } from "./errors.js";

/**
 * Force conditional revalidation through any HTTP cache. Solid servers (CSS
 * included) send `ETag`/`Last-Modified` but no `Cache-Control`, so a browser
 * may answer a GET from a heuristically-fresh cache — handing read-modify-write
 * paths a stale ETag (spurious 412 on `If-Match`). `no-cache` keeps the cache
 * but forces a cheap conditional GET (304 when unchanged).
 */
export const REVALIDATE_HEADERS = { "cache-control": "no-cache" } as const;

/**
 * For a document itself. Its whole text is one literal and each earlier version another, so a long
 * report passes the usual limits (1 MB for a literal, 16 MB in all). Anything that could be saved
 * must open again.
 */
export const DOCUMENT_BUDGET = {
  maxBytes: 128 * 1024 * 1024,
  maxTermLength: 32 * 1024 * 1024,
  maxTotalTermLength: 128 * 1024 * 1024,
} as const;

/**
 * Fetch + parse a pod RDF document, always revalidating any cached copy.
 *
 * Same contract as `fetchRdf` (errors propagate as `RdfFetchError`; keep the
 * returned `etag` for conditional writes).
 *
 * @param fetchImpl - required account-scoped fetch implementation.
 * @param budget - {@link DOCUMENT_BUDGET} for a document; otherwise the library's limits.
 */
export function readRdf(
  url: string,
  fetchImpl: typeof fetch,
  budget?: typeof DOCUMENT_BUDGET,
): Promise<FetchedRdf> {
  return fetchRdf(url, { ...budget, fetch: fetchImpl, headers: REVALIDATE_HEADERS });
}

export { serializeTurtle };

/** Options for {@link writeRdf}. */
export interface WriteOptions {
  /** A single strong ETag is required unless `createOnly` is true. */
  etag?: string | null | undefined;
  /** Send `If-None-Match: *` — create only, never overwrite (412 if it exists). */
  createOnly?: boolean | undefined;
  /**
   * What was written is saved again next, which needs its validator. Some servers (Community Solid
   * Server) don't send one with the answer: read it back.
   */
  readBack?: boolean | undefined;
  /** Required account-scoped fetch implementation. */
  fetchImpl: typeof fetch;
  /** Optional Turtle prefix map for readable documents. */
  prefixes?: Record<string, string> | undefined;
}

/**
 * Serialise the dataset and `PUT` it as Turtle. Always sends an explicit
 * `Content-Type`. Servers that support it create intermediate containers on
 * PUT, so a deep path needs no separate container creation.
 *
 * @throws ConcurrencyValidatorError before I/O when a replacement lacks a strong ETag.
 * @throws ResourceWriteError on any non-2xx answer (412 = precondition failed:
 *   a concurrent edit under `etag`, or "already exists" under `createOnly`).
 */
/** One strong entity-tag, with an opaque value per HTTP's etagc grammar.
 * The end assertion also rejects trailing newlines; never normalize a validator. */
function strongValidator(url: string, etag: string | null | undefined): string {
  if (typeof etag !== "string" || !/^"[\x21\x23-\x7e\x80-\xff]*"(?![\s\S])/u.test(etag))
    throw new ConcurrencyValidatorError(url);
  return etag;
}

export async function writeRdf(
  url: string,
  dataset: DatasetCore,
  opts: WriteOptions,
): Promise<{ etag: string | null }> {
  const headers: Record<string, string> = { "content-type": "text/turtle" };
  if (opts.createOnly) {
    headers["if-none-match"] = "*";
  } else {
    headers["if-match"] = strongValidator(url, opts.etag);
  }
  const body = await serializeTurtle(dataset, opts.prefixes);
  const init: RequestInit = { method: "PUT", redirect: "error", headers, body };
  const res = await opts.fetchImpl(url, init);
  if (!res.ok) throw new ResourceWriteError(url, res.status);
  const etag = res.headers.get("etag");
  if (!etag && opts.readBack) return { etag: await validatorOf(url, body, opts.fetchImpl) };
  return { etag };
}

/**
 * The validator of what was just written at `url`, read back from a server that doesn't send it
 * with the write. Null unless it still holds exactly those bytes: another writer's version is not
 * this one's to replace or delete.
 */
export async function validatorOf(
  url: string,
  written: string | Uint8Array,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const res = await fetchImpl(url, { redirect: "error", headers: { "cache-control": "no-cache" } });
  if (!res.ok) return null;
  const held = new Uint8Array(await res.arrayBuffer());
  const bytes = typeof written === "string" ? new TextEncoder().encode(written) : written;
  return held.length === bytes.length && held.every((byte, index) => byte === bytes[index])
    ? res.headers.get("etag")
    : null;
}

/**
 * Create a new member of `container` with `POST` and a `Slug`. WAC needs only Append on the
 * container for this, whereas a `PUT` create also needs Append on the new resource itself.
 * The dataset names its subject up front, so the server must honour the slug exactly.
 *
 * @throws ResourceWriteError on any non-2xx answer, or (status 502) when the server created
 *   the member under another URL than `${container}${slug}`.
 */
export async function createRdfChild(
  container: string,
  slug: string,
  dataset: DatasetCore,
  fetchImpl: typeof fetch,
): Promise<{ etag: string | null }> {
  const expected = new URL(encodeURIComponent(slug), container).href;
  const body = await serializeTurtle(dataset);
  const res = await fetchImpl(container, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "text/turtle", slug },
    body,
  });
  if (!res.ok) throw new ResourceWriteError(expected, res.status);
  const location = res.headers.get("location");
  if (!location || new URL(location, container).href !== expected)
    throw new ResourceWriteError(expected, 502);
  return { etag: res.headers.get("etag") };
}

/**
 * Delete a resource. A `404`/`410` is treated as success (idempotent delete —
 * the resource is already gone, the caller's desired end state).
 *
 * @param fetchImpl - required account-scoped fetch implementation.
 * @throws ConcurrencyValidatorError when a given etag is not one strong validator.
 * @throws ResourceDeleteError on any other non-2xx answer (412 when the etag no longer matches).
 */
export async function deleteRdf(
  url: string,
  fetchImpl: typeof fetch,
  /** When given (even null), the delete is conditional on this strong validator. */
  etag?: string | null,
): Promise<void> {
  const init: RequestInit = { method: "DELETE", redirect: "error" };
  if (etag !== undefined) init.headers = { "if-match": strongValidator(url, etag) };
  const res = await fetchImpl(url, init);
  if (res.ok || res.status === 404 || res.status === 410) return;
  throw new ResourceDeleteError(url, res.status);
}

/** Derive a friendly name from a resource URL (last non-empty path segment). */
export function nameFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const segments = u.pathname.split("/").filter(Boolean);
    const last = segments.at(-1);
    return last ? decodeURIComponent(last) : u.hostname;
  } catch {
    return url;
  }
}
