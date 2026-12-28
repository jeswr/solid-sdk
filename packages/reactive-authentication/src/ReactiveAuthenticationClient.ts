// AUTHORED-BY Claude Opus 5.5
import type { Boundary } from "./CredentialBoundary.js";
import { type ChallengeContext, challengeContext } from "./challenge.js";
import { InteractionRequiredError } from "./oauth/AccessTokenSource.js";
import { ReactiveAuthenticationError } from "./ReactiveAuthenticationError.js";
import { ReplayBodyTooLargeError } from "./ReplayBodyTooLargeError.js";
import type { SessionFence } from "./SessionFence.js";
import { SessionSupersededError } from "./SessionSupersededError.js";
import type { TokenProvider, UpgradeOptions } from "./TokenProvider.js";
import { type FetchFunction, nonReactiveFetch } from "./transport.js";

export interface ReactiveAuthenticationOptions {
  /** Providers consulted in order for each challenge. */
  readonly providers: Iterable<TokenProvider>;

  /**
   * URLs that may receive credentials: a static `CredentialBoundary`, or a boundary that discovers
   * roots from 401 responses (e.g. `AutomaticCredentialBoundary`). Requests outside it are never upgraded.
   */
  readonly boundary: Boundary;

  /** Transport for all attempts. Defaults to {@link nonReactiveFetch}. */
  readonly fetch?: FetchFunction;

  /** Orders upgrades against logout. */
  readonly fence?: SessionFence;

  /** @defaultValue 20, as in the Fetch standard */
  readonly maxRedirects?: number;

  /**
   * Largest request body buffered for replay. Larger bodies reject with {@link ReplayBodyTooLargeError} (a
   * {@link ReactiveAuthenticationError}) before anything is sent; a stream is cancelled once it passes the limit.
   * Bodies are buffered for URLs the boundary allows and for discovery candidates it may still authorize;
   * excluded URLs (neither) are never buffered. A `Blob` or `File` given as `init.body` is replayed as it is,
   * without buffering, so this limit does not apply to it.
   * @defaultValue 16 MiB
   */
  readonly maxReplayBodyBytes?: number;
}

/** Options for one {@link ReactiveAuthenticationClient.fetch} call. */
export interface ReactiveFetchOptions {
  /**
   * `false` forbids user interaction for this request: providers receive `{ interactive: false }` and may use
   * only cached credentials and refresh grants. When a provider would need the user (it throws
   * {@link InteractionRequiredError}), the challenged 401 response is returned instead.
   * @defaultValue true
   */
  readonly interactive?: boolean;
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

/** Request headers that carry caller credentials and must not cross origins on redirect (Fetch §4.4). */
const credentialHeaders = ["authorization", "proxy-authorization", "cookie", "dpop"];

/** Request-body headers removed when a redirect rewrites the method to GET (Fetch §4.4). */
const bodyHeaders = [
  "content-type",
  "content-length",
  "content-encoding",
  "content-language",
  "content-location",
];

/** Session state captured once when a fetch starts and used for all of its attempts. */
interface Session {
  readonly generation: number | undefined;
  readonly signal: AbortSignal;
  /** `false` for a non-interactive fetch. */
  readonly interactive: boolean;
}

/**
 * The reactive algorithm shared by {@link ReactiveFetchManager} (pages) and the service worker:
 *
 * 1. Send the request unauthenticated.
 * 2. On 401 from a URL inside the credential boundary, let the first matching provider upgrade it.
 * 3. On a further 401, retry once for a DPoP nonce challenge and once after {@link TokenProvider.invalidate};
 *    otherwise return that 401.
 *
 * A provider may ask to skip step 1 for the user's own resources ({@link TokenProvider.preempts}). Such an
 * attempt uses cached credentials and refresh grants only. If it cannot be made, is answered with 401, or
 * redirects a GET or HEAD, the algorithm above runs from step 1, so a public resource stays readable and
 * never starts a sign-in.
 *
 * Request bodies are buffered once (bounded) so every attempt can replay them. Credentialed attempts do not
 * follow redirects automatically: each hop restarts the algorithm for the new URL, so credentials are only
 * attached to URLs inside the boundary. Browsers hide the target of such redirects (`opaqueredirect`); a
 * credentialed request is never repeated to discover it.
 *
 * The session generation and fence signal are captured when {@link fetch} is called, so logout during any
 * later wait (network, provider selection, user interaction) prevents credentials from being attached.
 */
export class ReactiveAuthenticationClient {
  readonly #providers: TokenProvider[];
  readonly #boundary: Boundary;
  readonly #fetch: FetchFunction;
  readonly #fence: SessionFence | undefined;
  readonly #maxRedirects: number;
  readonly #maxReplayBodyBytes: number;
  /** Origins whose challenges another provider answered: pre-emptive credentials are not for them. */
  readonly #declined = new Set<string>();
  /** Origins that refused a new token too: another is not fetched for each request to them. */
  readonly #refused = new Set<string>();

