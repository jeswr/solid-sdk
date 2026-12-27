// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Codex GPT-6.1-Sol
/**
 * The SSRF / DNS-rebinding guard POLICY CORE — the small, reviewed custom code over the
 * mechanical IP primitive in `./addresses.ts`. Browser-safe by default: this module has NO
 * top-level `import` of any `node:` builtin (the IP-literal classifier is the pure-JS
 * `classifyIpLiteral`, and the only `node:dns/promises` use is a LAZY `await import(...)`
 * reached ONLY on the Node branch). A browser bundler resolves + tree-shakes it with no
 * polyfill shim. On the Node branch the default transport lazily loads undici and pins
 * each hostname request to that hop's validated DNS answers. The separate `./node` entry
 * also supplies a connect-time validating dispatcher and additional Node transport options.
 *
 * Consolidated from the four suite copies; the consolidated guard is a strict SUPERSET of
 * every defence any one of them had. On every request AND every redirect hop it:
 *   - allows only `https:` (no http:, file:, data:, gopher:, …) by default — `http:` only
 *     under the dev `allowLoopback` escape hatch, and even then loopback-only;
 *   - rejects userinfo (`https://user:pass@…`) so credentials never leak to the host;
 *   - rejects a non-default PORT in production (443 for https; +80 for http under loopback)
 *     — fetching an internal service on a non-standard port is exactly the SSRF we block;
 *   - refuses a cloud-internal HOSTNAME denylist (`metadata.google.internal`,
 *     `*.svc.cluster.local`, `*.internal`, …) BEFORE any DNS so a split-horizon resolver
 *     cannot map an internal name to a reachable endpoint;
 *   - refuses `local`, `*.local`, `localhost` and `*.localhost` BY NAME in every branch, also
 *     before any DNS (`allowLoopback` re-permits the two localhost forms, never `.local`);
 *   - normalises alternate IPv4 encodings (decimal/octal/hex/short-form) to dotted-decimal
 *     before classifying (belt-and-braces over `new URL()`'s own canonicalisation);
 *   - classifies the host via the active BRANCH, selected by CAPABILITY DETECTION (is
 *     `node:dns/promises` importable), NOT a caller flag:
 *       * NODE branch (DNS available): an IP literal is checked directly; a hostname is
 *         DNS-resolved and EVERY resolved A/AAAA record must be public — a DNS-rebinding
 *         mitigation (one record public, one 127.0.0.1 is refused);
 *       * DNS-LESS branch (no `node:dns`): a syntactic guard — reject any
 *         private/loopback/link-local/metadata IP LITERAL,
 *         and otherwise ALLOW a public-looking https hostname ONLY in a positively-identified
 *         BROWSER (the inherent browser residual); any OTHER DNS-less runtime (edge / Workers
 *         / Deno) FAILS CLOSED unless the caller sets `allowUnresolvedHosts`;
 *   - does NOT auto-follow redirects: it sets `redirect:"manual"`, re-runs the full guard
 *     against each `Location` (bounded hops + loop detection), strips credential headers +
 *     the body on a cross-origin or method-changing redirect, and only follows allowed hosts;
 *   - caps the response body (declared `Content-Length` rejected up front, streamed body
 *     rejected on overflow) and bounds the whole operation with a single timeout.
 *
 * Two error types: {@link SsrfError} for an SSRF refusal (scheme/userinfo/private-target/
 * rebinding/oversize/timeout/malformed), {@link GuardError} for a non-SSRF guard refusal
 * (a disallowed port, a content-type allowlist miss when one is configured). SSRF refusals
 * are the security boundary; `GuardError` is the policy boundary. Both are caught the same
 * way (a guarded fetch never silently succeeds on a refused target).
 */
import {
  classifyIpLiteral,
  isLocalhostName,
  isLoopbackAddress,
  isPublicAddress,
  refusedLocalName,
} from "./addresses.js";
import {
  pinningRuntimeUnavailable,
  preparePinnedTransport,
  validatingLookup,
} from "./pinned-transport.js";
import {
  cancelBody,
  isOpaqueRedirect,
  isRedirect,
  normalizeRequest,
  rewriteInitForRedirect,
  safeProtocol,
  sameOrigin,
  sanitizeUrl,
  validateLimit,
} from "./redirect.js";

/** Raised when the guard refuses a URL / redirect / oversize body on SSRF grounds. */
export class SsrfError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SsrfError";
  }
}

/** A response crossed the byte cap before the caller could inspect it. */
export class ResponseBodyTooLargeError extends SsrfError {
  constructor(
    message: string,
    readonly responseOk: boolean,
  ) {
    super(message);
  }
}

/**
 * Raised for a NON-SSRF guard refusal: a disallowed port, or a content-type allowlist miss
 * when {@link GuardOptions.allowedContentTypes} is configured. SSRF refusals throw
 * {@link SsrfError}; this is the policy (not the security-boundary) error.
 */
export class GuardError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "GuardError";
  }
}

/** The shape of `node:dns/promises#lookup(host, { all: true })`. */
export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

/** A DNS lookup function — `host → all resolved addresses`. Injected for tests. */
export type DnsLookup = (host: string) => Promise<ResolvedAddress[]>;

