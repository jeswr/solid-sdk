// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * `@jeswr/guarded-fetch` — SSRF / DNS-rebinding-guarded fetch for the @jeswr Solid suite.
 *
 * The default `.` entry is BROWSER-SAFE (no top-level `node:` import): an https-only,
 * no-userinfo, private/loopback/link-local/metadata-blocking policy core with per-resolved-
 * record DNS-rebinding re-check, a manual-redirect re-validation loop (cross-origin credential
 * + body strip), a response-size cap + timeout, an injectable-fetch seam, and a Node-vs-browser
 * branch selected by capability detection. The IP-literal classification is delegated to the
 * vetted `ipaddr.js` (bundled into `dist/`); the policy is small reviewed custom code.
 *
 * The OPT-IN `./node` entry (`@jeswr/guarded-fetch/node`) adds the full undici DNS-pinning fetch
 * that closes the lookup→connect TOCTOU on the server side. It is the ONLY artifact that
 * imports `undici` / `node:*`, so the default entry's browser bundle is unaffected.
 *
 * Consolidated from the suite's three divergent copies (federation-client, solid-community-feeds,
 * solid-agent-notify) plus the prod-solid-server `@pss/guarded-fetch` reference; the consolidated
 * guard is a strict SUPERSET of every defence any one of them had.
 *
 * The POD-SCOPE guard (`./podScope.js`) is the second consolidation: the capability check
 * ("is this URL within the ONE pod container this component is configured to touch?"),
 * unifying the suite's ~8 bespoke `assertWithinBase` copies. Browser-safe, WHATWG-URL-only.
 *
 * The REDIRECT-REFUSAL wrapper (`./refuseRedirects.js`) is the third: `refuseRedirects(fetch)`
 * (+ {@link RedirectRefusedError}) forces `redirect:"manual"` and REFUSES any redirect, the
 * safe posture for a CREDENTIALED / trust-bearing request — closing the recurring
 * "credentialed fetch must refuse redirects" roborev finding across the estate.
 */
export {
  classifyIpLiteral,
  isLoopbackAddress,
  isPublicAddress,
} from "./addresses.js";
export {
  assertSafeUrl,
  createGuardedFetch,
  DEFAULT_HOSTNAME_DENYLIST,
  type DnsLookup,
  GuardError,
  type GuardOptions,
  guardedFetch,
  isDeniedHostname,
  normalizeHostForClassification,
  type ResolvedAddress,
  ResponseBodyTooLargeError,
  SsrfError,
} from "./guard.js";
export {
  assertWithinPodScope,
  createPodScopedFetch,
  isContainerUrl,
  isWithinPodRoot,
  isWithinPodScope,
  normalizePodBase,
  type PodScopedFetchOptions,
  PodScopeError,
  type PodScopeOptions,
  podScopedUrl,
  redactUserinfo,
} from "./podScope.js";
export { ResponseBodyLimitError, readBoundedText } from "./read-bounded-text.js";
export { RedirectRefusedError, refuseRedirects } from "./refuseRedirects.js";
export { snapshotFetchInput, snapshotRequest } from "./request-snapshot.js";
