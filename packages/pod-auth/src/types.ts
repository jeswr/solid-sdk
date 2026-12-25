// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ResourceGrant } from "./grants.js";

/** Structural key-value seam; values must support structured cloning, including CryptoKeys. */
export interface KvStore<T extends {} = {}> {
  getItem(key: string): Promise<T | null>;
  setItem(key: string, value: T): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * One persisted grant, as a {@link RefreshTokenStore} sees it: ADR-004's session identity plus an
 * opaque grant tag. Contains no token or key material.
 */
export interface RefreshTokenGrant {
  issuer: string;
  webId: string;
  clientId: string;
  /**
   * Lowercase hex SHA-256 of pod-auth's credential tuple (identity and DPoP public key). It tells
   * apart independent grants of one account and stays the same across refresh-token rotation.
   */
  grant: string;
}

/**
 * Where refresh tokens live instead of beside their DPoP key (MOB-P4 S12: a native app's platform
 * secure store). pod-auth then persists every session record without its refresh token, reads the
 * token for refresh or revocation, and moves a token it finds in `storage.sessions` here before
 * deleting it there. A read error during restore propagates and keeps the stored grant. A refused
 * unlock during replacement defers retirement of the displaced grant until retry or logout. `get`
 * resolving `null` means the token is gone, so pod-auth discards that grant.
 */
/** Options pod-auth passes to {@link RefreshTokenStore.get}. */
export interface RefreshTokenReadOptions {
  signal?: AbortSignal;
}

export interface RefreshTokenStore {
  /**
   * During `restore()`, `options.signal` is the restore's cancellation signal: it aborts once every
   * caller waiting on the restore has cancelled, or the instance is disposed or signs out. A store
   * that shows an unlock prompt should dismiss it and reject when it aborts. Other reads (refresh
   * on a request, revocation at logout) pass no options. Ignoring it is safe: a cancelled restore
   * publishes no identity whatever the read returns.
   */
  get(grant: RefreshTokenGrant, options?: RefreshTokenReadOptions): Promise<string | null>;
  set(grant: RefreshTokenGrant, token: string): Promise<void>;
  delete(grant: RefreshTokenGrant): Promise<void>;
  /**
   * Whether a `get` rejection means the person declined to unlock the store, so the same read can
   * succeed later. pod-auth reports such a read as `UnlockRefusedError`. Without this method every
   * failed read counts as one that will never succeed.
   */
  refused?(error: unknown): boolean;
}

/** Options for one {@link PodAuth.logout} call. */
export interface LogoutOptions {
  scope?: "session";
  /**
   * Keep a refresh token the issuer did not confirm revoking (no connection, a server error, a
   * refused unlock) only to revoke it later: nothing can restore or use its session again. The call
   * then rejects with `RevocationPendingError`, and calling it again, on any instance of the same
   * session scope, retries. The caller must remember to: `createAccountManager` does.
   */
  keepUnrevoked?: boolean;
}

export interface PodAuthOptions {
  clientId: string | { dynamicRegistration: true };
  redirectUri: string;
  /**
   * Opt into a native application's private-use scheme callback (RFC 8252 §7.1), e.g.
   * `org.jeswr.suite:/oauth/callback`. Requires a lowercase reverse-domain scheme and an
   * absolute path, with no authority, credentials, query, fragment or URL normalization.
   * Only scheme callbacks are allowed in this mode; `clientId` must be an HTTPS Client ID
   * Document URL (with `application_type: native` and this exact redirect registered), and
   * `allowInsecureLoopback` must not be true. The callback may differ from the WebView's origin.
   * `ui.getCode` must return the complete callback URL, including code, state and iss.
   * The callback never grants resource access or supplies a resource/storage context.
   */
  nativeRedirect?: true;
  /** Explicit grants plus WebID-profile roots loaded on login/restore; server hints never grant access. */
  boundary?: {
    roots?: string[];
    automatic?: boolean;
    eligible?: (url: URL) => boolean;
    /**
     * Absolute paths (e.g. "/account/domains") on the origin of each storage discovered from the
     * WebID profile that receive that storage's credentials and share its credential context, for
     * server APIs outside the pod folder. A path ending in "/" covers its descendants; any other
     * path matches exactly. Applies only to automatic (profile) roots.
     */
    storageEndpoints?: string[];
  };
  storage?: { sessions: KvStore; caches: KvStore };
  /**
   * Keep refresh tokens in this store rather than in `storage.sessions` (or the default
   * IndexedDB). Omit it on the web: session records are then stored exactly as before.
   */
  refreshTokens?: RefreshTokenStore;
  /**
   * Reports local retirement of a displaced native grant without confirmed issuer
   * revocation, and an account manager's sign-out (or `logout({ keepUnrevoked: true })`) that
   * resolved although the issuer refused to revoke a grant. Receives a fixed error without
   * credential or response details. Observer failures do not affect the login or sign-out.
   */
  onError?: (error: Error) => void;
  /** Independent session/key/fence namespace. Keep this public identifier stable across restores. */
  sessionScope?: string;
  ui: {
    getWebId(): Promise<string>;
    chooseIssuer?(issuers: string[]): Promise<string>;
    /**
     * Return the complete callback URL, including state, code and issuer parameters. `context`
     * says which issuer and account the authorization is for, so a host can bind or check its
     * sign-in window; pod-auth always passes it (optional only for direct callers).
     */
    getCode(
      authorizationUrl: URL,
      signal: AbortSignal,
      context?: AuthorizationRequestContext,
    ): Promise<string>;
  };
  lws?: { subject: "oidc-id-token" | { cid: CidSubject } };
  allowInsecureLoopback?: boolean;
  clock?: () => number;
  /**
   * Largest request body `auth.fetch` or `auth.fetchFor` buffers so it can replay a request after a
   * 401 challenge (default 16 MiB, `16 * 1024 * 1024`). A larger body rejects with
   * `ReplayBodyTooLargeError` before anything is sent; a streamed body is cancelled as soon as it
   * passes the limit, so a stream of unknown length is never buffered whole. `Blob`/`File` bodies
   * supplied in init replay without buffering and are not limited. `0` buffers only empty bodies.
   */
  maxReplayBodyBytes?: number;
  /**
   * Send the account's credentials on the first attempt to its own Solid-OIDC storage, instead of
   * waiting for a 401 (default `false`). A publicly readable resource never answers 401, so without
   * this the owner is answered as an anonymous visitor: on Community Solid Server, whose pod roots are
   * public, `WAC-Allow` then says the owner cannot write. It also saves a round trip per request.
   * Only the account's own storage is affected; resource grants and extra origins keep the challenge
   * first. A storage that turns out to use UMA or LWS sees the DPoP-bound Solid-OIDC token once before
   * its own challenge is handled. It never starts a sign-in: without a
   * usable session, or if the storage rejects the credentials, the request starts unauthenticated.
   */
  preemptive?: boolean;
  /**
   * Transport for pod-auth's OWN unauthenticated reads on the browser path, e.g. so a host that
   * allow-lists origins (a desktop webview's CSP) can gate them. Called with a single `Request`, which it
   * must forward unchanged, and only for body-less GET/HEAD requests with no Authorization, DPoP,
   * Proxy-Authorization or Cookie header, handed over with `credentials: "omit"`: authorization-server and
   * challenge-driven metadata discovery, the Client Identifier Document, the WebID profile (including the
   * engine's issuer verification), storage descriptions and their confirming HEADs. It never sees token,
   * registration or revocation requests (POSTs), refresh or DPoP-proof traffic, the PKCE verifier, or any
   * request made through `auth.fetch` or `auth.fetchFor`, and it is not an enforcement point for those
   * origins. Pod-auth's HTTPS/loopback check runs first; the result must be a `Response`, must not
   * have followed a redirect the request did not ask for, and is read under a 1 MiB cap
   * (`InvalidInjectedResponseError`). The engine's 8 s WebID-read deadline includes this function's
   * time. A rejection surfaces as `InjectedFetchError` whose `cause` is the rejection itself.
   * Not accepted together with a CID agent subject (`lws.subject.cid`).
   */
  fetch?: typeof fetch;
}

/**
 * What a `ui.getCode` call is asked to authorize. It is context for the host's own checks, never
 * proof of who will sign in: the protocol engine still validates the callback's state and issuer.
 */
export interface AuthorizationRequestContext {
  /**
   * The issuer whose authorization endpoint `authorizationUrl` is, as its authorization server
   * metadata names it (the engine requires the callback's `iss` to equal it). Null when the
   * endpoint cannot be attributed to exactly one issuer.
   */
  issuer: string | null;
  /**
   * The WebID the account was selected with: the login hint or the `ui.getWebId` answer during
   * `login()` or a reactive sign-in, otherwise the signed-in or restored account's selection.
   * Null when only an issuer was selected or no account is selected yet. A reactive or LWS
   * authorization names its own upgrade's selection, matched by issuer; null when upgrades for
   * different WebIDs run at once for the same issuer. A selection, not an authenticated identity.
   */
  webId: string | null;
  /** This core's `sessionScope` (an account manager gives each account its own), or null. */
  sessionScope: string | null;
}

/** Existing CID identity and its caller-owned signing key; no key is generated implicitly. */
export interface CidSubject {
  documentUrl: string;
  /** Absolute verification method URL in documentUrl. */
  keyId: string;
  /** Required for CID mode. Non-extractable ES256 private key, retained only in memory. */
  privateKey?: CryptoKey;
}

export interface Identity {
  /** Public ownership tag, not a secret/capability. Stable across refresh; new sign-ins change it. */
  grantId?: string;
  webId: string | null;
  issuer: string;
  subject: string;
  clientId: string | null;
  protocol: "solid-oidc" | "lws";
  storages: readonly string[];
  /**
   * How the WebID's storages were found, or why none receives credentials automatically. Show
   * `source: "none"` to the user: requests to their pod then go out anonymous (a private pod
   * looks unreadable), and the fix is `pim:storage` in the profile or `boundary.roots`.
   */
  storageDiscovery?: StorageDiscovery;
}

/**
 * Provenance of the automatic credential roots. `profile`: the profile's `pim:storage`.
 * Otherwise only the server that served the WebID document can declare the storage, and only a
 * container on the WebID's origin that holds the document, preferring the nearest:
 * `storage-description` (claimed by the document's Solid storage description link) or
 * `storage-type` (an ancestor container whose HEAD carries `Link: <pim:Storage>; rel="type"`).
 * Reasons for `none`: `no-storage-declared` (no such evidence, an unreadable container that might
 * itself be the storage stopped the search, or past a passed container the only candidate was
 * neither a typed, unclaimed pod nested in a claimed server storage nor a claimed pod holding the
 * document at `profile/card`), `profile-redirected` (the WebID
 * document was reached through any redirect, same-origin included, or one the platform hid),
 * `storage-unconfirmed` (the server's evidence was ambiguous or contradicted itself, e.g. the
 * profile response carries several or a cross-origin storage description link, a claimed
 * container is readable and untyped, or a probe got a 404 or redirect), `discovery-failed` (a transient failure: network error, 5xx
 * or 429; the next login or restore tries again), `storage-ineligible` (declared storages failed
 * the scheme or `boundary.eligible` policy; `declaredBy` says whether the profile or the server
 * declared them). `none` means no automatic root: requests outside the configured
 * `boundary.roots` go out anonymous. Absent when no WebID was learned or `boundary.automatic` is
 * false.
 */
export type StorageDiscovery =
  | { source: "profile" }
  | { source: "storage-description" | "storage-type"; root: string }
  | {
      source: "none";
      reason:
        | "no-storage-declared"
        | "profile-redirected"
        | "storage-unconfirmed"
        | "discovery-failed";
    }
  | { source: "none"; reason: "storage-ineligible"; declaredBy: "profile" | "server" };

/** Credential-free ownership snapshot from a pod-auth Identity. Missing identifiers fail closed. */
export type GrantOwner = Pick<Identity, "webId" | "issuer" | "grantId">;

/** A skipped retirement never revokes, clears credentials, advances the fence or emits logout. */
export type GrantRetirementResult =
  | { retired: true }
  | {
      retired: false;
      reason: "missing-grant" | "no-grant" | "owner-changed" | "grant-changed";
    };

export interface LoginHint {
  webId?: string;
  issuer?: string;
}
export type AuthEventType = "login" | "logout" | "restore" | "expired" | "challenge" | "grants";
export interface AuthEvent {
  type: AuthEventType;
  identity: Identity | null;
  timestamp: number;
  /** Challenged resource; supplied for challenge events. */
  url?: string;
  /** The account's resource grants after the change; supplied for grants events. */
  grants?: readonly ResourceGrant[];
}

/** Options for one {@link PodAuth.grantResource} call. */
export interface GrantResourceOptions {
  signal?: AbortSignal;
  /**
   * The user agreed to this exact resource on the consent screen before, for this same account,
   * and the app kept that agreement and still holds it: no user gesture is needed now. It never
   * applies to a container, which always needs the gesture. Every other check stays. The grant
   * is for this resource alone, as with `exact`.
   */
  agreedBefore?: boolean;
  /**
   * Return a grant whose root is exactly this URL, also where a container grant covers it, so that
   * each can be revoked without the other.
   */
  exact?: boolean;
}

/** Options for one {@link PodAuth.login} call. */
export interface LoginOptions {
  /** Abandons the attempt; see {@link PodAuth.login}. */
  signal?: AbortSignal;
  /**
   * The `remembered()` result the caller saw when it decided to sign in. Login rejects with
   * `OwnershipChangedError` before authorization if the remembered pointer differs. Under the
   * namespace mutation lock, immediately before publishing this attempt's grant owner and the pointer,
   * pod-auth checks again that the pointer and the stored grant owner are unchanged since the attempt
   * began; on a mismatch it discards only this attempt's new grant and rejects the same way.
   * Ownership-guarded attempts are never shared with concurrent logins.
   */
  expectRemembered?: readonly { webId: string; issuer: string }[];
  /**
   * Requires a WebID hint. Authorizes interactively without redeeming any stored refresh credential,
   * for a grant of that account that persistently fails refresh (for example `invalid_client`). The
   * new grant replaces it for that context. With `refreshTokens`, replacing a stored grant requires
   * a refresh token and retires the previous grant after publication. Other superseded grants
   * stay catalogued for logout. Rejects with
   * `OwnershipChangedError` if the pointer or stored owner names another account, and guards
   * publication like `expectRemembered`.
   */
  reauthorize?: boolean;
}

/** Public identity selector; no credentials cross this surface. */
export interface FetchAccount {
  webId: string | null;
  issuer: string;
  /**
   * The session's subject (`Identity.subject`). Optional, but give it for a selector whose
   * `webId` is null: without it, any WebID-less session at `issuer` matches.
   */
  subject?: string;
}

export interface FetchForOptions {
  /**
   * Explicit canonical HTTPS origins (no wildcards), trusted by the application rather than pod data.
   * The issuer's own server and the servers of all its advertised endpoints are refused even
   * when admitted.
   */
  extraResourceOrigins?: readonly string[];
}

/**
 * What the signed-in account gets in the folder above one of its storages; see
 * {@link PodAuth.accessAboveStorage}. Only `"closed"`, a 403 to its token, says that the folders above
 * give it no read access to what is below them, provided that the 403 is the server's access decision
 * and not a proxy's answer to any token. `"open"`: they do, to this account, to every signed-in account or
 * to everyone, which cannot be told apart. `"none"`: the storage is at its origin's root, so no
 * folder is above it. `"unknown"`: anything else.
 */
export type AboveStorage = "closed" | "open" | "none" | "unknown";

/** Suite authentication and credential-free session lifecycle. */
export interface PodAuth {
  fetch: typeof fetch;
  /**
   * `fetch` that never starts user interaction, for background readers such as thumbnail loaders.
   * Cached credentials, refresh grants and UMA/LWS exchanges from an existing session still run.
   * Where `fetch` would open `ui.getWebId`, `ui.chooseIssuer` or `ui.getCode` (including a
   * `prompt=none` request), it resolves with the challenged 401 response instead. Requests outside
   * the credential boundary behave exactly as with `fetch`. Requires an account selected by
   * `login()` or `restore()`; agents never interact, so theirs equals `fetch`.
   */
  nonInteractiveFetch: typeof fetch;
  /**
   * Pin a fetch to the current account/session. Extra resource origins receive only this session's
   * Solid-OIDC DPoP credentials; they never broaden `fetch`, grant storage access, run LWS/UMA
   * exchange or start sign-in. LWS sessions and agents reject extra origins. Redirects from extra
   * resources are refused. Handles expire on logout or a transition from Solid-OIDC to LWS.
   * With extra origins, the handle's other (pod) requests keep normal routing but never interact,
   * as with `nonInteractiveFetch`: they return the challenged 401 instead of starting sign-in.
   */
  fetchFor(account: FetchAccount, options?: FetchForOptions): typeof fetch;
  /**
   * Interactive login. `options.signal` abandons this attempt: its requests and the authorization popup are
   * cancelled and the promise rejects with the abort reason once the attempt has wound down, leaving stored
   * sessions alone. If a grant had already been obtained when the abort was seen, it is discarded with a full
   * {@link PodAuth.logout} first. `ui.getWebId` and `ui.chooseIssuer` are raced against the signal, and their
   * late answers are dropped. A stored session that the attempt only renewed is kept, as it existed before.
   * Agents ignore the signal once started.
   */
  login(hint?: LoginHint, options?: LoginOptions): Promise<Identity>;
  /**
   * Restore the remembered account; never requests interactive authorization. Concurrent calls share
   * one restore. A caller's signal cancels only its own wait; the shared restore stops once every
   * cancellable waiter has left, and a cancelled restore publishes no identity and emits no event.
   */
  restore(options?: { signal?: AbortSignal }): Promise<Identity | null>;
  /**
   * Revoke when advertised, purge local credentials, and emit logout even if revocation fails.
   * `scope: "session"` requires an explicit sessionScope and purges only that scope's sessions/keys.
   * Without a sessionScope, ordinary logout purges every stored session for this client configuration.
   */
  logout(options?: LogoutOptions): Promise<void>;
  /**
   * Read the stored refresh tokens a logout of this session will revoke, so that a store that asks
   * the person to unlock does so before anything changes. Rejects with `UnlockRefusedError` when
   * they decline. Resolves at once without a `refreshTokens` store. Agents do not provide it.
   */
  unlock?(): Promise<void>;
  /** Release this instance and cancel its work without deleting remembered credentials. */
  dispose?(): void;
  /**
   * Retire only the namespace grant matching this identity snapshot, including its grantId.
   * Ownership comparison and logout cleanup share a namespace lock with credential commits.
   * Web Locks coordinate tabs/workers sharing storage; Node's fallback covers only this realm.
   * Browsers without Web Locks fail closed. Cleanup failures reject after attempted cleanup.
   */
  retireIfOwnedBy(expected: GrantOwner): Promise<GrantRetirementResult>;
  /** Read only the credential-free remembered pointer, without discovery or credential access. */
  remembered(): Promise<{ webId: string; issuer: string; displayName?: string; avatar?: string }[]>;
  /** Reports current claims without discovery, refresh or UI interaction. */
  identity(): Promise<Identity | null>;
  on(event: AuthEventType, handler: (event: AuthEvent) => void): () => void;
  /**
   * Let the signed-in account open one resource or container on someone else's storage, which
   * the user has chosen on a screen naming its origin. Call it only from that user gesture: where
   * the browser reports user activation, a call without one is refused, unless `agreedBefore`
   * says that this user consented to this exact resource earlier. The grant receives this
   * account's credentials for reads and writes alike, and nothing else changes: it never becomes
   * a storage, an authorization-server trust anchor or a login context, and redirects out of it
   * get no credentials. Grants stay in memory for this account and end at logout, expiry or
   * session change. Refusals reject with `ResourceGrantError`; granting a covered URL again
   * returns the covering grant (the same object), so callers granting the same or nested URLs
   * share one grant, unless `exact` or `agreedBefore` asks for a grant of that URL alone. Interactive cores only; agents and test doubles may omit it.
   */
  grantResource?(url: string, options?: GrantResourceOptions): Promise<ResourceGrant>;
  /**
   * Remove a grant by grant or exact root. Returns true on removal. Grants are not
   * reference-counted: this ends the grant for every caller that holds it, including callers
   * whose grant request returned this covering grant. Apps sharing one grant between views
   * count holders themselves. Each credentialed send checks the current boundary synchronously
   * before transport starts, so no credentialed send for the grant begins after this returns.
   */
  revokeResource?(grant: ResourceGrant | string): boolean;
  /** This account's current resource grants, in the order they were made. */
  grants?(): readonly ResourceGrant[];
  /** Whether `url` is inside one of this account's resource grants. Synchronous. */
  isWithinGrantedScope?(url: string | URL): boolean;
  /**
   * Whether the folders above `storage` let this account read below them. On a server with ACP
   * (Community Solid Server) their rules reach into the pod, the owner cannot read those rules, and
   * a request without credentials misses one for signed-in accounts. This sends a signed-in
   * HEAD for a random name in the folder that holds the storage (a second one, to the same address,
   * if the server asks for a DPoP nonce), and answers with a status class only.
   *
   * `storage` must be exactly a storage found from the WebID (`Identity.storages`), not a configured
   * root. The caller cannot choose the address, and `fetch` and the boundary gain nothing. Redirects
   * are refused, no sign-in, picker or browser is started, and it ends after 10 seconds, without
   * cutting off a token refresh, which finishes and is kept. Everything
   * that fails, including no session, an LWS session and a UMA server, is `"unknown"`; the promise
   * rejects only with an aborted `signal`'s reason. Interactive cores only; agents and test doubles
   * may omit it.
   */
  accessAboveStorage?(
    storage: string,
    options?: { signal?: AbortSignal | undefined },
  ): Promise<AboveStorage>;
}
