// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5
/**
 * Shared MANUAL-REDIRECT machinery, extracted from `./guard.ts` so both guarded fetches —
 * the SSRF guard ({@link ../guard.js}) and the pod-scope guard ({@link ../podScope.js}) —
 * follow redirects with the SAME reviewed Fetch-spec semantics instead of two divergent
 * copies (the exact duplication this package exists to consolidate).
 *
 * Everything here is policy-free: which redirect targets are ALLOWED is each guard's job;
 * this module only answers "is this status a redirect?", "same origin?", and "what does the
 * next hop's init look like under standard Fetch redirect semantics?" (method-changing
 * redirects switch to GET and drop the body + Content-* headers; a cross-origin redirect
 * additionally strips credential headers and the body).
 */

import { hasBodyOverride, snapshotFetchInput } from "./request-snapshot.js";

/** Safe diagnostic target: never retain userinfo, query, or fragment. */
export function sanitizeUrl(value: string, base?: string): string {
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "(non-http(s) URL)";
    }
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    // Malformed authorities cannot be reliably separated from credentials.
    return "(invalid URL)";
  }
}

/** Discard without waiting: a retained clone can keep cancellation pending forever. */
export function cancelBody(res: Response): void {
  try {
    void res.body?.cancel().catch(() => {});
  } catch {
    // A locked or already-consumed body is also terminated by the transport abort.
  }
}

/** Validate resource limits before a fetcher can be used. */
export function validateLimit(name: string, value: number, integer: boolean): void {
  if (
    !Number.isFinite(value) ||
    (integer && !Number.isInteger(value)) ||
    (name === "timeoutMs" ? value <= 0 : value < 0)
  ) {
    throw new TypeError(
      `${name} must be a finite ${integer ? "non-negative integer" : "positive number"}.`,
    );
  }
}

/** Whether a status code is a redirect we re-validate + follow manually. */
export function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * Whether `res` is how a browser shows a manual redirect: `opaqueredirect`, status 0, no headers.
 * Its target cannot be read, so it can be returned or refused but never followed.
 */
export function isOpaqueRedirect(res: Response): boolean {
  return res.type === "opaqueredirect";
}

/** Whether two URLs share the same WHATWG origin (scheme + host + port). */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false; // an unparseable URL is never same-origin (fail safe → strip headers)
  }
}

/** The protocol of a URL string, or "" if unparseable. */
export function safeProtocol(u: string): string {
  try {
    return new URL(u).protocol;
  } catch {
    return "";
  }
}

/**
 * Redact any embedded userinfo (`scheme://user:pass@host…` or a scheme-relative
 * `//user:pass@host…`) from a URL-ish string BEFORE it is interpolated into an error message.
 * Both guards + the redirect-refusal wrapper echo user-/server-controlled URL values into
 * error messages that consumers surface into logs / item output — so a target or `Location`
 * like `https://u:p@host/x` must never leak its credentials through an error.
 *
 * This is a deliberately BROAD, best-effort textual scrub that also works on MALFORMED input
 * (where `new URL` threw, so the parser cannot be trusted — a value like `ht!tp://u:p@host/`
 * has no RFC-valid scheme yet still carries a secret). It replaces EVERY `//…@` authority-
 * userinfo span (global, scheme-prefix-agnostic) with `//<redacted>@`. The span is `[^/?#]*`
 * (NOT excluding whitespace or `@`): a malformed target like `https://alice:s3 cr3t@ho st/x`
 * would otherwise slip the scrub and leak the credential. Over-redaction is safe here (these
 * are error strings, not requests); under-redaction would leak — so the rule errs toward
 * redacting.
 */
export function redactUserinfo(value: string): string {
  if (typeof value !== "string") {
    return String(value);
  }
  // `[^/?#]*@` is greedy up to the LAST `@` before an authority terminator, so all userinfo
  // (incl. spaces, control chars, an embedded `@`) is redacted.
  return value.replace(/\/\/[^/?#]*@/g, "//<redacted>@");
}

/**
 * Credential-bearing request headers that must NOT be forwarded across a CROSS-ORIGIN
 * redirect (the standard browser rule). Lower-cased for case-insensitive match.
 */
export const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "www-authenticate",
  "dpop",
]);

