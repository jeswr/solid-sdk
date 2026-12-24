// AUTHORED-BY Claude Opus 5.5
import type { ChallengeContext } from "./challenge.js";
import type { SessionFence } from "./SessionFence.js";

/** Options for one {@link TokenProvider.upgrade}; absent for interactive upgrades. */
export interface UpgradeOptions {
  /**
   * `false`: use only cached credentials and refresh grants. Never start user interaction (authorization
   * redirects or popups, account or issuer pickers, `prompt=none` code requests); reject with
   * {@link InteractionRequiredError} instead. Providers that never interact may ignore it.
   */
  readonly interactive?: boolean;
}

/**
 * Upgrades a request that was answered with 401 so that it carries credentials.
 *
 * Providers are consulted in order; the first whose {@link matches} resolves `true` handles the request.
 * The challenge argument is optional so that providers written for earlier versions keep working.
 */
export interface TokenProvider {
  /**
   * The fence used by this provider's upgrades. The client captures its generation before upgrading
   * and validates it immediately before sending. Share this same fence with the client to order
   * transport initiation against logout across realms under the shared fence lock.
   */
  readonly fence?: SessionFence;

  /** Whether this provider can answer the challenge (e.g. by scheme or challenge parameters). */
  matches(request: Request, challenge?: ChallengeContext): Promise<boolean>;

  /**
   * Whether the client may ask for credentials before the first attempt, instead of waiting for a 401.
   * Return `true` only for resources the user owns and while a session for them exists: a publicly
   * readable resource never challenges, so without this its owner is answered as an anonymous visitor
   * (with a visitor's `WAC-Allow`). The client then calls {@link upgrade} without a challenge and with
   * `interactive: false`; if that fails, or the server rejects the credentials or redirects a safe
   * request, it falls back to the unauthenticated first attempt.
   */
  preempts?(request: Request): boolean;

  /**
   * Whether a token refused as invalid on that first attempt may be replaced straight away. Set it only
   * when {@link upgrade} can always obtain another token by itself: a session that cannot be refreshed
   * must keep the one it has.
   */
  readonly renewsEarly?: boolean;

  /**
   * Returns a copy of `request` with credentials attached. Must honour `request.signal`, and must attach
   * credentials only for `request.url` (e.g. a fresh DPoP proof per request). The returned request must
   * retain cancellation for the provider's captured generation, including after this method resolves.
   */
  upgrade(
    request: Request,
    challenge?: ChallengeContext,
    options?: UpgradeOptions,
  ): Promise<Request>;

  /**
   * Throws if this provider's current resource policy forbids sending `request`. The client calls this
   * synchronous guard immediately before transport initiation, after cleanup and fence validation.
   */
  assertAllowed?(request: Request): void;

  /**
   * Marks the credentials attached to `upgraded` as rejected so the next {@link upgrade} renews them
   * (refresh grant or new authorization). Implementations must ignore the call when the cached
   * credentials have already been replaced by a concurrent renewal.
   */
  invalidate?(upgraded: Request, rejection: ChallengeContext): Promise<void>;

  /** Discards all credentials held by this provider (logout / account switch). */
  forget?(): Promise<void>;
}