/**
 * The default cloud-internal hostname denylist, refused BEFORE any DNS resolution. An entry
 * starting with `.` is a SUFFIX match (`.internal` matches `foo.internal`); otherwise it is
 * an exact match OR a dot-anchored suffix match (`metadata.google.internal` also blocks
 * `x.metadata.google.internal`). Defence in depth: the IP classifier already blocks the
 * addresses these names resolve to, but a denied name is cheaper and closes split-horizon
 * DNS gaps. Override / extend via {@link GuardOptions.hostnameDenylist}.
 *
 * Deliberately does NOT include `localhost` / `*.localhost` / `*.local`: those are handled by
 * a separate name check in every branch (refused in production; `localhost` reachable under the
 * dev `allowLoopback` hatch; `.local` always refused as an mDNS LAN name) so the legitimate
 * `allowLoopback` dev path is not broken by an unconditional denylist hit. The denylist is for
 * cloud-internal METADATA / CLUSTER names that must never be reached in ANY mode.
 */
export const DEFAULT_HOSTNAME_DENYLIST: readonly string[] = Object.freeze([
  "metadata.google.internal",
  "metadata.goog",
  ".internal",
  ".svc.cluster.local",
  ".cluster.local",
  ".vercel-internal.com",
]);

/** Options for {@link createGuardedFetch} / {@link guardedFetch}. */
export interface GuardOptions {
  /** Synchronous authority fence after destination checks, immediately before fetch.
   * Construct a separate guard for each request when the fence carries request authority.
   * A refusal is propagated unchanged; no request has been issued for that hop. */
  readonly beforeDispatch?: () => void;
  /**
   * Shows the body of a successful final response while it is still arriving: a copy of each
   * chunk, and the bare lower-cased content-type. Redirects, errors, a content-type outside
   * {@link GuardOptions.allowedContentTypes} and bytes past {@link GuardOptions.maxBytes} are
   * never shown. What was shown can still be followed by a refusal, so act only on the returned
   * response. Must be synchronous; a throw cancels the read. Only an own property counts.
   */
  readonly onResponseChunk?: (chunk: Uint8Array, contentType: string) => void;
  /**
   * The underlying `fetch` to issue the (guarded, `redirect:"manual"`) requests with.
   * Defaults to a lazily loaded undici fetch for DNS-pinned Node hostname requests and
   * `globalThis.fetch` otherwise. A custom/authenticated fetch does not establish DNS
   * pinning: Node hostname requests refuse it by default. Supply {@link
   * GuardOptions.pinningFetch}, or explicitly accept the rebinding window with
   * `requireDnsPinning: false`.
   */
  readonly fetch?: typeof globalThis.fetch;
  /**
   * A fetch the caller **explicitly asserts pins DNS** to the resolved address (e.g. an
   * undici-`Agent` fetch with a pinned `lookup` — see the `./node` entry), closing the
   * lookup→connect rebinding window. This is a DISTINCT, branded assertion: only setting
   * `pinningFetch` (not the generic {@link GuardOptions.fetch}) satisfies {@link
   * GuardOptions.requireDnsPinning} for a hostname target. When both are set, `pinningFetch`
   * is the underlying fetch. The guard does NOT verify the pinning claim (it cannot) — the
   * field is the caller's explicit attestation, so a plain `globalThis.fetch` can never
   * silently masquerade as pinning.
   */
  readonly pinningFetch?: typeof globalThis.fetch;
  /**
   * A DNS lookup for hostname classification — selects the guard BRANCH. Defaults to Node's
   * `dns/promises.lookup(host, { all: true })` when running on Node (the NODE branch: full
   * DNS-resolve + every-record-public + rebinding mitigation). Pass `null` to FORCE the
   * DNS-less branch (a syntactic guard). On a Node server, hostname requests still need
   * `pinningFetch` or an explicit `requireDnsPinning: false`. Injected in tests to drive
   * rebinding and DNS-less cases deterministically.
   */
  readonly dnsLookup?: DnsLookup | null;
  /** Maximum response body size in bytes (default 1 MiB). Declared over-cap rejected up front. */
  readonly maxBytes?: number;
  /** Total deadline for the whole operation (fetch + redirects + body), ms. Default 10s. */
  readonly timeoutMs?: number;
  /** Maximum redirect hops to follow (default 5). Each hop is re-guarded. */
  readonly maxRedirects?: number;
  /**
   * Dev/test ONLY: re-permit `http:` AND loopback addresses (a local registry on
   * `http://localhost:3000`). Off by default. Even when on, a non-loopback private address
   * is still refused, an `http:` host must resolve loopback-only, and any port is permitted
   * (a fixture server binds an ephemeral loopback port).
   */
  readonly allowLoopback?: boolean;
  /**
   * DNS-less branch only. Accepts the no-resolver residual for a public-looking HOSTNAME
   * target in a NON-browser DNS-less runtime (edge / Workers / Deno) — where a public-looking
   * hostname otherwise FAILS CLOSED. Also required (in ANY DNS-less runtime) when {@link
   * GuardOptions.requireDnsPinning} is set, since a socket cannot be pinned without a
   * resolver. Regardless of this flag, `localhost` / `*.local` NAMES, private/loopback/
   * metadata IP LITERALS, and `http:` to a non-loopback name are ALWAYS refused. Default
   * `false`. Does not disable Node pinning, even when `dnsLookup: null` is forced.
   * Bun/Deno also need an explicit pinning opt-out or caller-attested transport.
   */
  readonly allowUnresolvedHosts?: boolean;
  /**
   * Require a DNS-pinned transport for hostname requests. Defaults to `true` on the
   * DNS-resolving Node branch: the built-in transport pins that hop's validated answers;
   * a custom {@link GuardOptions.fetch} must instead be supplied as an explicitly attested
   * {@link GuardOptions.pinningFetch}. Set `false` to opt into the weaker, separate
   * validation/connect DNS lookups (DNS rebinding remains possible). IP literals need no
   * pinning. DNS-less browser/edge defaults are unchanged; explicitly setting `true` there
   * requires {@link GuardOptions.allowUnresolvedHosts} to accept the no-resolver residual.
   * Recognised Bun/Deno runtimes fail closed by default even with Node compatibility APIs;
   * use `false` or an explicitly attested {@link GuardOptions.pinningFetch} there.
   */
  readonly requireDnsPinning?: boolean;
  /**
   * The cloud-internal hostname denylist (exact / suffix), refused BEFORE DNS. Defaults to
   * {@link DEFAULT_HOSTNAME_DENYLIST}. Pass an explicit list to override (e.g. add your own
   * cluster names); pass `[]` to disable the name denylist (the IP classifier still applies).
   */
  readonly hostnameDenylist?: readonly string[];
  /**
   * Restrict the FINAL response's bare content-type to this allowlist (lower-cased media
   * type, no parameters). When set, a final 2xx response with a content-type NOT in the list
   * throws {@link GuardError}. Body-irrelevant statuses (204/205/304/≥400) bypass it. Default
   * unset (any content-type accepted).
   */
  readonly allowedContentTypes?: readonly string[];
  /**
   * Enforce the production PORT gate: an explicit port must be 443 (https) in production
   * (`allowLoopback=false`). Under `allowLoopback` any port is permitted (a fixture binds an
   * ephemeral loopback port). Default `true`. Set `false` to allow arbitrary public ports
   * (e.g. a registry on `:8443`) — weaker, opt-in.
   */
  readonly enforcePortGate?: boolean;
}

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_REDIRECTS = 5;

