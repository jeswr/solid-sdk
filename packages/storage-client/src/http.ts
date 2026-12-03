// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// HTTP plumbing shared by the network backends: scope-checked requests, network-error mapping,
// Link / WAC-Allow parsing and ReadResult construction (ADR-003 §2, §6, §7). Not exported.
import { assertWithinPodScope, redactUserinfo } from "@jeswr/guarded-fetch";
import { type ParsedLink, parseLinkHeaders, parseWacAllow } from "@jeswr/storage-capabilities";
import { StorageError, storageErrorFrom } from "./errors.js";
import { throwIfAborted, validateKeepalive } from "./internal.js";
import type { AuthFetch, Body, LinkTarget, ReadResult, ResourceKind } from "./types.js";

/**
 * `value` with any userinfo removed. Parse first so every authority spelling (backslashes, mixed
 * slashes) is normalised to `//` before redaction; unparseable text has its backslashes folded.
 */
function redacted(value: unknown): string {
  const text = String(value);
  return redactUserinfo(URL.canParse(text) ? new URL(text).href : text.replaceAll("\\", "/"));
}

/**
 * Fail closed before any request: `url` must lie within the storage `root` (guarded-fetch
 * pod-scope rules: same origin, path boundary, no credentials, no encoded delimiters).
 * Returns the canonical URL, which is the one fetched.
 */
export function scoped(root: string, method: string, url: string): string {
  try {
    // Absolute URLs only: guarded-fetch would resolve a relative reference against the root.
    if (typeof url !== "string" || !URL.canParse(url)) throw new TypeError("not an absolute URL");
    // Fetch parses without a base. Same-scheme references like `https:host/path` can resolve
    // differently with a base, so validate the standalone destination before comparing both.
    const canonical = assertWithinPodScope(root, new URL(url).href);
    if (canonical !== assertWithinPodScope(root, url)) throw new TypeError("ambiguous URL");
    // The slashless alias of the root is the root (guarded-fetch accepts both spellings), with
    // any query or fragment kept, so parents and listings never step above the storage.
    // The suffix is sliced from the href, not rebuilt from URL.search/hash, which report an
    // empty `?` or `#` as "" and would silently drop it.
    const parsed = new URL(canonical);
    parsed.search = "";
    parsed.hash = "";
    const suffix = canonical.slice(parsed.href.length);
    return `${parsed.href}/` === root ? `${root}${suffix}` : canonical;
  } catch (cause) {
    // Never echo embedded credentials (guarded-fetch redacts its own messages too).
    const shown = redacted(url);
    throw new StorageError("scope", {
      method,
      url: shown,
      cause,
      message: `${method} ${shown} is outside the storage ${redacted(root)}`,
    });
  }
}