  constructor(options: ReactiveAuthenticationOptions) {
    this.#providers = [...options.providers];
    this.#boundary = options.boundary;
    this.#fetch = options.fetch ?? ((input, init) => nonReactiveFetch()(input, init));
    this.#fence = options.fence;
    this.#maxRedirects = options.maxRedirects ?? 20;
    this.#maxReplayBodyBytes = options.maxReplayBodyBytes ?? 16 * 1024 * 1024;
  }

  get boundary(): Boundary {
    return this.#boundary;
  }

  get providers(): readonly TokenProvider[] {
    return this.#providers;
  }

  async fetch(
    input: RequestInfo | URL,
    init?: RequestInit,
    options?: ReactiveFetchOptions,
  ): Promise<Response> {
    // Captured before any await: a caller may reuse one init object and swap its body for the next call.
    const supplied = init?.body;
    const request = new Request(input, init);

    // Excluded URLs (neither allowed nor discovery candidates) can never be upgraded, so they and their
    // streams pass through natively; candidates are buffered in case discovery authorizes them.
    if (!this.#eligible(request.url)) return await this.#fetch(request);

    const generation = await this.#fence?.generation();
    const session = this.#session(request.signal, generation);
    // A Blob or File passed as the body is immutable and readable again, so it replays as it is: no copy into
    // memory and no size limit (a File stays on disk). Other bodies are read once, so they are buffered.
    const body =
      supplied instanceof Blob
        ? withContentType([supplied], request)
        : await bufferBody(request, session.signal, this.#maxReplayBodyBytes);
    return await this.#run(
      new Attempt(request, body),
      { generation, signal: session.signal, interactive: options?.interactive !== false },
      0,
    );
  }

  #session(signal: AbortSignal, generation = 0): { signal: AbortSignal } {
    return {
      signal:
        this.#fence === undefined
          ? signal
          : AbortSignal.any([signal, this.#fence.signalFor(generation)]),
    };
  }

  async #run(attempt: Attempt, session: Session, hops: number): Promise<Response> {
    const early = await this.#preempt(attempt, session, hops);
    if (early !== undefined) return early;

    const response = await this.#send(attempt.request(session.signal), session);
    if (response.status !== 401) return response;

    if (response.redirected) {
      // The 401 came from the end of a redirect chain followed natively (without credentials).
      // Only safe methods can be re-targeted without guessing how the method was rewritten.
      if (!attempt.isSafeMethod) return response;
      if (++hops > this.#maxRedirects) throw new TypeError("Too many redirects");
      return await this.#authenticate(attempt.retarget(response.url), response, session, hops);
    }

    return await this.#authenticate(attempt, response, session, hops);
  }

  /** The answer to an attempt sent with credentials straight away, or nothing to start unauthenticated. */
  async #preempt(attempt: Attempt, session: Session, hops: number): Promise<Response | undefined> {
    const plain = attempt.request(session.signal);
    if (plain.headers.has("authorization") || !this.#boundary.allows(attempt.url)) return undefined;
    const provider = this.#providers.find((candidate) => candidate.preempts?.(plain) === true);
    if (provider === undefined || this.#declined.has(new URL(attempt.url).origin)) return undefined;

    const { origin } = new URL(attempt.url);
    const providerGeneration = await provider.fence?.generation();
    let challenge: ChallengeContext | undefined;
    let nonceRetries = 0;
    let renewals = 0;
    let refused: ChallengeContext | undefined;
    while (true) {
      await this.#assertCurrent(session);
      let upgraded: Request;
      try {
        if (refused?.request !== undefined) await provider.invalidate?.(refused.request, refused);
        refused = undefined;
        upgraded = await provider.upgrade(attempt.request(session.signal), challenge, {
          interactive: false,
        });
      } catch {
        // No usable session, or it could not be refreshed: the server's own answer decides what
        // happens next. A logout or abort meanwhile still ends the request here.
        await this.#assertCurrent(session);
        return undefined;
      }
      const result = await this.#send(
        withRedirect(upgraded, "manual"),
        session,
        provider,
        providerGeneration,
      );
      if (redirectStatuses.has(result.status) || result.type === "opaqueredirect") {
        if (!attempt.isSafeMethod)
          return await this.#followRedirect(attempt, result, session, hops);
        // Browsers hide a redirect's target; repeating a GET or HEAD without credentials follows it.
        await discard(result);
        return undefined;
      }
      if (result.status !== 401) {
        this.#refused.delete(origin);
        return result;
      }
      challenge = { ...challengeContext(result), request: upgraded };
      await discard(result);
      if (isNonceChallenge(challenge) && nonceRetries++ < 1) continue;
      // Public data is readable without a token, so nothing later would replace one that the server
      // says it no longer accepts.
      if (provider.renewsEarly !== true || !isInvalidToken(challenge) || this.#refused.has(origin))
        return undefined;
      if (renewals++ > 0) {
        this.#refused.add(origin);
        return undefined;
      }
      refused = challenge;
    }
  }

  #eligible(url: string): boolean {
    return this.#boundary.allows(url) || this.#boundary.isCandidate?.(url) === true;
  }

  /**
   * Whether the challenged URL may receive credentials, letting a discovering boundary learn from this 401
   * first (no provider has run yet). Discovery is bound to the captured session: after logout it fails.
   */
  async #authorized(attempt: Attempt, response: Response, session: Session): Promise<boolean> {
    if (this.#boundary.allows(attempt.url)) return true;
    const boundary = this.#boundary;
    if (boundary.discover === undefined || boundary.isCandidate?.(attempt.url) !== true)
      return false;
    const allowed = await boundary.discover(attempt.url, response, {
      method: attempt.method,
      signal: session.signal,
    });
    await this.#assertCurrent(session);
    return allowed && boundary.allows(attempt.url);
  }

  async #authenticate(
    attempt: Attempt,
    response: Response,
    session: Session,
    hops: number,
  ): Promise<Response> {
    if (!(await this.#authorized(attempt, response, session))) return response;

    let challenge = challengeContext(response);
    const provider = await this.#findProvider(attempt.request(session.signal), challenge);
    if (provider === undefined) return response;
    if (provider.preempts === undefined) this.#declined.add(new URL(attempt.url).origin);

    const providerGeneration = await provider.fence?.generation();
    let nonceRetries = 0;
    let renewals = 0;
    while (true) {
      await this.#assertCurrent(session);
      let upgraded: Request;
      try {
        upgraded = await this.#upgrade(
          provider,
          attempt.request(session.signal),
          challenge,
          session,
        );
      } catch (error) {
        // Without interaction there is nothing better than the challenge itself: answer with that 401.
        if (!session.interactive && error instanceof InteractionRequiredError)
          return challenge.response;
        throw error;
      }
      await discard(challenge.response);

      const result = await this.#send(
        withRedirect(upgraded, "manual"),
        session,
        provider,
        providerGeneration,
      );
      if (redirectStatuses.has(result.status) || result.type === "opaqueredirect") {
        return await this.#followRedirect(attempt, result, session, hops);
      }
      if (result.status !== 401) return result;

      challenge = { ...challengeContext(result), request: upgraded };
      if (isNonceChallenge(challenge) && nonceRetries++ < 1) continue;
      if (provider.invalidate !== undefined && renewals++ < 1) {
        await provider.invalidate(upgraded, challenge);
        continue;
      }
      return result;
    }
  }

  /** Providers written for earlier versions receive exactly the two arguments they always did. */
  async #upgrade(
    provider: TokenProvider,
    request: Request,
    challenge: ChallengeContext,
    session: Session,
  ): Promise<Request> {
    if (session.interactive) return await provider.upgrade(request, challenge);
    const options: UpgradeOptions = { interactive: false };
    return await provider.upgrade(request, challenge, options);
  }