/**
 * The `node:dns/promises` specifier, assembled at runtime so a browser bundler CANNOT
 * statically see the literal `"node:dns/promises"` and try to resolve it at build time
 * (which errors under `platform:"browser"` and is what forces a polyfill shim). An OPAQUE
 * specifier sidesteps the static analyser — the import runs only at runtime, only on Node
 * (gated by `hasNodeDns()`).
 */
const NODE_DNS_SPECIFIER = ["node:dns", "promises"].join("/");
interface PinnedTarget {
  readonly hostname: string;
  readonly addresses: ResolvedAddress[];
}

/**
 * Marker error thrown by {@link loadNodeDnsLookup} when the `node:dns/promises` MODULE itself
 * cannot be imported (vs a genuine DNS resolution failure). Distinguishes "this isn't really
 * a Node runtime — fall back to the DNS-less policy" from "the host did not resolve — fail".
 */
class NodeDnsUnavailableError extends Error {}

/** PROBE + load Node's `dns/promises.lookup` if running on Node, as a bound {@link DnsLookup}. */
async function loadNodeDnsLookup(): Promise<DnsLookup> {
  let mod: { lookup: (host: string, opts: { all: true }) => Promise<ResolvedAddress[]> };
  try {
    mod = (await import(/* @vite-ignore */ NODE_DNS_SPECIFIER)) as typeof mod;
  } catch (cause) {
    throw new NodeDnsUnavailableError(`node:dns/promises is not importable: ${message(cause)}`);
  }
  return (host: string) => mod.lookup(host, { all: true });
}

/**
 * Build a `fetch`-shaped guarded fetcher bound to the given options. The returned function
 * has the `typeof globalThis.fetch` signature so it threads straight into any consumer that
 * takes an injectable fetch (a `@jeswr/fetch-rdf` parse, an LDN POST, …). The guard validates
 * the URL + every redirect hop, caps the body, and bounds the time. The captured Request/init
 * redirect mode is honoured: `follow` (default) re-validates each hop, `manual` finalises
 * and returns the first redirect, and `error` cancels it and throws {@link SsrfError}.
 */
export function createGuardedFetch(options: GuardOptions = {}): typeof globalThis.fetch {
  const guard = new SsrfGuard(options);
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    guard.fetch(input, init)) as typeof globalThis.fetch;
}

/**
 * One-shot guarded fetch (constructs a guard per call). Prefer {@link createGuardedFetch}
 * when issuing many requests with the same policy.
 */
export function guardedFetch(
  input: RequestInfo | URL,
  init?: RequestInit & GuardOptions,
): Promise<Response> {
  const guard = new SsrfGuard(init ?? {});
  if (!init || !Object.hasOwn(init, "onResponseChunk")) return guard.fetch(input, init);
  // The observer is for the guard alone: the transport must not get hold of it.
  const { onResponseChunk: _observer, ...request } = init;
  return guard.fetch(input, request);
}