/** Body-shaping `Content-*` headers dropped whenever a redirect strips the request body. */
export const CONTENT_HEADERS: ReadonlySet<string> = new Set([
  "content-length",
  "content-type",
  "content-encoding",
  "content-language",
  "content-location",
]);

/**
 * Rewrite the per-hop `init` for the NEXT redirect hop, applying the WHATWG Fetch spec's
 * "HTTP-redirect fetch" method-rewrite rule exactly (step 11): the method switches to `GET`
 * and the body is dropped ONLY when
 *   - the status is 301 or 302 AND the method is `POST`, OR
 *   - the status is 303 AND the method is neither `GET` nor `HEAD`.
 * So a `HEAD` under a 303 stays `HEAD`, and a `PUT`/`PATCH`/`DELETE` under a 301/302 keeps its
 * method (and, on a same-origin hop, its body) — a redirect must NOT silently downgrade a
 * mutating verb to a `GET`. A cross-origin redirect additionally strips credential headers AND
 * the body (even a 307/308). Returns a fresh init (the caller's object is never mutated).
 */
export function rewriteInitForRedirect(
  init: RequestInit,
  status: number,
  crossOrigin: boolean,
): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  const methodChanges =
    ((status === 301 || status === 302) && method === "POST") ||
    (status === 303 && method !== "GET" && method !== "HEAD");
  const dropBody = methodChanges || crossOrigin;

  const headers = new Headers(init.headers ?? {});
  if (crossOrigin) {
    for (const name of CREDENTIAL_HEADERS) {
      headers.delete(name);
    }
  }
  if (dropBody) {
    for (const name of CONTENT_HEADERS) {
      headers.delete(name);
    }
  }
  const kept: Record<string, string> = {};
  headers.forEach((value, key) => {
    kept[key] = value;
  });

  const {
    body: _body,
    duplex: _duplex,
    method: _method,
    ...rest
  } = init as RequestInit & { duplex?: string };
  const next: RequestInit = { ...rest, headers: kept };
  if (methodChanges) {
    next.method = "GET";
  } else if (init.method !== undefined) {
    next.method = init.method;
    if (!dropBody && init.body !== undefined) {
      next.body = init.body;
      const duplex = (init as { duplex?: string }).duplex;
      if (duplex !== undefined) {
        (next as { duplex?: string }).duplex = duplex;
      }
    }
  }
  return next;
}

/** Normalise a captured fetch call into the redirect loop's URL/init interface. */
export function normalizeRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): { url: string; init: RequestInit | undefined } {
  // Read every field from an owned snapshot, never from the caller's object, then hand the
  // transport main's portable shape: a checked URL string plus a plain init in which the
  // caller's explicit init (e.g. a replayable body) still wins.
  // Applying init during capture would serialize a FormData override once here and again
  // at the transport, pairing the first boundary's headers with the second boundary's body.
  const snapshot = snapshotFetchInput(input, init, { metadataOnly: true });
  if (typeof snapshot.input === "string") return { url: snapshot.url, init: snapshot.init };
  const req = snapshot.input;
  const fromRequest: RequestInit = {
    method: req.method,
    headers: req.headers,
    credentials: req.credentials,
    redirect: req.redirect,
    ...(req.signal ? { signal: req.signal } : {}),
    // Main kept duplex:"half" whenever the Request had a body, even under a body override.
    ...(hasBodyOverride(snapshot.init)
      ? snapshot.hadBody
        ? { duplex: "half" }
        : {}
      : req.body
        ? { body: req.body, duplex: "half" }
        : {}),
  } as RequestInit;
  return {
    url: snapshot.url,
    init: {
      ...fromRequest,
      ...snapshot.init,
      // Fetch treats undefined as no override, even when the init key is present.
      redirect: snapshot.init?.redirect ?? fromRequest.redirect,
    },
  };
}
