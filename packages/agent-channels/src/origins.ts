// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
import {
  createGuardedFetch,
  type GuardOptions,
  type guardedFetch,
  ResponseBodyTooLargeError,
  refuseRedirects,
} from "@jeswr/guarded-fetch";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { ResponseSizeRefusedError } from "./errors.js";

const MAX_BODY_BYTES = 1024 * 1024;

/** Buffer only under the guard's deadline, without waiting for source cancellation. */
async function bufferRequestBody(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) throw new TypeError("request body exceeds cap (1 MiB)");
      chunks.push(value.slice());
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    signal.removeEventListener("abort", onAbort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Trusted injection constructs a single-hop DNS-pinning transport (or a test fake). */
export interface OriginFetchOptions {
  /** Apply maxRedirects at construction; do not wrap an already-following transport. */
  readonly createTransport?: (options: {
    readonly maxRedirects: 0;
    readonly allowLoopback: boolean;
    /** Must run after all transport preflight awaits, immediately before dispatch. */
    readonly beforeDispatch?: () => void;
    /** Present only when configured: the response body cap the transport must apply. */
    readonly maxBytes?: number;
  }) => typeof guardedFetch;
  readonly allowLoopback?: boolean;
  /**
   * Response body cap in bytes, at most (and by default) 1 MiB. Both the outer guard and the
   * transport factory apply it while reading the network body, so a larger stream is cancelled.
   */
  readonly maxResponseBytes?: number;
  readonly dnsLookup?: GuardOptions["dnsLookup"];
}
/** Request-local fence, never a way to override origin or guard policy. */
export interface OriginRequestInit extends RequestInit {
  readonly beforeDispatch?: () => void;
}
/** Snapshot ORIGINS; reject before DNS or connection and refuse every redirect. */
export function createOriginScopedFetch(
  origins: ReadonlySet<string>,
  options: OriginFetchOptions = {},
): (input: Parameters<typeof guardedFetch>[0], init?: OriginRequestInit) => Promise<Response> {
  const { createTransport = createNodeGuardedFetch, allowLoopback, dnsLookup } = options;
  const { maxResponseBytes } = options;
  if (
    maxResponseBytes !== undefined &&
    (!Number.isSafeInteger(maxResponseBytes) ||
      maxResponseBytes <= 0 ||
      maxResponseBytes > MAX_BODY_BYTES)
  )
    throw new RangeError("invalid response body cap");
  const allowed = new Set(origins);
  for (const origin of allowed) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw new TypeError("invalid binding origin");
    }
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      !["https:", "http:"].includes(url.protocol)
    )
      throw new TypeError("invalid binding origin");
  }
  function createSingleHop(beforeDispatch?: () => void) {
    const transport = createTransport(
      Object.freeze({
        allowLoopback: allowLoopback ?? false,
        maxRedirects: 0,
        ...(beforeDispatch ? { beforeDispatch } : {}),
        ...(maxResponseBytes === undefined ? {} : { maxBytes: maxResponseBytes }),
      }),
    );
    return refuseRedirects(transport);
  }
  // The outer guard is cheap and per request, so a nested size refusal is recorded locally:
  // guarded-fetch drops transport causes from its sanitised SsrfError.
  function createGuard(
    singleHop: typeof guardedFetch,
    onSizeRefusal: (responseOk: boolean) => void,
  ) {
    return createGuardedFetch({
      pinningFetch: async (input, init) => {
        // The guard always supplies init and its combined caller/deadline signal.
        const effective = init as RequestInit & { signal: AbortSignal };
        const body = effective.body;
        // Explicit streams are incompatible with keepalive and no-cors.
        const transportInit = {
          ...effective,
          body:
            body instanceof ReadableStream && (effective.keepalive || effective.mode === "no-cors")
              ? await bufferRequestBody(body, effective.signal)
              : body,
        };
        try {
          return await singleHop(input, transportInit);
        } catch (error) {
          if (error instanceof ResponseBodyTooLargeError) {
            onSizeRefusal(error.responseOk);
            throw new ResponseSizeRefusedError(error.responseOk);
          }
          // An inner guard may parse Location before refusal and retain it in its cause.
          // Replace the whole error rather than passing untrusted transport details outward.
          throw new TypeError("binding transport failed or refused redirect");
        }
      },
      allowLoopback,
      dnsLookup,
      maxBytes: maxResponseBytes ?? MAX_BODY_BYTES,
      requireDnsPinning: true,
      maxRedirects: 0,
    });
  }
  const defaultSingleHop = createSingleHop();
  return async (input, init) => {
    const beforeDispatch = init?.beforeDispatch;
    // Guard layers sanitize/wrap transport errors. Retain this request's exact fence refusal.
    let refusal: { error: unknown } | undefined;
    let nestedResponseOk: boolean | undefined;
    let fenced = false;
    const singleHop = beforeDispatch
      ? createSingleHop(() => {
          fenced = true;
          try {
            beforeDispatch();
          } catch (error) {
            refusal = { error };
            throw error;
          }
        })
      : defaultSingleHop;
    const guarded = createGuard(singleHop, (responseOk) => {
      nestedResponseOk = responseOk;
    });
    // Snapshot mutable URL/Request inputs before any asynchronous work.
    // Request construction resets inherited referrer settings unless supplied explicitly.
    const inherited = input instanceof Request ? input : undefined;
    let target: URL;
    try {
      target = new URL(input instanceof Request ? input.url : input);
    } catch {
      throw new TypeError("invalid binding request URL");
    }
    if (target.username || target.password)
      throw new TypeError("request URL must not carry userinfo (credentials)");
    let request: Request;
    try {
      request = new Request(inherited ?? target.href, {
        ...init,
        referrer: init?.referrer ?? inherited?.referrer,
        referrerPolicy: init?.referrerPolicy ?? inherited?.referrerPolicy,
      });
    } catch {
      // Native errors can echo URLs, referrers or other credential-bearing init values.
      throw new TypeError("invalid binding request");
    }
    const url = new URL(request.url);
    if (!allowed.has(url.origin)) throw new TypeError("request origin is outside binding ORIGINS");
    // guarded-fetch normalizes only part of Request; retain the effective policies explicitly.
    let response: Response;
    try {
      response = await guarded(request, {
        body: request.body,
        redirect: "manual",
        integrity: request.integrity,
        cache: request.cache,
        mode: request.mode,
        keepalive: request.keepalive,
        referrer: request.referrer,
        referrerPolicy: request.referrerPolicy,
      });
    } catch (error) {
      if (refusal) throw refusal.error;
      // Guard layers sanitise transport errors; keep only the request-local size refusal type.
      const responseOk =
        error instanceof ResponseBodyTooLargeError ? error.responseOk : nestedResponseOk;
      if (responseOk !== undefined) throw new ResponseSizeRefusedError(responseOk);
      throw error;
    }
    // A transport that drops beforeDispatch (e.g. an older guarded-fetch) would dispatch
    // unfenced; surface that loudly rather than treat the send as authorised.
    if (beforeDispatch && !fenced) {
      await Promise.allSettled([response.body?.cancel()]);
      throw new TypeError("binding transport did not run the dispatch fence");
    }
    return response;
  };
}
