// AUTHORED-BY Claude Fable 5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (isWithinPodRoot, the shared strict pod-root check)
/**
 * The POD-SCOPE guard — the suite's ONE reviewed home for "is this URL within the
 * configured pod (sub-)container?", consolidating the ~8 bespoke `assertWithinBase` /
 * pod-scope-guard copies (rxdb-solid, y-solid, n8n-nodes-solid, solid-mcp, unite,
 * solid-components, solid-granary, matrix-chat-to-pod), each of which was separately
 * roborev-hardened against the same adversarial cases. This module is the UNION of every
 * defence any one of them had, fail-closed on any doubt.
 *
 * The scope is a capability boundary, distinct from the SSRF guard in `./guard.ts`:
 *   - the SSRF guard decides "is this host SAFE to fetch at all?" (public-address policy);
 *   - the pod-scope guard decides "is this URL within the ONE sub-tree this component was
 *     configured to touch?" — so a hostile listing entry, workflow input, or poisoned
 *     redirect can never point an authenticated fetch at a foreign origin or at a pod
 *     resource above/beside the configured base.
 * They compose: `createPodScopedFetch(base, { fetch: createGuardedFetch(...) })`.
 *
 * The enforced contract (every rule below is load-bearing; each came from at least one of
 * the consolidated copies):
 *   - the BASE must be an absolute http(s) URL; it is normalised to exactly one trailing
 *     `/` (a container address) with no query/fragment, and must not embed credentials or
 *     an encoded path delimiter;
 *   - only `http:` / `https:` candidates are accepted — `file:`, `data:`, `blob:`,
 *     `javascript:`, … are refused outright (scheme-confusion / SSRF guard);
 *   - a scheme-relative candidate (`//host/…`) is refused BEFORE parsing — it silently
 *     re-points the origin;
 *   - a candidate that parses on its own must name the same URL with and without the base:
 *     a scheme-only spelling (`https:evil.example/x`) is a path under the base when resolved
 *     against it but `https://evil.example/x` to `fetch`, so the ambiguity is refused;
 *   - embedded credentials (`https://user:pass@…`) are refused, and the refusal message
 *     never echoes them (nor does any other error here — see {@link redactUserinfo});
 *   - the candidate must be SAME-ORIGIN with the base (scheme + host + port all match);
 *   - the path check is a real SEGMENT-BOUNDARY prefix on the slash-terminated base path —
 *     `/podfoo` is NOT under `/pod/`;
 *   - `.` / `..` traversal (raw, `%2e`-encoded, or backslash-written) is collapsed by the
 *     WHATWG parser FIRST and the COLLAPSED result is what gets validated, so a traversal
 *     that escapes the base simply fails the prefix check;
 *   - an ENCODED path delimiter (`%2F` / `%5C`) surviving in the resolved path is refused
 *     outright: the request URL itself stays in scope, but a server that percent-decodes
 *     before path-normalisation would alias it OUTSIDE the base — the ambiguity is refused
 *     rather than trusting every server's decode order;
 *   - a relative candidate is resolved against the base. A ROOT-ABSOLUTE reference
 *     (`/x`) is deliberately NOT re-rooted under the base: it resolves at the origin root
 *     and is then refused unless the base is the origin root — silent re-rooting would
 *     mask an escaping input.
 *
 * The base itself counts as "within scope" by DEFAULT (`allowRoot: true`) — reading or
 * listing the configured container is in scope. Stores that mint documents strictly UNDER
 * the base (rxdb-solid / y-solid semantics, where touching the container document itself is
 * a footgun) pass `{ allowRoot: false }` to require a strict descendant.
 *
 * **Pure core, no platform:** only the WHATWG `URL` global — browser-safe, no `node:*`.
 */
import {
  cancelBody,
  isOpaqueRedirect,
  isRedirect,
  normalizeRequest,
  rewriteInitForRedirect,
  sameOrigin,
  sanitizeUrl,
  validateLimit,
} from "./redirect.js";