/** Scope and validate a listing container before requests or pagination can check aborts. */
export function listingContainer(root: string, url: string, versionQuery = false): string {
  const container = scoped(root, "GET", url);
  // Empty query/fragment delimiters survive in href even though URL.search/hash report "".
  if ((!versionQuery && /[?#]/.test(container)) || container.includes("#")) {
    throw new StorageError("bad-request", {
      method: "GET",
      url: container,
      message: "list() takes a container URL without a query or fragment",
    });
  }
  return container;
}

/**
 * Send one request. Redirects are never followed (a 3xx surfaces as `invalid-response`).
 * Transport failures become `network` (retryable), aborts become non-retryable `network`.
 */
export async function send(
  fetch: AuthFetch,
  method: string,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  body?: Body,
  revalidate = false,
  keepalive?: boolean,
): Promise<Response> {
  throwIfAborted(method, url, signal);
  validateKeepalive(method, url, body, keepalive);
  try {
    return await fetch(url, {
      method,
      headers,
      redirect: "manual",
      ...(keepalive === undefined ? {} : { keepalive }),
      ...(revalidate ? { cache: "no-cache" } : {}),
      ...(signal ? { signal } : {}),
      ...(body === undefined
        ? {}
        : { body: body as NonNullable<Parameters<AuthFetch>[1]>["body"] }),
      ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
    });
  } catch (cause) {
    throwIfAborted(method, url, signal);
    throw new StorageError("network", {
      method,
      url,
      cause,
      retryable: !(body instanceof ReadableStream),
      message: `${method} ${url} failed: network`,
    });
  }
}

/** Release an unread body without waiting (a tee'd body's cancel can stay pending). */
export function discard(body: ReadableStream<Uint8Array> | null): void {
  body?.cancel().catch(() => undefined);
}

/**
 * Shared capped-body reader, extracted from LWS JSON collection. Count actual streamed bytes
 * before decoding or parsing; never trust Content-Length. Cancellation must not delay rejection
 * (tee'd bodies and hostile sources may never settle their cancellation promise).
 */
export async function boundedText(
  result: Pick<ReadResult, "url" | "body">,
  maxBytes: number,
  overflow: StorageError,
  signal?: AbortSignal,
): Promise<string> {
  let text = "";
  let size = 0;
  const decoder = new TextDecoder();
  if (result.body) {
    const reader = result.body.getReader();
    const cancel = () => void reader.cancel(signal?.reason).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      throwIfAborted("GET", result.url, signal);
      for (;;) {
        const chunk = await reader.read();
        throwIfAborted("GET", result.url, signal);
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) throw overflow;
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      signal?.removeEventListener("abort", cancel);
      cancel();
      reader.releaseLock();
    }
  }
  return text;
}

/**
 * Throw the mapped StorageError for a non-success response. An abort while its error body is
 * read becomes the non-retryable abort error, never a retryable server error.
 */
export async function failed(
  method: string,
  url: string,
  response: Response,
  signal?: AbortSignal,
): Promise<never> {
  const error = await storageErrorFrom(method, url, response);
  throwIfAborted(method, url, signal);
  throw error;
}

/** Lower-cased media type of a Content-Type value, without parameters, or null. */
export function mediaTypeOf(value: string | null): string | null {
  const type = value?.split(";")[0]?.trim().toLowerCase();
  return type ? type : null;
}

/** `rel → targets` for links whose context is the response URL (anchored links are ignored). */
export function linksOf(
  response: Response,
  url: string,
  method: string,
): Map<string, LinkTarget[]> {
  let parsed: readonly ParsedLink[];
  try {
    parsed = parseLinkHeaders(response.headers.get("link"), url, {
      maxBytes: 64 * 1024,
      maxMembers: 1024,
      maxResolvedBytes: 1024 * 1024,
      onOverflow: "throw",
    });
  } catch (cause) {
    discard(response.body);
    throw new StorageError("invalid-response", {
      method,
      url,
      cause,
      message: `${method} ${url}: Link headers could not be fully inspected`,
    });
  }
  const links = new Map<string, LinkTarget[]>();
  for (const link of parsed) {
    if (link.context !== url) continue;
    const params: Record<string, string> = {};
    for (const [name, value] of link.parameters) {
      if (name !== "rel" && name !== "anchor" && !(name in params)) params[name] = value;
    }
    for (const rel of new Set(link.rel)) {
      const targets = links.get(rel) ?? [];
      targets.push({ target: link.target, params });
      links.set(rel, targets);
    }
  }
  return links;
}

const WAC_MODES = ["read", "write", "append", "control"] as const;

/** The `user` group of a `WAC-Allow` header and whether it proves an identified requester. */
export interface WacAllowView {
  /** The modes the `user` group literally grants (a mode it omits is `false`, not unknown). */
  user: NonNullable<ReadResult["allow"]>;
  /**
   * True when `user` grants a mode beyond `public` (an absent `public` group grants nothing), so
   * the header was answered to an identified requester and a withheld mode is a real denial.
   * False means `user` may be the anonymous view (CSS: `user="read",public="read"` for the owner).
   */
  identified: boolean;
}

type WacHeaderSource = string | null | undefined | { get(name: string): string | null };

/**
 * Read a `WAC-Allow` header (a value, or any object with `get`, such as `Headers`) into its
 * three-state {@link WacAllowView}, or null when the header is absent or unparseable (WAC §6.1
 * syntax). A header without a `user` group, or with a differently-cased `User` group, parses to
 * an all-false, non-identified view; `user="",public="read"` likewise.
 */
export function wacAllowView(header: WacHeaderSource): WacAllowView | null {
  const value = typeof header === "string" || !header ? (header ?? null) : header.get("wac-allow");
  const parsed = value === null ? undefined : parseWacAllow(value);
  if (!parsed) return null;
  const has = (mode: (typeof WAC_MODES)[number]) => parsed.user.includes(mode);
  return {
    user: {
      read: has("read"),
      write: has("write"),
      append: has("append"),
      control: has("control"),
    },
    identified: parsed.user.some((mode) => !parsed.public.includes(mode)),
  };
}

/**
 * The requester's WAC-Allow `user` permissions from a `WAC-Allow` header value, or null when the
 * header is absent, malformed or cannot speak for the signed-in agent.
 *
 * `user` describes whoever sent the request. Reactive authentication sends credentials only after
 * a 401, so a publicly readable resource is answered to an anonymous request and its `user` group
 * is the anonymous view (CSS: `user="read",public="read"` even for the owner). A header proves an
 * identified requester only when `user` grants a mode beyond `public` (an absent `public`
 * group grants nothing). Without that proof, withheld modes are unknown rather than denied, so
 * the result is null unless every mode is granted. A `false` mode is a real denial; null is unknown.
 */
export function wacAllowOf(header: WacHeaderSource): NonNullable<ReadResult["allow"]> | null {
  const view = wacAllowView(header);
  const complete = view && WAC_MODES.every((mode) => view.user[mode]);
  return view && (view.identified || complete) ? view.user : null;
}

/** The response's WAC-Allow as {@link wacAllowOf} reads it. */
export function allowOf(response: Response): ReadResult["allow"] {
  return wacAllowOf(response.headers);
}

/** A valid HTTP-date, or null. */
export function dateOf(value: string | null): Date | null {
  if (value === null) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time);
}