/**
 * Validate a target URL's host shape (scheme / userinfo / port / denylist / literal-IP) and
 * its resolved addresses against the SSRF policy, WITHOUT issuing any request. Throws
 * {@link SsrfError} / {@link GuardError} on a violation; returns normally if the URL would be
 * allowed. Exported for callers that want to vet a user-supplied base URL up front (e.g. at
 * config time) before wiring it into a guarded fetch.
 */
export async function assertSafeUrl(rawUrl: string, options: GuardOptions = {}): Promise<void> {
  await new SsrfGuard(options, true).assertAllowed(rawUrl);
}

/**
 * Is `hostname` denied by the cloud-internal denylist (exact match or dot-anchored suffix)?
 * `entry` starting with `.` is a suffix match (`.internal` matches `foo.internal`); otherwise
 * it is an exact match OR a `.entry` suffix match. Exported so a consumer can reuse the same
 * name-denial logic at config time.
 */
export function isDeniedHostname(hostname: string, denylist: readonly string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  for (const raw of denylist) {
    const entry = raw.toLowerCase();
    if (entry.startsWith(".")) {
      if (host === entry.slice(1) || host.endsWith(entry)) {
        return true;
      }
    } else if (host === entry || host.endsWith(`.${entry}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Normalise a URL hostname to a canonical IP literal for classification, covering alternate
 * IPv4 encodings. `new URL()` already canonicalises decimal (`2130706433`), hex
 * (`0x7f000001`), octal (`0177.0.0.1`), and short-form (`127.1`) IPv4 to dotted-decimal — we
 * re-run it defensively so the value the classifier sees is always a form `classifyIpLiteral`
 * recognises. A bracketed IPv6 literal has its brackets stripped. Returns the canonical form
 * (or the input lowercased if it is not an IP). Exported for reuse + testing.
 */
export function normalizeHostForClassification(hostname: string): string {
  const stripped = hostname.replace(/^\[|\]$/g, "");
  if (classifyIpLiteral(stripped) !== 0) {
    return stripped;
  }
  try {
    const reparsed = new URL(`http://${stripped}/`).hostname.replace(/^\[|\]$/g, "");
    return reparsed.toLowerCase();
  } catch {
    return stripped.toLowerCase();
  }
}

/** The guard implementation: URL validation, redirect re-validation, body cap, timeout. */
class SsrfGuard {
  // Track the first cause without forwarding caller reasons or changing the transport signal.
  private readonly callerAborts = new WeakSet<AbortController>();
  private readonly beforeDispatch: (() => void) | undefined;
  private readonly onResponseChunk: GuardOptions["onResponseChunk"];
  private readonly fetcher: typeof globalThis.fetch;
  private readonly injectedLookup: DnsLookup | undefined;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly maxRedirects: number;
  private readonly allowLoopback: boolean;
  private readonly allowUnresolvedHosts: boolean;
  private readonly requireDnsPinning: boolean;
  private readonly havePinningFetch: boolean;
  private readonly haveCustomFetch: boolean;
  private readonly explicitRequireDnsPinning: boolean;
  private readonly isBrowser: boolean;
  private readonly usingDefaultNodeLookup: boolean;
  private readonly hostnameDenylist: readonly string[];
  private readonly allowedContentTypes: readonly string[] | undefined;
  private readonly enforcePortGate: boolean;
  private defaultLookup: Promise<DnsLookup> | undefined;

  constructor(options: GuardOptions, validateOnly = false) {
    this.beforeDispatch = options.beforeDispatch;
    this.onResponseChunk = Object.hasOwn(options, "onResponseChunk")
      ? options.onResponseChunk
      : undefined;
    this.havePinningFetch = options.pinningFetch !== undefined;
    this.haveCustomFetch = options.fetch !== undefined;
    this.explicitRequireDnsPinning = !validateOnly && options.requireDnsPinning === true;
    this.isBrowser = isBrowserContext();
    this.fetcher = options.pinningFetch ?? options.fetch ?? globalThis.fetch;
    this.injectedLookup = options.dnsLookup === null ? undefined : (options.dnsLookup ?? undefined);
    this.usingDefaultNodeLookup = options.dnsLookup === undefined && hasNodeDns();
    const {
      maxBytes = DEFAULT_MAX_BYTES,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      maxRedirects = DEFAULT_MAX_REDIRECTS,
    } = options;
    this.maxBytes = maxBytes;
    this.timeoutMs = timeoutMs;
    this.maxRedirects = maxRedirects;
    validateLimit("maxBytes", this.maxBytes, true);
    validateLimit("maxRedirects", this.maxRedirects, true);
    validateLimit("timeoutMs", this.timeoutMs, false);
    this.allowLoopback = options.allowLoopback ?? false;
    this.allowUnresolvedHosts = options.allowUnresolvedHosts ?? false;
    this.requireDnsPinning =
      !validateOnly && (options.requireDnsPinning ?? (hasNodeDns() || pinningRuntimeUnavailable()));
    this.hostnameDenylist = options.hostnameDenylist ?? DEFAULT_HOSTNAME_DENYLIST;
    this.allowedContentTypes = options.allowedContentTypes
      ? options.allowedContentTypes.map((t) => t.toLowerCase())
      : undefined;
    this.enforcePortGate = options.enforcePortGate ?? true;
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const { url: startUrl, init: effectiveInit } = normalizeRequest(input, init);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const callerSignal = effectiveInit?.signal ?? undefined;
    const onCallerAbort = () => {
      if (controller.signal.aborted) return;
      this.callerAborts.add(controller);
      controller.abort();
    };
    if (callerSignal) {
      if (callerSignal.aborted) {
        onCallerAbort();
      } else {
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }
    try {
      return await this.fetchGuarded(startUrl, effectiveInit, controller);
    } catch (error) {
      controller.abort();
      // Early abort/DNS refusal can bypass the transport that normally cancels the upload.
      if (effectiveInit?.body instanceof ReadableStream) {
        void effectiveInit.body.cancel().catch(() => {});
      }
      throw error;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    }
  }

  private async fetchGuarded(
    startUrl: string,
    init: RequestInit | undefined,
    controller: AbortController,
  ): Promise<Response> {
    let currentUrl = startUrl;
    let currentInit: RequestInit = { ...(init ?? {}) };
    const redirectMode = init?.redirect ?? "follow";
    let prevWasHttps = false;
    const seen = new Set<string>();
    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      if (seen.has(currentUrl)) {
        throw new SsrfError(`Redirect loop detected at ${sanitizeUrl(currentUrl)}.`);
      }
      seen.add(currentUrl);
      this.throwIfAborted(currentUrl, controller);
      const target = await this.waitFor(
        this.assertAllowed(currentUrl, prevWasHttps),
        currentUrl,
        controller,
      );
      let fetcher = this.fetcher;
      if (target) {
        try {
          fetcher = await this.waitFor(
            preparePinnedTransport({
              url: currentUrl,
              hostname: target.hostname,
              lookup: validatingLookup(
                async () => target.addresses,
                this.allowLoopback,
                safeProtocol(currentUrl) === "http:",
              ),
            }),
            currentUrl,
            controller,
          );
        } catch (cause) {
          throw new SsrfError(
            `DNS-pinning transport unavailable for ${sanitizeUrl(currentUrl)}: ${message(cause)}`,
          );
        }
      }
      // A late DNS result must never start a transport after the deadline/caller abort.
      this.throwIfAborted(currentUrl, controller);

      const dispatchInit = {
        ...currentInit,
        // We re-validate every hop ourselves, so the underlying fetch must NOT auto-follow.
        redirect: "manual" as const,
        signal: controller.signal,
      };
      this.beforeDispatch?.();
      let res: Response;
      try {
        res = await this.waitFor(
          Promise.resolve(fetcher(currentUrl, dispatchInit)),
          currentUrl,
          controller,
          cancelBody,
        );
      } catch (cause) {
        // Raw errors can retain secret-bearing URLs in their stack, cause or custom fields.
        // Keep only the sanitised diagnostic in our message, including on timeout.
        this.throwIfAborted(currentUrl, controller);
        throw new SsrfError(`Fetch failed for ${sanitizeUrl(currentUrl)}: ${message(cause)}`);
      }

      if (isOpaqueRedirect(res)) {
        // It has no body or headers to check, and a status 0 response cannot be rebuilt.
        if (redirectMode === "manual") return res;
        throw new SsrfError(
          `Redirect refused for ${sanitizeUrl(currentUrl)} (this runtime hides its target).`,
        );
      }
      if (!isRedirect(res.status) || redirectMode === "manual") {
        return await this.finalize(res, currentUrl, controller, dispatchInit.method);
      }

      try {
        if (redirectMode === "error") {
          throw new SsrfError(
            `Redirect refused for ${sanitizeUrl(currentUrl)} (redirect mode "error").`,
          );
        }
        const location = res.headers.get("location");
        if (!location) {
          // A 3xx with no Location is not followable — return it as-is (finalised).
          return await this.finalize(res, currentUrl, controller, dispatchInit.method);
        }
        let nextUrl: string;
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          throw new SsrfError(`Redirect to a malformed Location from ${sanitizeUrl(currentUrl)}.`);
        }
        currentInit = rewriteInitForRedirect(
          currentInit,
          res.status,
          !sameOrigin(currentUrl, nextUrl),
        );
        prevWasHttps = safeProtocol(currentUrl) === "https:";
        currentUrl = nextUrl;
      } finally {
        cancelBody(res);
      }
    }
    throw new SsrfError(
      `Too many redirects (> ${this.maxRedirects}) starting from ${sanitizeUrl(startUrl)}.`,
    );
  }

  private abortError(url: string, controller: AbortController): SsrfError {
    return new SsrfError(
      this.callerAborts.has(controller)
        ? `Fetch aborted by caller for ${sanitizeUrl(url)}.`
        : `Fetch timed out for ${sanitizeUrl(url)} (${this.timeoutMs}ms).`,
    );
  }

  private throwIfAborted(url: string, controller: AbortController): void {
    if (controller.signal.aborted) throw this.abortError(url, controller);
  }

  /** Bound each stage even when an injected transport ignores its signal. */
  private waitFor<T>(
    work: Promise<T>,
    url: string,
    controller: AbortController,
    discardLate?: (value: T) => void,
  ): Promise<T> {
    const signal = controller.signal;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(this.abortError(url, controller));
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
      work.then(
        (value) => {
          signal.removeEventListener("abort", onAbort);
          if (signal.aborted) discardLate?.(value);
          else resolve(value);
        },
        (error) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      );
    });
  }

  /** Enforce the content-type allowlist (when configured) then cap the body. */
  private async finalize(
    res: Response,
    url: string,
    controller: AbortController,
    method: string | undefined,
  ): Promise<Response> {
    try {
      if (this.allowedContentTypes && isBodyBearingStatus(res.status)) {
        const contentType = bareContentType(res);
        if (!contentType || !this.allowedContentTypes.includes(contentType)) {
          throw new GuardError(
            `Disallowed content-type "${contentType || "(none)"}" for ${sanitizeUrl(url)}; expected one of ${this.allowedContentTypes.join(", ")}.`,
          );
        }
      }
      // HEAD and 304 may report the size of the corresponding GET representation.
      const metadataOnly =
        res.body === null && (res.status === 304 || method?.toUpperCase() === "HEAD");
      return await this.capBody(res, url, controller, metadataOnly);
    } catch (error) {
      cancelBody(res);
      throw error;
    }
  }

  private async capBody(
    res: Response,
    url: string,
    controller: AbortController,
    metadataOnly: boolean,
  ): Promise<Response> {
    const declared = Number(res.headers.get("content-length") ?? Number.NaN);
    if (!metadataOnly && declared > this.maxBytes) {
      controller.abort();
      throw new ResponseBodyTooLargeError(
        `Response body for ${sanitizeUrl(url)} exceeds cap (Content-Length ${declared} > ${this.maxBytes}).`,
        res.ok,
      );
    }
    const bytes = await this.readCapped(res, url, controller);
    const body = metadataOnly || isNullBodyStatus(res.status) ? null : bytes.buffer;
    const out = new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
    const finalUrl = res.url || url;
    try {
      Object.defineProperty(out, "url", { value: finalUrl, configurable: true });
    } catch {
      // A runtime that forbids redefining `url` — harmless; base IRI falls back to the request URL.
    }
    return out;
  }

  private async readCapped(
    res: Response,
    url: string,
    controller: AbortController,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const body = res.body;
    if (!body) {
      return new Uint8Array(new ArrayBuffer(0));
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await this.waitFor(reader.read(), url, controller);
        if (done) {
          break;
        }
        if (value) {
          total += value.byteLength;
          if (total > this.maxBytes) {
            controller.abort();
            throw new ResponseBodyTooLargeError(
              `Response body for ${sanitizeUrl(url)} exceeds cap (${total} bytes > ${this.maxBytes}).`,
              res.ok,
            );
          }
          chunks.push(value);
          if (res.ok) this.onResponseChunk?.(value.slice(), bareContentType(res));
        }
      }
    } catch (error) {
      void reader.cancel().catch(() => {});
      throw error;
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Already released / errored — fine.
      }
    }
    const out = new Uint8Array(new ArrayBuffer(total));
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  /**
   * Refuse `rawUrl` unless it is an https (or, under `allowLoopback`, http-to-loopback) URL
   * with no userinfo, an allowed port, a non-denied host, and a host allowed by the active
   * branch. `prevWasHttps` rejects a scheme-downgrade redirect (https → http).
   */
  async assertAllowed(rawUrl: string, prevWasHttps = false): Promise<PinnedTarget | undefined> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new SsrfError("URL is malformed (expected an absolute http(s) URL).");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new SsrfError(`URL must be https: (got a non-http(s) URL). Only http(s) is fetched.`);
    }
    if (url.protocol === "http:" && !this.allowLoopback) {
      throw new SsrfError(
        `URL must be https: (got http: ${url.host}). http: is permitted only under allowLoopback (dev).`,
      );
    }
    if (prevWasHttps && url.protocol === "http:") {
      throw new SsrfError(`Refusing redirect scheme downgrade (https → http): ${url.host}.`);
    }
    if (url.username || url.password) {
      throw new SsrfError(`URL must not carry userinfo (credentials): ${url.host}.`);
    }
    this.assertPortAllowed(url);

    // Denylist check on the RAW hostname BEFORE DNS (split-horizon defence).
    const rawHostname = url.hostname.replace(/^\[|\]$/g, "");
    if (isDeniedHostname(rawHostname, this.hostnameDenylist)) {
      throw new SsrfError(`Host is on the cloud-internal denylist: ${rawHostname}.`);
    }

    const hostname = normalizeHostForClassification(url.hostname);
    // After alternate-encoding normalisation a denied name could appear (defence in depth).
    if (isDeniedHostname(hostname, this.hostnameDenylist)) {
      throw new SsrfError(`Host is on the cloud-internal denylist: ${hostname}.`);
    }

    const literalKind = classifyIpLiteral(hostname);

    // IP-LITERAL targets: classified directly in BOTH branches (no resolution, no rebinding
    // window). This absolute literal-IP block holds regardless of DNS availability.
    if (literalKind !== 0) {
      this.assertResolvedAddressesAllowed(url, hostname, [
        { address: hostname, family: literalKind },
      ]);
      // Use the same built-in transport/configuration checks for Node literals: bypassing
      // DNS does not justify silently ignoring the configured proxy or TLS dispatcher.
      if (
        this.requireDnsPinning &&
        !this.havePinningFetch &&
        !this.haveCustomFetch &&
        hasNodeDns() &&
        !pinningRuntimeUnavailable()
      ) {
        return { hostname, addresses: [{ address: hostname, family: literalKind }] };
      }
      return;
    }

    // Local NAMES are refused here, for the resolver and the DNS-less branches alike, before any
    // lookup: a resolver may answer them with a public address.
    const localName = refusedLocalName(hostname, this.allowLoopback);
    if (localName !== undefined) {
      throw new SsrfError(`URL refused — ${localName}. Use a public https host.`);
    }

    if (this.requireDnsPinning && !this.havePinningFetch && pinningRuntimeUnavailable()) {
      throw new SsrfError(
        "DNS pinning is unavailable in Bun/Deno; explicitly set requireDnsPinning: false or supply pinningFetch.",
      );
    }

    // HOSTNAME targets (non-literal). Determine the active resolver, separating DNS
    // CAPABILITY (is a resolver available) from a host QUERY.
    let lookup: DnsLookup;
    if (this.injectedLookup) {
      lookup = this.injectedLookup;
    } else if (this.usingDefaultNodeLookup) {
      try {
        lookup = await this.resolveDefaultLookup();
      } catch (cause) {
        if (cause instanceof NodeDnsUnavailableError) {
          // Not really Node (a process shim with no node:dns): route to the DNS-less policy.
          this.assertDnslessHostnameAllowed(url.protocol, hostname);
          return;
        }
        throw new SsrfError(`node:dns probe failed for ${hostname}: ${message(cause)}`);
      }
    } else {
      this.assertDnslessHostnameAllowed(url.protocol, hostname);
      return;
    }

    // A custom fetch may ignore undici dispatchers. Refuse before querying DNS unless
    // the caller attests it pins, or explicitly accepts the weaker posture.
    if (this.requireDnsPinning && !this.havePinningFetch && this.haveCustomFetch) {
      throw new SsrfError(
        `URL refused — requireDnsPinning requires an explicit pinningFetch for a custom fetch to "${hostname}". Supply a DNS-pinning transport, omit fetch to use the built-in pinned transport, or explicitly set requireDnsPinning: false to accept DNS rebinding.`,
      );
    }
    let resolved: ResolvedAddress[];
    try {
      resolved = await lookup(hostname);
    } catch (cause) {
      throw new SsrfError(`Host did not resolve: ${hostname}: ${message(cause)}`);
    }
    if (resolved.length === 0) {
      throw new SsrfError(`Host resolved to no addresses: ${hostname}.`);
    }
    this.assertResolvedAddressesAllowed(url, hostname, resolved);
    if (this.requireDnsPinning && !this.havePinningFetch) {
      return {
        hostname,
        addresses: resolved.map(({ address, family }) => ({ address, family })),
      };
    }
  }

  /** Port gate: in production an explicit port must be 443 (https). Inert under allowLoopback. */
  private assertPortAllowed(url: URL): void {
    if (!this.enforcePortGate || this.allowLoopback) {
      return;
    }
    if (url.port === "") {
      return; // scheme default
    }
    const port = Number(url.port);
    if (!(url.protocol === "https:" && port === 443)) {
      throw new GuardError(
        `URL port not allowed (${url.port}) for ${url.host}; only 443 (https) is permitted in production.`,
      );
    }
  }

  private resolveDefaultLookup(): Promise<DnsLookup> {
    if (this.defaultLookup === undefined) {
      this.defaultLookup = loadNodeDnsLookup();
    }
    return this.defaultLookup;
  }

  /** DNS-LESS branch hostname guard (no resolver). The IP-literal cases are handled by the caller. */
  private assertDnslessHostnameAllowed(protocol: string, hostname: string): void {
    // Forcing dnsLookup:null on a Node server must not silently turn pinning off.
    // A failed capability probe, real browsers and DNS-less edge runtimes retain
    // their existing policy below; an intentionally unpinned Node transport must opt out.
    if (
      this.requireDnsPinning &&
      hasNodeDns() &&
      !this.isBrowser &&
      !this.usingDefaultNodeLookup &&
      !this.havePinningFetch
    ) {
      throw new SsrfError(
        `URL refused — requireDnsPinning cannot pin "${hostname}" with DNS disabled on Node. Supply a pinningFetch or explicitly set requireDnsPinning: false to accept DNS rebinding.`,
      );
    }

    // STRICT-PINNING GATE FIRST: requireDnsPinning asks for a socket pinned to a validated
    // address, impossible without a resolver. Fails closed for EVERY DNS-less hostname target
    // — incl. a loopback name — unless the caller accepted the residual via allowUnresolvedHosts.
    // Runs BEFORE any allow path so the allowLoopback dev hatch cannot bypass the strict posture.
    if (this.explicitRequireDnsPinning && !this.allowUnresolvedHosts) {
      throw new SsrfError(
        `URL refused — requireDnsPinning is set but no DNS resolver is available in this runtime to pin "${hostname}". A browser cannot pin a socket; set allowUnresolvedHosts to accept the residual, or run on Node with a pinningFetch.`,
      );
    }

    // `localhost` / `*.localhost` gets this far only under allowLoopback: assertAllowed refused it,
    // and every `.local` name, by name.
    if (isLocalhostName(hostname)) {
      return;
    }

    // http: reaches here only under allowLoopback. It is dev-loopback-only — a public-looking
    // hostname over http: is NEVER allowed (a loopback name was already handled above).
    if (protocol === "http:") {
      throw new SsrfError(
        `URL refused — http: is allowed only for a loopback name (localhost/*.localhost) in this runtime; "${hostname}" is not loopback. Use https:.`,
      );
    }

    // A public-looking https hostname with no resolver. Allow ONLY in a positively-identified
    // browser (the inherent residual — a page can fetch any origin anyway) OR when the caller
    // set allowUnresolvedHosts. In any OTHER DNS-less runtime we FAIL CLOSED.
    if (this.isBrowser || this.allowUnresolvedHosts) {
      return;
    }
    throw new SsrfError(
      `URL refused — no DNS resolver is available in this runtime to classify "${hostname}", and this is not a positively-identified browser context. ` +
        "Set allowUnresolvedHosts to accept that hostname targets cannot be classified here (you trust the URL source), or run on Node where the full DNS-resolve guard applies.",
    );
  }

  /**
   * Enforce the address-level policy on a set of resolved (or literal) addresses: under
   * `allowLoopback` an http: URL must resolve to loopback ONLY, and EVERY address must be
   * public (or loopback when allowLoopback) — one private record fails the whole request
   * (rebinding mitigation).
   */
  private assertResolvedAddressesAllowed(
    url: URL,
    hostname: string,
    resolved: ResolvedAddress[],
  ): void {
    if (url.protocol === "http:" && this.allowLoopback) {
      for (const r of resolved) {
        if (!isLoopbackAddress(r.address)) {
          throw new SsrfError(
            `URL refused — http: is allowed only when every resolved address is loopback (got ${r.address} for ${hostname}). Use https:.`,
          );
        }
      }
    }
    for (const r of resolved) {
      if (!isPublicAddress(r.address, this.allowLoopback)) {
        throw new SsrfError(
          `URL refused — ${hostname} resolves to a non-public address (${r.address}).`,
        );
      }
    }
  }
}