  /**
   * Handles a redirect answering a credentialed attempt.
   *
   * A readable `Location` restarts the algorithm for the next hop (credentials are re-evaluated there).
   * An `opaqueredirect` (browsers, service workers) hides the target; repeating the credentialed request
   * to learn it could duplicate side effects, so it is returned as-is and the caller sees the opaque response.
   */
  async #followRedirect(
    attempt: Attempt,
    response: Response,
    session: Session,
    hops: number,
  ): Promise<Response> {
    if (attempt.redirect === "error") {
      await discard(response);
      throw new TypeError("Redirect encountered with redirect mode 'error'");
    }
    if (attempt.redirect === "manual" || response.type === "opaqueredirect") return response;

    const location = response.headers.get("Location");
    if (location === null) return response;

    await discard(response);
    if (++hops > this.#maxRedirects) throw new TypeError("Too many redirects");

    return await this.#run(
      attempt.redirected(new URL(location, attempt.url), response.status),
      session,
      hops,
    );
  }

  async #send(
    request: Request,
    session: Session,
    provider?: TokenProvider,
    providerGeneration?: number,
  ): Promise<Response> {
    this.#assertNotAborted(session);
    const send = async () => {
      if (provider?.fence !== undefined) await provider.fence.assertCurrent(providerGeneration!);
      this.#assertNotAborted(session);
      if (provider !== undefined && !this.#boundary.allows(request.url)) {
        throw new ReactiveAuthenticationError(
          `Credential boundary no longer allows ${request.url}`,
        );
      }
      provider?.assertAllowed?.(request);
      request.signal.throwIfAborted();
      // Keep validation and transport initiation under the shared fence lock. Wrapping the promise
      // releases the lock before the response arrives, so logout never waits for the network.
      return { response: this.#fetch(request) };
    };
    const { response } = await (this.#fence === undefined
      ? send()
      : this.#fence.commit(
          session.generation!,
          send,
          AbortSignal.any([request.signal, session.signal]),
        )
    ).catch((error: unknown) => {
      this.#assertNotAborted(session);
      throw error;
    });
    return await response;
  }

  async #assertCurrent(session: Session): Promise<void> {
    this.#assertNotAborted(session);
    if (session.generation !== undefined) await this.#fence!.assertCurrent(session.generation);
    this.#assertNotAborted(session);
  }

  #assertNotAborted(session: Session): void {
    if (session.signal.aborted) {
      const reason = session.signal.reason;
      throw reason instanceof SessionSupersededError
        ? reason
        : (reason ?? new DOMException("Aborted", "AbortError"));
    }
  }

  async #findProvider(
    request: Request,
    challenge: ChallengeContext,
  ): Promise<TokenProvider | undefined> {
    for (const provider of this.#providers) {
      if (await provider.matches(request, challenge)) return provider;
    }
    return undefined;
  }
}