/** A declared Content-Length: decimal digits that are a safe integer, otherwise null. */
export function lengthOf(value: string | null): number | null {
  if (value === null || !/^\d{1,16}$/.test(value)) return null;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : null;
}

export interface ReadShape {
  status: 200 | 206 | 304;
  kind: ResourceKind;
  parent: string | null;
  metadataUrl: string | null;
  allow: ReadResult["allow"];
  links: Map<string, LinkTarget[]>;
  /** False for HEAD and 304: no body. */
  withBody: boolean;
}

/** A failed response body as a StorageError: `network`, non-retryable when `signal` aborted. */
function bodyFailure(url: string, signal: AbortSignal | undefined, cause: unknown): StorageError {
  try {
    throwIfAborted("GET", url, signal);
  } catch (aborted) {
    return aborted as StorageError;
  }
  return new StorageError("network", {
    method: "GET",
    url,
    cause,
    message: `GET ${url}: the response body failed`,
  });
}

export function readTooLarge(url: string, maxBytes: number): StorageError {
  return new StorageError("payload-too-large", {
    method: "GET",
    url,
    message: `GET ${url}: response exceeds maxBytes (${maxBytes})`,
  });
}

/** Re-expose a response body so that transport failures surface as StorageError, not TypeError. */
function mappedBody(
  body: ReadableStream<Uint8Array>,
  url: string,
  signal: AbortSignal | undefined,
  maxBytes?: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let size = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const abort = () => void reader.cancel(signal?.reason).catch(() => undefined);
        if (maxBytes !== undefined) signal?.addEventListener("abort", abort, { once: true });
        try {
          if (maxBytes !== undefined) throwIfAborted("GET", url, signal);
          const chunk = await reader.read();
          if (maxBytes !== undefined) throwIfAborted("GET", url, signal);
          if (chunk.done) {
            controller.close();
            return;
          }
          size += chunk.value.byteLength;
          if (maxBytes !== undefined && size > maxBytes) {
            abort();
            controller.error(readTooLarge(url, maxBytes));
            return;
          }
          controller.enqueue(chunk.value);
        } catch (cause) {
          if (maxBytes !== undefined) abort();
          controller.error(bodyFailure(url, signal, cause));
        } finally {
          signal?.removeEventListener("abort", abort);
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Pull only on demand, so a failure is classified (abort or transport) when it is read.
    { highWaterMark: 0 },
  );
}

async function collect(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (body) {
    const reader = body.getReader();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      chunks.push(chunk.value);
      size += chunk.value.byteLength;
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Build a ReadResult over a response. `body` is the live stream (its failures are `network`
 * StorageErrors); `bytes()/text()/blob()` buffer that same stream once and return copies, so use
 * either the stream or the buffered accessors, not both.
 */
export function readResultFrom(
  response: Response,
  url: string,
  shape: ReadShape,
  signal?: AbortSignal,
  maxBytes?: number,
): ReadResult {
  const contentType = response.headers.get("content-type");
  if (!shape.withBody) discard(response.body);
  const body =
    shape.withBody && response.body ? mappedBody(response.body, url, signal, maxBytes) : null;
  let buffered: Promise<Uint8Array> | undefined;
  const bytes = async () => {
    buffered ??= collect(body);
    return (await buffered).slice();
  };
  return {
    url,
    status: shape.status,
    etag: response.headers.get("etag"),
    contentType,
    lastModified: dateOf(response.headers.get("last-modified")),
    contentLength: lengthOf(response.headers.get("content-length")),
    mementoDatetime: dateOf(response.headers.get("memento-datetime")),
    body,
    bytes,
    text: async () => new TextDecoder().decode(await bytes()),
    blob: async () => new Blob([await bytes()], contentType ? { type: contentType } : {}),
    links: shape.links,
    parent: shape.parent,
    metadataUrl: shape.metadataUrl,
    kind: shape.kind,
    allow: shape.allow,
  };
}