// --- small helpers ----------------------------------------------------------

/** The media type of a response without its parameters, in lower case. */
function bareContentType(res: Response): string {
  return (res.headers.get("content-type") ?? "").replace(/;.*$/s, "").trim().toLowerCase();
}

/**
 * Whether a status code is a "null body status" per the Fetch spec — `new Response` MUST be
 * given a `null` body for these (even an empty buffer throws a `TypeError`).
 */
function isNullBodyStatus(status: number): boolean {
  return status === 101 || status === 204 || status === 205 || status === 304;
}

/** Whether a status carries a body subject to the content-type allowlist (a 2xx, not 204/205). */
function isBodyBearingStatus(status: number): boolean {
  return status >= 200 && status < 300 && status !== 204 && status !== 205;
}

/** Is Node's `dns/promises` plausibly available (Node runtime)? */
function hasNodeDns(): boolean {
  return (
    typeof process !== "undefined" &&
    process.versions !== undefined &&
    process.versions.node !== undefined
  );
}

/**
 * Positively identify a REAL BROWSER context. Consulted only on the DNS-less path to decide
 * whether a public-looking hostname is allowed by default. The load-bearing signal is
 * `window === globalThis` (in a real browser the global object IS the window; a server DOM
 * shim sets a SEPARATE `window`, so `window !== globalThis` there; edge/workers have no
 * `window`). `document` is additionally required as belt-and-braces. Conservative by design:
 * a false negative only costs an explicit `allowUnresolvedHosts`; a false positive would
 * re-open the SSRF window — so we err toward fail-closed.
 */