/** Immutable description of a request that can be materialized any number of times. */
class Attempt {
  constructor(
    private readonly template: Request,
    private readonly body: Blob | null,
    private readonly target: string = template.url,
    readonly method: string = template.method,
    private readonly headers: Headers = new Headers(template.headers),
  ) {}

  get url() {
    return this.target;
  }

  get redirect() {
    return this.template.redirect;
  }

  get isSafeMethod() {
    return this.method === "GET" || this.method === "HEAD";
  }

  request(signal: AbortSignal): Request {
    const t = this.template;
    return new Request(this.target, {
      method: this.method,
      headers: this.headers,
      body: this.isSafeMethod ? null : this.body,
      mode: t.mode === "navigate" ? "same-origin" : t.mode,
      credentials: t.credentials,
      cache: t.cache,
      redirect: t.redirect,
      referrer: t.referrer,
      referrerPolicy: t.referrerPolicy,
      integrity: t.integrity,
      keepalive: t.keepalive,
      signal,
    });
  }

  /** The same request for the URL a native redirect chain ended at. */
  retarget(url: string): Attempt {
    return new Attempt(
      this.template,
      this.body,
      url,
      this.method,
      stripOnUrlChange(this.headers, this.target, url),
    );
  }

  /** The next hop of a redirect, rewriting method, body and headers as the Fetch standard does. */
  redirected(location: URL, status: number): Attempt {
    const toGet =
      (status === 303 && this.method !== "HEAD") ||
      ((status === 301 || status === 302) && this.method === "POST");
    const headers = stripOnUrlChange(this.headers, this.target, location.href);
    if (toGet)
      bodyHeaders.forEach((h) => {
        headers.delete(h);
      });
    return new Attempt(
      this.template,
      toGet ? null : this.body,
      location.href,
      toGet ? "GET" : this.method,
      headers,
    );
  }
}

