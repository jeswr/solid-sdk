// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// Shared, backend-neutral internals (not exported from the package).
import { StorageError } from "./errors.js";
import type { Body, Entry, Page, PageCursor } from "./types.js";

/** Fetch keepalive bodies must fit the browser's 64 KiB budget without consuming streams. */
export function validateKeepalive(
  method: string,
  url: string,
  body: Body | null | undefined,
  keepalive: boolean | undefined,
): void {
  if (keepalive !== undefined && typeof keepalive !== "boolean")
    throw new TypeError("keepalive must be a boolean");
  if (!keepalive) return;
  const size =
    body == null
      ? 0
      : typeof body === "string"
        ? new TextEncoder().encode(body).byteLength
        : body instanceof Uint8Array
          ? body.byteLength
          : body instanceof Blob
            ? body.size
            : NaN;
  if (!Number.isSafeInteger(size) || size < 0 || size > 64 * 1024) {
    throw new StorageError("bad-request", {
      method,
      url,
      message:
        "keepalive requires a known body size of at most 64 KiB; use the outbox for larger or streaming bodies",
    });
  }
}

/** ADR-003 §4: listAll stops here. */
export const MAX_PAGES = 10_000;

/** Reject invalid byte caps rather than silently disabling a security limit. */
export function validateMaxBytes(maxBytes: number | undefined): void {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
    throw new TypeError("maxBytes must be a non-negative safe integer");
  }
}

export function listingTooLarge(url: string, maxBytes: number): StorageError {
  return new StorageError("payload-too-large", {
    method: "GET",
    url,
    message: `GET ${url}: listing exceeds max size (${maxBytes} response bytes per page)`,
  });
}

/** Throw `network` (retryable: false) when the caller's signal has fired. */
export function throwIfAborted(method: string, url: string, signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new StorageError("network", {
      method,
      url,
      retryable: false,
      cause: signal.reason,
      message: `${method} ${url} aborted`,
    });
  }
}

/**
 * Collect any supported body into bytes. Strings are UTF-8 encoded. Aborting `signal` cancels a
 * pending stream and stops collection early; callers must re-check the signal before committing.
 * A failing stream becomes a non-retryable `network` StorageError for `method url` (the body is
 * spent), or the abort error when the signal fired.
 */
export async function toBytes(
  body: Body,
  signal?: AbortSignal,
  method = "PUT",
  url = "",
): Promise<Uint8Array> {
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return new Uint8Array(body);
  const reader = (body instanceof Blob ? body.stream() : body).getReader();
  const cancel = () => void reader.cancel(signal?.reason).catch(() => undefined);
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch (cause) {
    throwIfAborted(method, url, signal);
    throw new StorageError("network", {
      method,
      url,
      cause,
      retryable: false,
      message: `${method} ${url}: the request body failed`,
    });
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Iterate every page of a listing (ADR-003 §4): loop guard on repeated cursors and a page cap. */
export async function* paginate(
  container: string,
  list: (cursor: PageCursor | undefined) => Promise<Page<Entry>>,
  signal: AbortSignal | undefined,
): AsyncGenerator<Entry> {
  const seen = new Set<string>();
  let cursor: PageCursor | undefined;
  for (let pages = 0; ; pages++) {
    throwIfAborted("GET", cursor?.url ?? container, signal);
    if (pages >= MAX_PAGES) {
      throw new StorageError("invalid-response", {
        method: "GET",
        url: container,
        message: `Listing ${container} exceeds ${MAX_PAGES} pages`,
      });
    }
    const page = await list(cursor);
    // ADR-003 §4: an abort stops iteration between entries and before completion too.
    for (const item of page.items) {
      throwIfAborted("GET", cursor?.url ?? container, signal);
      yield item;
    }
    throwIfAborted("GET", cursor?.url ?? container, signal);
    if (page.next === null) return;
    if (seen.has(page.next.url) || page.next.url === container) {
      throw new StorageError("invalid-response", {
        method: "GET",
        url: page.next.url,
        message: `Listing ${container} repeats page ${page.next.url}`,
      });
    }
    seen.add(page.next.url);
    cursor = page.next;
  }
}

/** Same origin, and the path is the root's or below it (path-segment boundary). */
export function isWithin(url: string, root: string): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const base = new URL(root);
  if (target.origin !== base.origin || target.username || target.password) return false;
  const prefix = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  return target.pathname === base.pathname || target.pathname.startsWith(prefix);
}

/** Solid path arithmetic: the container one level up, or null at the storage root. */
export function pathParent(url: string, root: string): string | null {
  const target = new URL(url);
  target.search = "";
  target.hash = "";
  if (target.href === new URL(root).href) return null;
  const parent = new URL(target.pathname.endsWith("/") ? ".." : ".", target);
  return parent.href;
}

// A verification HEAD that failed with one of these said nothing about the created resource:
// the exchange did not complete, or the caller may append but not read. Every other failure
// (404, a redirect, malformed or oversized headers) contradicts the Location and stays opaque.
const UNOBSERVED = new Set(["network", "server", "rate-limited", "unauthenticated", "forbidden"]);

/**
 * Error for a POST create whose Location passed every pre-HEAD check but whose verification
 * HEAD failed. An unobservable destination is reported in `committedUrl` so the caller can
 * reconcile instead of repeating the POST; a contradicted one is withheld. Never retryable.
 */
export function unverifiedCreate(parent: string, dest: string, cause: unknown): StorageError {
  const unobserved = cause instanceof StorageError && UNOBSERVED.has(cause.code);
  return new StorageError("invalid-response", {
    method: "POST",
    url: parent,
    retryable: false,
    message: unobserved
      ? "Created, but could not observe the created Location"
      : "Could not verify created Location",
    ...(unobserved ? { committedUrl: dest, cause } : {}),
  });
}