// `redactUserinfo` lives in the shared `./redirect.js` machinery (used by both guards + the
// redirect-refusal wrapper); it is re-exported here so `@jeswr/guarded-fetch`'s public
// `redactUserinfo` export (historically resolved through this module) is unchanged.
export { redactUserinfo } from "./redirect.js";

/** Raised when the pod-scope guard refuses a base, a candidate URL, or a redirect hop. */
export class PodScopeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PodScopeError";
  }
}

/** Options for the pod-scope checks. */
export interface PodScopeOptions {
  /**
   * Whether the base itself (the configured container, slash-terminated or not) counts as
   * within scope. Default `true` — reading/listing the configured container is in scope.
   * Set `false` for a WRITE-TARGET guard where documents are minted strictly UNDER the
   * base and touching the container document itself would clobber it (the rxdb-solid /
   * y-solid store semantics).
   */
  readonly allowRoot?: boolean;
}

/** Options for {@link createPodScopedFetch}. */
export interface PodScopedFetchOptions extends PodScopeOptions {
  /**
   * The underlying `fetch` to issue the (scope-checked, `redirect:"manual"`) requests
   * with. Defaults to `globalThis.fetch`. Pass an authenticated fetch here — the guard
   * threads it through unchanged; pass a {@link createGuardedFetch} result to stack the
   * SSRF policy under the scope check.
   */
  readonly fetch?: typeof globalThis.fetch;
  /** Maximum redirect hops to follow (default 5). Each hop is re-checked against the scope. */
  readonly maxRedirects?: number;
}

const DEFAULT_MAX_REDIRECTS = 5;

/** Encoded path delimiters (`%2F` / `%5C`), refused when they survive in a resolved path. */
const ENCODED_DELIMITER = /%2f|%5c/i;

/**
 * Normalise a pod base URL to a canonical container address: an absolute http(s) URL with
 * exactly one trailing `/`, no query/fragment, no embedded credentials, and no encoded
 * path delimiter. Throws {@link PodScopeError} otherwise. Every other function in this
 * module runs its `base` through this first, so callers may pass a non-normalised base —
 * but validating once at config time gives an earlier, clearer failure.
 */