/**
 * Headers for a request moving from `from` to `to`: caller credentials are dropped across origins, and a
 * caller-supplied DPoP proof (bound to the old URL) is always dropped; providers create one per destination.
 */
function stripOnUrlChange(headers: Headers, from: string, to: string): Headers {
  const copy = new Headers(headers);
  if (new URL(from).origin !== new URL(to).origin) {
    credentialHeaders.forEach((h) => {
      copy.delete(h);
    });
  }
  if (from !== to) copy.delete("dpop");
  return copy;
}

/**
 * Reads the body so it can be replayed, honouring abort (including logout, through `signal`) and the size limit.
 *
 * Runtimes without request body streams — Firefox does not implement `Request.prototype.body`, so it reads
 * `undefined` there — are read with the standard `blob()` instead (see {@link bufferWithoutStreams}).
 */
async function bufferBody(
  request: Request,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Blob | null> {
  if (request.body === undefined) return await bufferWithoutStreams(request, signal, maxBytes);
  if (request.body === null) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const onAbort = () => void reader.cancel(signal.reason).catch(() => undefined);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw bodyTooLarge(maxBytes);
      }
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }

  return withContentType(chunks, request);
}

/**
 * `blob()` for runtimes without request body streams. Their request bodies cannot be streams, so they are already
 * in memory: reading them whole costs a copy, and the size limit is enforced on the result. An abort settles at once
 * (the read itself cannot be cancelled; its late result is dropped). Without `body`, "no body" and an empty body are
 * indistinguishable; both replay as no body, which Fetch sends the same way for POST and PUT (`Content-Length: 0`).
 */
async function bufferWithoutStreams(
  request: Request,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Blob | null> {
  signal.throwIfAborted();
  if (request.method === "GET" || request.method === "HEAD") return null;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const reading = request.blob();
  reading.catch(() => undefined); // if the abort wins, the late read must not go unhandled
  let blob: Blob;
  try {
    blob = await Promise.race([reading, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort!);
  }
  signal.throwIfAborted();
  if (blob.size > maxBytes) throw bodyTooLarge(maxBytes);
  return blob.size === 0 ? null : withContentType([blob], request);
}

/** The buffered body typed as the request declared (replays rebuild requests from it). */
function withContentType(parts: BlobPart[], request: Request): Blob {
  const type = request.headers.get("content-type");
  return new Blob(parts, type === null ? {} : { type });
}

function bodyTooLarge(maxBytes: number): ReplayBodyTooLargeError {
  return new ReplayBodyTooLargeError(maxBytes);
}

function withRedirect(request: Request, redirect: RequestRedirect): Request {
  return new Request(request, { redirect });
}

function isNonceChallenge(challenge: ChallengeContext): boolean {
  return (
    challenge.response.headers.has("DPoP-Nonce") &&
    challenge.challenges.some((c) => c.scheme === "dpop" && c.params["error"] === "use_dpop_nonce")
  );
}

/** The server says that the token itself was not accepted (RFC 6750, section 3.1; RFC 9449, section 7.1). */
function isInvalidToken(challenge: ChallengeContext): boolean {
  return challenge.challenges.some(
    (c) => (c.scheme === "dpop" || c.scheme === "bearer") && c.params["error"] === "invalid_token",
  );
}

async function discard(response: Response): Promise<void> {
  if (response.bodyUsed) return;
  await response.body?.cancel().catch(() => undefined);
}