function isBrowserContext(): boolean {
  const g = globalThis as { window?: unknown; document?: unknown };
  return (
    typeof g.window !== "undefined" &&
    (g.window as unknown) === (globalThis as unknown) &&
    typeof g.document !== "undefined" &&
    g.document !== null
  );
}

/**
 * Redact every URL-like token. Transport errors embed URLs in many malformed spellings
 * (no slashes, spaces inside the authority, relative paths), so rather than parse them,
 * any whitespace-separated token containing ':', '/', '\\', '?', '#' or '@' is replaced,
 * except a plain word ending in one colon ("RequestInit:", "loopback-only:"); a message
 * containing any quote is replaced entirely.
 */
function safeText(text: string): string {
  // A message that quotes anything (e.g. Headers.append echoing an invalid header value,
  // which may itself contain quotes and a wrapped credential) is replaced entirely.
  if (/["'`]/.test(text)) return "(diagnostic redacted)";
  return text.replace(/\S+/g, (token) =>
    /[:/\\?#@]/.test(token) && !/^[\w.-]+:$/.test(token) ? "(redacted)" : token,
  );
}

function message(cause: unknown): string {
  const diagnostics: string[] = [];
  const seen = new Set<unknown>();
  // Undici nests connection refusals under a generic "fetch failed". Retain only safe
  // prose and error codes, with bounded traversal for cyclic/deep transport causes.
  for (let current = cause; !seen.has(current) && diagnostics.length < 8; ) {
    seen.add(current);
    const text = safeText(current instanceof Error ? current.message : String(current));
    const code = (current as { code?: unknown } | null)?.code;
    const part = [text, typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code) ? code : ""]
      .filter(Boolean)
      .join(" ");
    if (part) diagnostics.push(part);
    if (!(current instanceof Error) || current.cause === undefined) break;
    current = current.cause;
  }
  return diagnostics.length > 0 ? diagnostics.join(": ") : "transport error";
}