export function normalizePodBase(base: string): string {
  if (typeof base !== "string" || base.trim().length === 0) {
    throw new PodScopeError("pod base URL must be a non-empty string.");
  }
  let url: URL;
  try {
    url = new URL(base.trim());
  } catch {
    throw new PodScopeError(
      `pod base URL must be an absolute http(s) URL, got: ${sanitizeUrl(base)}`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PodScopeError(`pod base URL must be http(s), got protocol: ${url.protocol}`);
  }
  if (url.username !== "" || url.password !== "") {
    // Deliberately does NOT echo the base — it embeds the very credentials being refused.
    throw new PodScopeError("pod base URL must not embed credentials (user:pass@).");
  }
  if (ENCODED_DELIMITER.test(url.pathname)) {
    throw new PodScopeError(
      `pod base URL contains an encoded path delimiter (%2F/%5C): ${sanitizeUrl(base)}`,
    );
  }
  if (!url.pathname.endsWith("/")) {
    url.pathname = `${url.pathname}/`;
  }
  // A base is a container ADDRESS — it carries no query or fragment.
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * Fail-closed assertion that `url` is within the pod scope rooted at `base`: same origin
 * AND path-prefixed under the base at a real segment boundary, http(s) only, with every
 * guard documented at the top of this module. `url` may be absolute (validated as-is
 * after WHATWG normalisation) or a relative reference (resolved against the base, then the
 * RESOLVED result is validated — so `.`/`..`/`%2e%2e` traversal is collapsed before the
 * check and cannot smuggle the target out).
 *
 * Returns the CANONICAL resolved URL string (use it as the request target, so the URL that
 * was checked is the URL that is fetched).
 *
 * @throws PodScopeError if the base is invalid or the candidate is out of scope.
 */
export function assertWithinPodScope(base: string, url: string, options?: PodScopeOptions): string {
  const root = normalizePodBase(base);
  if (typeof url !== "string" || url.trim().length === 0) {
    throw new PodScopeError("target URL must be a non-empty string.");
  }
  const trimmed = url.trim();
  // A scheme-relative reference (`//host/path`) re-points the origin while looking like a
  // path — refuse it before the parser can resolve it onto the base's scheme.
  if (trimmed.startsWith("//")) {
    throw new PodScopeError(
      `target URL must not be scheme-relative ("//..."): ${sanitizeUrl(url)} (refused)`,
    );
  }
  let resolved: URL;
  try {
    // Resolve relative references against the canonical base; an absolute URL ignores the
    // base. Either way the RESOLVED (dot-segment-collapsed) result is what gets validated.
    resolved = new URL(trimmed, root);
  } catch {
    throw new PodScopeError(`target URL is invalid: ${sanitizeUrl(url)}`);
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    throw new PodScopeError(
      `target URL must be http(s), got protocol: ${resolved.protocol} (refused)`,
    );
  }
  // A candidate that also parses ON ITS OWN must mean the same URL with and without the base.
  // A scheme-only spelling such as `https:evil.example/x` (same scheme as the base, no `//`)
  // resolves against the base as a RELATIVE path under it, while `fetch(url)` and
  // `new URL(url)` read the raw string as `https://evil.example/x`. Like a scheme-relative
  // reference, the ambiguity itself is refused, whichever host the standalone reading names.
  if (URL.canParse(trimmed) && new URL(trimmed).href !== resolved.href) {
    throw new PodScopeError(
      "target URL is ambiguous: it names a different URL with and without the pod base (refused)",
    );
  }
  if (resolved.username !== "" || resolved.password !== "") {
    // Embedded userinfo does NOT change the WHATWG origin, so it would slip the
    // same-origin check — but a pod resource address never carries credentials, and
    // forwarding them would leak. Refused outright; the message deliberately does NOT
    // echo the target (it embeds the very credentials being refused).
    throw new PodScopeError("target URL must not embed credentials (user:pass@) (refused)");
  }
  const b = new URL(root);
  if (resolved.origin !== b.origin) {
    throw new PodScopeError(
      `target URL ${sanitizeUrl(resolved.toString())} escapes pod origin ${b.origin} (refused)`,
    );
  }
  // Defence in depth: refuse ENCODED path delimiters. The WHATWG parser leaves `%2F`/`%5C`
  // un-decoded, so `data/..%2fsecret` passes the prefix check and the request URL itself
  // stays under the base — but a server that percent-DECODES before path-normalisation
  // would alias it ABOVE the base (`/secret`). A pod resource address never legitimately
  // encodes a `/` or `\` in a segment, so the ambiguity is refused outright rather than
  // trusting every server's decode order (fail-closed).
  if (ENCODED_DELIMITER.test(resolved.pathname)) {
    throw new PodScopeError(
      `target URL ${sanitizeUrl(resolved.toString())} contains an encoded path delimiter (%2F/%5C) (refused)`,
    );
  }
  // The base path is slash-terminated (normalizePodBase), so `startsWith` IS a real
  // path-segment-boundary check: `/podfoo/x` does not start with `/pod/`.
  const basePath = b.pathname;
  // The root may be addressed slash-terminated (`/pod/`) or slashless (`/pod`) — servers
  // commonly alias the two, so both are treated as the ROOT (gated by allowRoot) rather
  // than the slashless form slipping through as an out-of-scope sibling. The path (not the
  // query/fragment) decides root-ness, so `?`/`#` variants of the root cannot slip through.
  const isRoot =
    resolved.pathname === basePath ||
    (basePath !== "/" && resolved.pathname === basePath.slice(0, -1));
  if (!isRoot && !resolved.pathname.startsWith(basePath)) {
    throw new PodScopeError(
      `target URL ${sanitizeUrl(resolved.toString())} escapes pod path ${basePath} (refused)`,
    );
  }
  if (isRoot && options?.allowRoot === false) {
    throw new PodScopeError(
      `target URL ${sanitizeUrl(resolved.toString())} is the pod base itself, not a resource under it (refused; allowRoot is false)`,
    );
  }
  return resolved.toString();
}

/**
 * Boolean form of {@link assertWithinPodScope}: `true` iff `url` is within the pod scope
 * rooted at `base`. Fail-closed — ANY doubt (including an invalid base) returns `false`;
 * use {@link normalizePodBase} at config time if an invalid base should fail loudly.
 */
export function isWithinPodScope(base: string, url: string, options?: PodScopeOptions): boolean {
  try {
    assertWithinPodScope(base, url, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Non-throwing FILTER form of {@link assertWithinPodScope}: the canonical in-scope URL
 * string, or `undefined` if `url` is out of scope (or the base is invalid). Use it to
 * DROP untrusted URLs — child entries from a container listing, type-index targets
 * discovered from a profile — rather than aborting the whole operation: a malicious
 * listing that points at an external origin is silently discarded (fail-closed).
 */
export function podScopedUrl(
  base: string,
  url: string,
  options?: PodScopeOptions,
): string | undefined {
  try {
    return assertWithinPodScope(base, url, options);
  } catch {
    return undefined;
  }
}

/**
 * Strict boolean check for an ABSOLUTE address read from untrusted pod data (a Type-Index
 * registration, a profile link) that the caller goes on to use AS GIVEN: `true` iff `url`
 * is the pod root or lies under it. It is {@link isWithinPodScope} plus the refusals the
 * suite's discovery wrappers each added on top of it:
 *
 *   - a relative reference is refused (it is not resolved against the root: discovered
 *     addresses are absolute, and a caller that later uses the raw string would not
 *     resolve it either);
 *   - the root written WITHOUT its trailing slash is refused (it names a different
 *     resource to a server that does not alias the two);
 *   - a percent-encoded dot (`%2e`) left in the path is refused (a server that decodes
 *     before dot-segment removal would walk out of the root);
 *   - the address as parsed on its own must be the address that was checked (same origin
 *     and path), so a spelling that means one thing alone and another against the root is
 *     refused even if {@link assertWithinPodScope} ever stops catching it.
 *
 * Fail-closed: an invalid root or any doubt returns `false`.
 */
export function isWithinPodRoot(podRoot: string, url: string, options?: PodScopeOptions): boolean {
  if (typeof url !== "string" || !URL.canParse(url)) return false;
  const scoped = podScopedUrl(podRoot, url, options);
  if (scoped === undefined) return false;
  // Both parse: `url` passed `URL.canParse`, and `scoped` / the root were validated above.
  const given = new URL(url);
  const checked = new URL(scoped);
  const rootPath = new URL(normalizePodBase(podRoot)).pathname;
  return (
    given.origin === checked.origin &&
    given.pathname === checked.pathname &&
    checked.pathname.startsWith(rootPath) &&
    !/%2e/i.test(checked.pathname)
  );
}

/** True iff `url` is a container address (LDP convention: the path ends with `/`). */
export function isContainerUrl(url: string): boolean {
  // Compare on the path so a query/fragment cannot fool the check.
  try {
    return new URL(url).pathname.endsWith("/");
  } catch {
    return url.endsWith("/");
  }
}

/**
 * Build a `fetch`-shaped POD-SCOPED fetch bound to `base`: every request URL AND every
 * redirect hop is checked with {@link assertWithinPodScope} before any bytes move, so a
 * poisoned in-scope resource cannot `302` the authenticated fetch out of the pod
 * (validating only the initial URL is NOT enough — default `fetch` auto-follows 3xx).
 *
 * Redirects are handled manually with standard Fetch semantics (bounded hops, loop
 * detection, method-changing redirects switch to GET and drop the body) via the same
 * shared machinery as {@link createGuardedFetch}. Because every hop must stay in scope,
 * every hop is same-origin by construction — credentials therefore survive an in-scope
 * redirect, and any out-of-scope hop throws {@link PodScopeError} instead of being
 * followed.
 *
 * This wrapper enforces SCOPE, not host safety — the base is trusted config. To also
 * apply the SSRF policy, pass a guarded fetch: `createPodScopedFetch(base, { fetch:
 * createGuardedFetch(opts) })`. The inner guard honours our `redirect: "manual"`;
 * this outer wrapper alone follows each scope-checked hop. Both wrappers honour the caller's
 * captured redirect mode: `manual` returns the first redirect, `error` refuses it, and
 * `follow` (the default) re-validates each hop. The transport must honour manual redirects.
 *
 * @throws PodScopeError from the returned fetch when a request or redirect leaves the scope.
 */
export function createPodScopedFetch(
  base: string,
  options: PodScopedFetchOptions = {},
): typeof globalThis.fetch {
  const root = normalizePodBase(base); // throw at config time, not first call
  const fetcher = options.fetch ?? globalThis.fetch;
  const { maxRedirects = DEFAULT_MAX_REDIRECTS } = options;
  validateLimit("maxRedirects", maxRedirects, true);
  const scopeOptions: PodScopeOptions = { allowRoot: options.allowRoot ?? true };

  const scoped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { url: startUrl, init: effectiveInit } = normalizeRequest(input, init);
    const controller = new AbortController();
    const callerSignal = effectiveInit?.signal;
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, controller.signal])
      : controller.signal;
    const redirectMode = effectiveInit?.redirect ?? "follow";
    try {
      let currentUrl = assertWithinPodScope(root, startUrl, scopeOptions);
      let currentInit: RequestInit = { ...(effectiveInit ?? {}) };
      const seen = new Set<string>();
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        if (seen.has(currentUrl)) {
          throw new PodScopeError(`redirect loop detected at ${sanitizeUrl(currentUrl)}.`);
        }
        seen.add(currentUrl);
        const res = await fetcher(currentUrl, {
          ...currentInit,
          // Every hop is re-checked by US, so the underlying fetch must NOT auto-follow.
          redirect: "manual",
          signal,
        });
        if ((!isRedirect(res.status) && !isOpaqueRedirect(res)) || redirectMode === "manual") {
          return res;
        }
        if (isOpaqueRedirect(res)) {
          throw new PodScopeError(
            `redirect refused for ${sanitizeUrl(currentUrl)} (this runtime hides its target).`,
          );
        }
        if (redirectMode === "error") {
          cancelBody(res);
          throw new PodScopeError(
            `redirect refused for ${sanitizeUrl(currentUrl)} (redirect mode "error").`,
          );
        }
        const location = res.headers.get("location");
        if (!location) {
          // A 3xx with no Location is not followable — return it with its body intact.
          return res;
        }
        try {
          // Apply the SAME pre-parse guard `assertWithinPodScope` applies to an initial URL, on
          // the RAW Location BEFORE resolution: a scheme-relative Location (`//host/…`) resolves
          // against the current hop's scheme and — when it names the pod's own host — would land
          // back in scope, silently bypassing the documented "scheme-relative refused" rule. The
          // form itself is refused here so a poisoned resource cannot re-point the origin via a
          // `//`-Location even to an in-scope host. (Other refused forms — non-http(s) scheme,
          // embedded credentials, out-of-scope origin/path — are caught post-resolution by
          // `assertWithinPodScope` below, since resolution preserves them.)
          if (location.trim().startsWith("//")) {
            throw new PodScopeError(
              `redirect Location must not be scheme-relative ("//..."): ${sanitizeUrl(location)} (refused)`,
            );
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(location, currentUrl).toString();
          } catch {
            throw new PodScopeError(
              `redirect to a malformed Location (${sanitizeUrl(location)}) from ${sanitizeUrl(currentUrl)} (refused)`,
            );
          }
          // THE guard: a redirect that leaves the pod scope throws instead of being followed.
          const checkedNext = assertWithinPodScope(root, nextUrl, scopeOptions);
          currentInit = rewriteInitForRedirect(
            currentInit,
            res.status,
            !sameOrigin(currentUrl, checkedNext),
          );
          currentUrl = checkedNext;
        } finally {
          cancelBody(res);
        }
      }
      throw new PodScopeError(`too many redirects (> ${maxRedirects}) within pod scope ${root}.`);
    } catch (error) {
      controller.abort();
      throw error;
    }
  };
  return scoped as typeof globalThis.fetch;
}
