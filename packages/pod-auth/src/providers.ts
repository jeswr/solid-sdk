// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  CachingAuthorizationServerProvider,
  CachingClientProvider,
  CachingIssuerProvider,
  type ChallengeContext,
  type Identity as Claims,
  ClientCredentialsTokenProvider,
  ClientIdClientProvider,
  type CodeProvider,
  type ContextKey,
  CredentialBoundary,
  type CredentialRequest,
  type CredentialSource,
  contextKey,
  createBrowserCaches,
  DPoPTokenProvider,
  DynamicRegistrationClientProvider,
  type HttpOptions,
  interactionRequired,
  nonReactiveFetch,
  OidcIdTokenSource,
  OidcSession,
  oidcSessionKey,
  ReactiveFetchManager,
  type RefreshSessionRecord,
  SelfIssuedJwtSource,
  SessionFence,
  SolidUmaTokenProvider,
  sameIssuer,
  type TokenProvider,
  WebIdIssuerProvider,
  XASProvider,
} from "@jeswr/reactive-authentication";
import { createAgentSession, createCidSession } from "./agent-session.js";
import { boundProxy } from "./bound-proxy.js";
import { createBoundary } from "./boundary.js";
import { abortable } from "./documents.js";
import { ResourceGrantError } from "./grants.js";
import { injectedFetchFailure, isPublicRequest, viaSupplied } from "./injected-fetch.js";
import { protectStore, scopedStore } from "./kv.js";
import { createLwsProvider } from "./lws-provider.js";
import { namespaceFence } from "./namespace.js";
import { sameServer, secureUrl } from "./options.js";
import {
  type LoginOwnership,
  memoryStore,
  OwnershipChangedError,
  sessionStorage,
} from "./sessions.js";
import type {
  AboveStorage,
  CidSubject,
  GrantOwner,
  Identity,
  KvStore,
  LoginHint,
  PodAuthOptions,
} from "./types.js";

export type AgentPolicy = Pick<
  PodAuthOptions,
  "boundary" | "allowInsecureLoopback" | "clock" | "maxReplayBodyBytes"
> & {
  fetch?: typeof fetch;
  /** Opt-in Node agent persistence, configured only by the Node factories. */
  sessionStore?: KvStore;
  onSessionStoreError?: (error: unknown) => void;
};
export type AgentConfiguration =
  | { kind: "cid"; cid: CidSubject }
  | { kind: "client-credentials"; issuer: string; clientId: string; clientSecret: string };

/** A store or shared lookup may outlive the caller. Never publish its result after cancellation. */
async function agentWait<T>(pending: Promise<T>, signal: AbortSignal) {
  let onAbort!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
  });
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const result = Promise.race([pending, aborted]);
    if (signal.aborted) onAbort();
    const value = await result;
    signal.throwIfAborted();
    return value;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Node agent composition uses the same transport, boundary and generation fences as browser auth. */
export function createAgentProviders(
  policy: AgentPolicy,
  config: AgentConfiguration,
  hooks: { challenge(url: string): void; session(signal: AbortSignal): void },
) {
  const transport = policy.fetch ?? nonReactiveFetch();
  const http: HttpOptions = {
    allowInsecureRequests: policy.allowInsecureLoopback === true,
    fetch: (input, init) => {
      const request = new Request(input, init);
      secureUrl(request.url, policy.allowInsecureLoopback === true, "protocol endpoint");
      return transport(request);
    },
  };
  const boundary = createBoundary(policy, http);
  const fence = new SessionFence(`pod-auth-agent:${crypto.randomUUID()}`, { broadcast: false });
  let provider: TokenProvider;
  let prepare: (signal: AbortSignal) => Promise<void>;
  let identity: Omit<Identity, "storages">;
  // Without a session store neither is replaced: nothing is persisted and nothing can be restored.
  let restore = async (_signal: AbortSignal): Promise<boolean> => false;
  let save: (() => Promise<void>) | undefined;
  let stored = async (logout: () => Promise<void>): Promise<void> => await logout();
  if (config.kind === "cid") {
    const cid = { ...config.cid };
    const source = new SelfIssuedJwtSource({
      subject: cid.documentUrl,
      keyId: cid.keyId,
      privateKey: cid.privateKey!,
      algorithm: "ES256",
    });
    // Validate the published authentication method and prove possession before publishing an identity
    // or releasing a subject credential. Never fetch a remote JSON-LD context or follow redirects.
    let resolved: Promise<CryptoKey> | undefined;
    const resolveKey = async (signal: AbortSignal, resolutionSignal: AbortSignal) => {
      signal.throwIfAborted();
      // The shared lookup belongs to the session. A standalone restore owns its lookup.
      resolved ??= (async () => {
        const response = await http.fetch!(cid.documentUrl, {
          headers: { accept: "application/cid, application/ld+json" },
          credentials: "omit",
          redirect: "error",
          signal: resolutionSignal,
        });
        if (!response.ok || response.redirected) throw new Error("CID document resolution failed");
        const document = await response.json();
        resolutionSignal.throwIfAborted();
        const authentication: unknown[] = Array.isArray(document?.authentication)
          ? document.authentication
          : [];
        const methods: Record<string, unknown>[] = [
          ...(Array.isArray(document?.verificationMethod) ? document.verificationMethod : []),
          ...authentication,
        ].filter((method: Record<string, unknown> | null) => method?.id === cid.keyId);
        const method = methods[0];
        if (
          document?.id !== cid.documentUrl ||
          methods.length !== 1 ||
          method?.type !== "JsonWebKey" ||
          method.controller !== cid.documentUrl ||
          !(authentication.includes(cid.keyId) || authentication.includes(method)) ||
          !method.publicKeyJwk ||
          typeof method.publicKeyJwk !== "object" ||
          "d" in method.publicKeyJwk
        )
          throw new Error("CID authentication method could not be resolved");
        const publicKey = await crypto.subtle.importKey(
          "jwk",
          method.publicKeyJwk,
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["verify"],
        );
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const signature = await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          cid.privateKey!,
          challenge,
        );
        if (
          !(await crypto.subtle.verify(
            { name: "ECDSA", hash: "SHA-256" },
            publicKey,
            signature,
            challenge,
          ))
        )
          throw new Error("CID signing key does not match the published authentication method");
        resolutionSignal.throwIfAborted();
        return publicKey;
      })();
      // Handle failures even when all waiters leave; a late failure must not evict a newer session.
      const pending = resolved;
      pending.catch(() => {
        if (resolved === pending) resolved = undefined;
      });
      return await agentWait(pending, signal);
    };
    prepare = async (signal) => {
      await resolveKey(signal, fence.signal);
    };
    if (policy.sessionStore !== undefined) {
      const session = createCidSession(
        {
          store: policy.sessionStore,
          clock: policy.clock ?? Date.now,
          onError: policy.onSessionStoreError,
        },
        { ...cid, privateKey: cid.privateKey! },
      );
      stored = session.logout;
      save = session.save;
      restore = async (signal) => {
        if (!(await session.restore(() => resolveKey(signal, signal), signal))) return false;
        signal.throwIfAborted();
        hooks.session(signal);
        return true;
      };
    }
    provider = createLwsProvider(
      {
        id: source.id,
        fence,
        getCredential: async (request) => {
          await prepare(request.signal);
          const credential = await source.getCredential(request);
          request.signal.throwIfAborted();
          return credential;
        },
        forget: async () => {
          resolved = undefined;
        },
      },
      boundary,
      fence,
    );
    identity = {
      webId: null,
      issuer: cid.documentUrl,
      subject: cid.documentUrl,
      clientId: cid.documentUrl,
      protocol: "lws",
    };
  } else {
    const discovered = new CachingAuthorizationServerProvider(
      new XASProvider({ getIssuer: async () => new URL(config.issuer) }, http),
    );
    const as = {
      getAuthorizationServer: async (request: Request) => {
        const metadata = await discovered.getAuthorizationServer(request);
        if (
          metadata.dpop_signing_alg_values_supported !== undefined &&
          !metadata.dpop_signing_alg_values_supported.includes("ES256")
        )
          throw new Error("The issuer must support ES256 DPoP");
        return { ...metadata, dpop_signing_alg_values_supported: ["ES256"] };
      },
    };
    if (policy.sessionStore === undefined) {
      provider = new ClientCredentialsTokenProvider(as, config.clientId, config.clientSecret, {
        http,
        fence,
      });
    } else {
      const session = createAgentSession({
        store: policy.sessionStore,
        issuer: config.issuer,
        clientId: config.clientId,
        // Derives the key that seals the stored record; the secret itself is never stored.
        clientSecret: config.clientSecret,
        clock: policy.clock ?? Date.now,
        onError: policy.onSessionStoreError,
      });
      const namespace = crypto.randomUUID();
      // While a stored session is being restored no key exists for a grant, so the engine cannot
      // reach the token endpoint: a token it will not reuse fails the restore instead.
      let restoring = false;
      provider = new ClientCredentialsTokenProvider(as, config.clientId, config.clientSecret, {
        http,
        fence,
        namespace,
        tokenStore: session.tokenStore,
        generateDpopKey: async () => {
          if (restoring) throw new Error("No stored session");
          return await session.generateDpopKey();
        },
      });
      stored = session.logout;
      restore = async (signal) => {
        const generation = await fence.generation();
        signal.throwIfAborted();
        const token = await session.load(signal);
        if (token === null) return false;
        signal.throwIfAborted();
        restoring = true;
        try {
          // Discovery only. The engine's cache key names the issuer its metadata reports.
          const metadata = await as.getAuthorizationServer(
            new Request(boundary.roots()[0]!, { signal }),
          );
          signal.throwIfAborted();
          session.seed(
            await contextKey("client-credentials", [
              namespace,
              metadata.issuer,
              config.clientId,
              "webid",
            ]),
            generation,
            token,
          );
          await prepare(signal);
          hooks.session(signal);
          return true;
        } catch {
          // Transient failures keep the stored record; the engine removes one it found unusable.
          session.unseed();
          signal.throwIfAborted();
          return false;
        } finally {
          restoring = false;
        }
      };
    }
    prepare = async (signal) => {
      const root = boundary.roots()[0]!;
      await provider.upgrade(new Request(root, { signal }));
    };
    identity = {
      webId: null,
      issuer: config.issuer,
      subject: config.clientId,
      clientId: config.clientId,
      protocol: "solid-oidc",
    };
  }
  // From a login or restore until logout.
  let established = false;
  const observed: TokenProvider = {
    fence,
    // A publicly readable resource never answers 401, so without this the agent would be answered
    // as a stranger there, and told that it may only read. Its own storage only.
    ...(config.kind === "client-credentials" && {
      preempts: (request: Request) => established && boundary.allowsOwn(request.url),
      renewsEarly: true,
    }),
    matches: async (request, challenge) => {
      if (
        config.kind === "client-credentials" &&
        challenge?.challenges.some(
          (c) =>
            c.scheme === "uma" ||
            (c.scheme === "bearer" && ("resource_metadata" in c.params || "as_uri" in c.params)),
        )
      )
        return false;
      if (!(await provider.matches(request, challenge))) return false;
      hooks.challenge(request.url);
      return true;
    },
    // Agents never interact; a non-interactive option is forwarded unchanged.
    upgrade: async (request, challenge, upgradeOptions) => {
      const upgraded = await provider.upgrade(request, challenge, upgradeOptions);
      hooks.session(upgraded.signal);
      established = true;
      return upgraded;
    },
    invalidate: async (request, challenge) => await provider.invalidate!(request, challenge),
    forget: async () => await provider.forget!(),
  };
  const manager = new ReactiveFetchManager({
    ...(policy.maxReplayBodyBytes === undefined
      ? {}
      : { maxReplayBodyBytes: policy.maxReplayBodyBytes }),
    providers: [observed],
    boundary,
    fetch: transport,
    fence,
  });
  return {
    boundary,
    identity,
    manager,
    /** Establish the identity from a stored session without a grant; false when there is none. */
    restore: async (abort?: AbortSignal) => {
      const signal = abort === undefined ? fence.signal : AbortSignal.any([abort, fence.signal]);
      signal.throwIfAborted();
      const restored = await agentWait(restore(signal), signal);
      established ||= restored;
      return restored;
    },
    /** Logout; with a session store it also removes the stored record and reports a failed removal. */
    logout: () => {
      established = false;
      return stored(() => manager.logout());
    },
    login: async () => {
      const initial = fence.signal;
      const generation = await fence.generation();
      const signal = AbortSignal.any([initial, fence.signalFor(generation)]);
      await prepare(signal);
      if (save !== undefined) await fence.commit(generation, save, signal);
      hooks.session(signal);
      established = true;
    },
  };
}

/**
 * The session ended on this device, but its issuer has not confirmed revoking it yet. What is needed
 * to revoke it is kept; see `LogoutOptions.keepUnrevoked`.
 */
export class RevocationPendingError extends Error {
  /** `unlockRefused`: it was not asked, because the person declined to unlock the stored sign-in. */
  constructor(readonly unlockRefused = false) {
    super("Logout cleanup failed: revocation is still to be confirmed");
    this.name = "RevocationPendingError";
  }
}

export class AmbiguousIssuerError extends Error {
  constructor() {
    super("WebID lists several issuers; supply ui.chooseIssuer");
    this.name = "AmbiguousIssuerError";
  }
}

/**
 * Metadata documents for an issuer: Solid-OIDC's appended `/.well-known/openid-configuration`
 * and the RFC 8414 / OIDC forms that insert the well-known segment before the issuer's path.
 */
/**
 * The parseable URLs an authorization server's metadata advertises: every string `*_endpoint`
 * and `*_uri` member, plus every string value of `mtls_endpoint_aliases` (RFC 8705 §5), whose
 * members are the same credential endpoints served for mutual-TLS clients.
 */
function advertisedEndpoints(metadata: object): string[] {
  const aliases: unknown = (metadata as { mtls_endpoint_aliases?: unknown }).mtls_endpoint_aliases;
  return [
    ...Object.entries(metadata)
      .filter(([name]) => /(_endpoint|_uri)$/.test(name))
      .map(([, value]) => value as unknown),
    ...(typeof aliases === "object" && aliases !== null ? Object.values(aliases) : []),
  ].filter((value): value is string => typeof value === "string" && URL.canParse(value));
}

function discoveryUrls(issuer: string) {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/$/, "");
  return [
    `${url.origin}${path}/.well-known/openid-configuration`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
  ];
}

export function createProviders(
  options: PodAuthOptions,
  hooks: {
    challenge(url: string): void;
    session(
      request: Request,
      claims: Claims,
      protocol: "solid-oidc" | "lws",
      selected: LoginHint,
    ): Promise<void>;
  },
  lifetime: AbortSignal,
) {
  const transport = nonReactiveFetch();
  const insecure = options.allowInsecureLoopback === true;
  // Enforce loopback on EVERY protocol hop, even after discovery. Never broaden the engine's HTTP flag.
  const supplied = options.fetch;
  const http = {
    allowInsecureRequests: insecure,
    fetch: (input, init) => {
      const request = new Request(input, init);
      // The guard runs before, and independently of, whichever transport is chosen.
      secureUrl(request.url, insecure, "protocol endpoint");
      if (supplied === undefined || !isPublicRequest(request)) return transport(request);
      return viaSupplied(supplied, request);
    },
  } satisfies HttpOptions;
  const boundary = createBoundary(options, http);
  const native = options.nativeRedirect === true;
  const redirectUri = options.redirectUri;
  // Login only selects an account/context and upgrades in memory; this URL is never fetched.
  // A private-use callback has no resource origin. Use a dedicated HTTPS URL on the validated
  // Client ID Document's origin for native bootstrap contexts and DPoP proofs instead. This
  // synthetic URL grants no boundary root; the first verified storage inherits its session.
  const bootstrapUri = native
    ? new URL("/.well-known/pod-auth/native-bootstrap", options.clientId as string).href
    : redirectUri;
  // The redirect remains a configuration discriminator, never a native resource context.
  const metadataNamespace = JSON.stringify(["pod-auth", options.clientId, redirectUri]);
  const namespace =
    options.sessionScope === undefined
      ? metadataNamespace
      : JSON.stringify([metadataNamespace, options.sessionScope]);
  const browser =
    options.storage === undefined && typeof indexedDB !== "undefined"
      ? createBrowserCaches(namespace, { persistSessions: true, wrapFenceStore: protectStore })
      : undefined;
  const persistence = sessionStorage(
    options.storage?.sessions ?? browser?.sessions ?? memoryStore(),
    namespace,
    options,
  );
  const baseFence =
    options.storage === undefined
      ? (browser?.fence ?? new SessionFence(namespace, { broadcast: false }))
      : new SessionFence(namespace, {
          store: protectStore(
            scopedStore<number>(options.storage.sessions, "pod-auth:fence:" + namespace),
          ),
        });
  const fence = namespaceFence(baseFence, persistence.exclusive);
  const metadata = <T extends {}>(name: string, fallback?: KvStore<T>) => {
    const store =
      options.storage === undefined
        ? fallback
        : scopedStore<T>(options.storage.caches, metadataNamespace + ":" + name);
    return store === undefined ? undefined : protectStore(store);
  };
  let hint: LoginHint = {};
  let restoredContext: { selected: LoginHint; context: string } | undefined;
  // Login before storage discovery keys its grant to the bootstrap URL; that grant belongs to the
  // first verified storage root, the context login would have used had the roots been known.
  let loginContext: { selected: LoginHint; context: string; root: string } | undefined;
  let sessionRequest: Request | undefined;
  /** The URL whose context holds the account's session: login, restore or reactive sign-in. */
  let established = bootstrapUri;
  /** The session is a Solid-OIDC one, whose token the account's own storage takes directly. */
  let solidSession = false;
  const setSession = (request: Request | undefined, solid = false) => {
    sessionRequest = request;
    solidSession = solid && request !== undefined;
    established = request?.url ?? bootstrapUri;
  };
  const establishedUrl = () => established;
  const selections = new Map<string, Promise<LoginHint>>();
  const requestSelections = new WeakMap<Request, Promise<LoginHint>>();
  const selectionFor = (request: Request, selected = hint) => {
    let selection = requestSelections.get(request);
    if (selection === undefined) {
      selection = (async () => {
        const key = JSON.stringify([await boundary.contextKey(request), selected]);
        let pending = selections.get(key);
        if (pending === undefined) {
          pending = (async () =>
            selected.webId !== undefined || selected.issuer !== undefined
              ? selected
              : {
                  webId: secureUrl(await untilAborted(options.ui.getWebId()), insecure, "WebID")
                    .href,
                })();
          selections.set(key, pending);
          pending.catch(() => selections.delete(key));
        }
        return await pending;
      })();
      // Issuer discovery and the session lookup must retain one selection across later login hints.
      requestSelections.set(request, selection);
      // LWS bindings retain the original request; allow its picker to reopen after a failure.
      selection.catch(() => requestSelections.delete(request));
    }
    return selection;
  };
  const contextFor = async (request: Request, selected: LoginHint) => {
    const selection = JSON.stringify(selected);
    if (restoredContext !== undefined && selection === JSON.stringify(restoredContext.selected))
      return restoredContext.context;
    let key = await boundary.contextKey(request);
    // A consented grant uses the account's own Solid-OIDC session (the context login or restore
    // established), so opening a shared resource needs no second authorization. Its DPoP-bound
    // token is the one every storage already receives; UMA and LWS keep their own contexts.
    if (boundary.consented(key)) key = await boundary.contextKey(new Request(establishedUrl()));
    if (
      loginContext !== undefined &&
      selection === JSON.stringify(loginContext.selected) &&
      key === loginContext.root
    )
      return loginContext.context;
    return JSON.stringify([key, selected.webId ?? null, selected.issuer ?? null]);
  };
  /**
   * The selection a non-interactive upgrade passed its picker check with, keyed by the challenge
   * object. The engine re-wraps the request before resolving the account, but passes the challenge
   * through unchanged, so the account lookup for that upgrade never reads a later (possibly empty)
   * login hint and never opens or joins a WebID picker.
   */
  const pinnedSelections = new WeakMap<ChallengeContext, LoginHint>();
  const upgradeSelection = (request: Request, challenge?: ChallengeContext) =>
    selectionFor(request, (challenge && pinnedSelections.get(challenge)) ?? hint);
  const sessionContext: ContextKey = async (request, challenge) =>
    await contextFor(request, await upgradeSelection(request, challenge));
  // RPTs remain storage-scoped even when restore aliases every request to one OIDC session.
  // Retain the captured account selection so the shared-session read cannot adopt a later hint.
  const umaContext: ContextKey = async (request, challenge) =>
    JSON.stringify([
      await boundary.contextKey(request),
      await upgradeSelection(request, challenge),
    ]);
  const authorizationServers = new Map<string, CachingAuthorizationServerProvider>();
  // Each selection's issuer cache, keyed by credential context; read by non-interactive upgrades.
  const issuerCaches = new Map<string, KvStore<string>>();
  const asFor = (selected: LoginHint) => {
    const key = JSON.stringify(selected);
    let provider = authorizationServers.get(key);
    if (provider === undefined) {
      const webIdProvider = new WebIdIssuerProvider(
        async () => secureUrl(selected.webId!, insecure, "WebID"),
        http,
        async (issuers) => {
          let issuer: string;
          if (selected.issuer !== undefined) issuer = selected.issuer;
          else if (issuers.length === 1) issuer = issuers[0]!.href;
          else if (options.ui.chooseIssuer)
            issuer = await untilAborted(options.ui.chooseIssuer(issuers.map((i) => i.href)));
          else throw new AmbiguousIssuerError();
          const result = secureUrl(issuer, insecure, "issuer");
          if (!issuers.some((i) => i.href === result.href))
            throw new Error("Selected issuer is not listed by the WebID");
          return result;
        },
      );
      const context: ContextKey = async (request) => await contextFor(request, selected);
      const issuers = metadata("issuer", browser?.issuer) ?? memoryStore<string>();
      issuerCaches.set(key, issuers);
      const issuerProvider = new CachingIssuerProvider(
        // Explicit issuer selections must remain reusable when another storage context misses cache.
        selected.webId === undefined && selected.issuer !== undefined
          ? { getIssuer: async () => new URL(selected.issuer!) }
          : webIdProvider,
        issuers,
        context,
      );
      provider = new CachingAuthorizationServerProvider(
        new XASProvider(issuerProvider, http),
        metadata("as", browser?.authorizationServer),
        context,
      );
      authorizationServers.set(key, provider);
    }
    return provider;
  };
  /**
   * Refuses a non-interactive upgrade before any picker could open. Without a selected account,
   * `ui.getWebId` would run; a WebID selection without an issuer may need `ui.chooseIssuer` unless
   * this context's issuer is already cached. The engine itself refuses token interaction.
   */
  const assertNoPicker = async (request: Request, selected: LoginHint) => {
    if (selected.webId === undefined && selected.issuer === undefined)
      throw interactionRequired("pod-auth account selection");
    if (selected.issuer !== undefined) return;
    asFor(selected);
    const issuers = issuerCaches.get(JSON.stringify(selected))!;
    if ((await issuers.getItem(await contextFor(request, selected))) === null)
      throw interactionRequired("pod-auth issuer selection");
  };
  /**
   * Issuers by authorization endpoint (origin and path, as the engine builds the authorization URL
   * from it), from every authorization server metadata document a code flow uses. An endpoint that
   * two issuers advertise maps to null: it cannot be attributed to one of them.
   */
  const authorizationIssuers = new Map<string, string | null>();
  const endpointKey = (url: URL) => url.origin + url.pathname;
  const es256 = (as: RefreshSessionRecord["authorizationServer"]) => {
    if (typeof as.authorization_endpoint === "string" && URL.canParse(as.authorization_endpoint)) {
      const key = endpointKey(new URL(as.authorization_endpoint));
      const known = authorizationIssuers.get(key);
      authorizationIssuers.set(key, known === undefined || known === as.issuer ? as.issuer : null);
    }
    if (
      as.dpop_signing_alg_values_supported !== undefined &&
      !as.dpop_signing_alg_values_supported.includes("ES256")
    )
      throw new Error("The issuer must support ES256 DPoP");
    return { ...as, dpop_signing_alg_values_supported: ["ES256"] };
  };
  const asProvider = {
    getAuthorizationServer: async (
      request: Request,
      challenge?: ChallengeContext,
    ): Promise<RefreshSessionRecord["authorizationServer"]> => {
      const as = es256(
        await asFor(await upgradeSelection(request, challenge)).getAuthorizationServer(request),
      );
      // Tie a running interactive upgrade to the issuer its authorization will use.
      const entry = challenge && inFlightByChallenge.get(challenge);
      if (entry) entry.issuer = as.issuer;
      return as;
    },
  };
  // Client registrations can contain secrets and always stay in memory.
  const clientProvider = new CachingClientProvider(
    typeof options.clientId === "string"
      ? new ClientIdClientProvider(new URL(options.clientId), http)
      : new DynamicRegistrationClientProvider(http),
  );
  /** The running login's synthetic request, whose pointer write is that attempt's publication. */
  let loginRequest: Request | undefined;
  /** The running login's resolved account selection (after any WebID prompt). */
  let attemptSelection: LoginHint | undefined;
  /**
   * The selection a running interactive (reactive or LWS) upgrade resolved, possibly by asking
   * `ui.getWebId`, and the issuer it authorizes at once known, so that a `ui.getCode` context
   * names the account the user just chose (sst-b160). The engine hands `getCode` only the
   * authorization URL, so an authorization is tied to its upgrade by issuer (sst-f721).
   */
  type InFlight = { selection: LoginHint | undefined; issuer: string | undefined };
  const upgradesInFlight: InFlight[] = [];
  /** Each interactive Solid upgrade's entry, by the challenge object the engine passes through. */
  const inFlightByChallenge = new WeakMap<ChallengeContext, InFlight>();
  const inFlight = async <T>(entry: InFlight, work: () => Promise<T>): Promise<T> => {
    upgradesInFlight.push(entry);
    try {
      return await work();
    } finally {
      upgradesInFlight.splice(upgradesInFlight.indexOf(entry), 1);
    }
  };
  /**
   * The selection of the running upgrade that this authorization (by its issuer) belongs to.
   * Upgrades for other issuers never lend theirs. When upgrades with different selections run at
   * once for the same issuer (or an endpoint that cannot be attributed), the authorization cannot
   * be told apart from the URL alone, so it names no account rather than possibly the wrong one.
   */
  const upgradeSelectionFor = (issuer: string | null | undefined): LoginHint | undefined => {
    const candidates = upgradesInFlight.filter(
      (upgrade) =>
        upgrade.selection !== undefined &&
        (typeof issuer !== "string" || upgrade.issuer === undefined || upgrade.issuer === issuer),
    );
    const distinct = new Set(candidates.map(({ selection }) => selection?.webId ?? null));
    if (distinct.size > 1) return {};
    return candidates[0]?.selection;
  };
  /** Told when a running login hands an authorization code on to the token exchange. */
  let codeRedeemed: (() => void) | undefined;
  /** The running login's cancellation; UI hooks without a signal of their own are raced against it. */
  let loginSignal: AbortSignal | undefined;
  const untilAborted = <T>(work: Promise<T>): Promise<T> => {
    const signal = loginSignal;
    if (signal === undefined) return work;
    work.catch(() => undefined); // an abort wins; the hook's late outcome is dropped
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  };
  const codeProvider: CodeProvider = {
    getCode: async (url, signal) => {
      secureUrl(url.href, insecure, "authorization endpoint");
      // Context for the host to check the window against; never proof of who will sign in.
      const issuer = authorizationIssuers.get(endpointKey(url));
      const selection =
        (loginRequest === undefined ? upgradeSelectionFor(issuer) : attemptSelection) ?? hint;
      const value = await options.ui.getCode(url, signal, {
        issuer: issuer ?? null,
        webId: selection.webId ?? null,
        sessionScope: options.sessionScope ?? null,
      });
      signal.throwIfAborted();
      // Private-use schemes all have origin "null". Supplement the engine's origin/path check
      // with an exact callback base, including scheme and absence of authority. State, issuer,
      // fragment and code validation remain with the protocol engine.
      if (native && value.split("?", 1)[0] !== redirectUri)
        throw new Error("Authorization response did not arrive at the native redirect URI");
      // From here a grant may be stored even if the exchange then observes an abort.
      codeRedeemed?.();
      return {
        value,
        [Symbol.dispose]() {
          /* UI hook owns its popup/redirect cleanup. */
        },
      };
    },
  };
  const sessionOptions = {
    namespace,
    fence,
    http,
    context: sessionContext,
    scopes: ["openid", "webid"],
    serverQuirks: true,
    verifyWebId: true,
    sessionStore: persistence.sessions,
    preserveRefreshOnFailure: true,
    silentAfterRefreshFailure: true,
    silentFirst: false,
    sessionLock: persistence.lock,
    revocationSignal: lifetime,
  };
  const solidProvider = new DPoPTokenProvider(
    redirectUri,
    codeProvider,
    asProvider,
    clientProvider,
    persistence.credentials,
    sessionOptions,
  );
  // RFC 7009 belongs to the engine. A private copy and an isolated fence let forget()
  // revoke just this grant without superseding the newly published session.
  const revokeReplaced = async (record: RefreshSessionRecord) => {
    const sessions = memoryStore<RefreshSessionRecord>();
    await sessions.setItem("retired", record);
    const isolated = new SessionFence(crypto.randomUUID(), { broadcast: false });
    // A 401 can carry a WWW-Authenticate challenge that the engine checks before
    // parsing the body. Inspect a copy inside its revocation deadline. Headers alone
    // (including headers followed by a stalled body) never permit local deletion.
    let terminal = false;
    const session = new OidcSession(redirectUri, codeProvider, clientProvider, {
      namespace: isolated.namespace,
      fence: isolated,
      sessionStore: sessions,
      http: {
        ...http,
        fetch: async (input, init) => {
          const response = await http.fetch(input, init);
          if (
            (response.status === 400 || response.status === 401) &&
            /^application\/json\s*(?:;|$)/i.test(response.headers.get("content-type") ?? "")
          ) {
            const body = await response
              .clone()
              .json()
              .catch(() => null);
            const code = body?.error;
            terminal =
              code === "invalid_client" ||
              code === "invalid_grant" ||
              code === "unauthorized_client" ||
              // RFC 7009 section 2.2.1: the issuer never revokes this kind of token.
              code === "unsupported_token_type";
          }
          return response;
        },
      },
      serverQuirks: true,
      revocationSignal: lifetime,
    });
    try {
      await session.forget(["retired"]);
      return true;
    } catch (error) {
      if (!terminal) throw error;
      return false;
    }
  };
  // Interpose on the shared session read, so the exact ID token selected by UMA is checked before exchange.
  const umaSession = boundProxy(solidProvider.session, {
    get: async (...args: Parameters<typeof solidProvider.session.get>) => {
      const [url, selected] = JSON.parse(args[1]) as [string, LoginHint];
      args[1] = await contextFor(new Request(url), selected);
      const entry = await solidProvider.session.get(...args);
      // A non-interactive read without a session: the UMA provider reports InteractionRequiredError.
      // An interactive read always yields a session, so a missing one there stays a refusal.
      if (entry === undefined && args[4] === "never") return entry;
      if (entry?.identity === undefined)
        throw new Error("Authentication did not establish an identity");
      await hooks.session(
        new Request(url, { signal: fence.signalFor(entry.generation!) }),
        entry.identity,
        "solid-oidc",
        selected,
      );
      return entry;
    },
  });
  const umaProvider = new SolidUmaTokenProvider(
    redirectUri,
    codeProvider,
    asProvider,
    clientProvider,
    {
      ...sessionOptions,
      context: umaContext,
      http: boundary.exchangeHttp,
      session: umaSession,
      // Another learned storage's origin is not authority for this resource's UMA exchange.
      trustAuthorizationServer: boundary.trustUmaAuthorizationServer,
    },
  );
  const lwsContexts = new Map<
    string,
    { provider: TokenProvider; validate(signal: AbortSignal): Promise<void> }
  >();
  const lwsRequests = new WeakMap<Request, TokenProvider>();
  const lwsFor = async (request: Request) => {
    // Capture the selected Solid session before any awaits; another upgrade may select a new one.
    const target = sessionRequest ?? request;
    const selectedHint = hint;
    const key = JSON.stringify([namespace, await boundary.contextKey(target), selectedHint]);
    let binding = lwsContexts.get(key);
    if (binding === undefined) {
      let credentialContext:
        | { oidc: OidcIdTokenSource; selected: LoginHint; issuer: string }
        | undefined;
      const getOidc = async (signal: AbortSignal, interactive = true) => {
        if (credentialContext === undefined) {
          if (!interactive) await assertNoPicker(target, selectedHint);
          // Defer the picker until LWS has verified its challenge and authorization server.
          const selected = await selectionFor(target, selectedHint);
          const context = await contextFor(target, selected);
          const as = es256(
            await asFor(selected).getAuthorizationServer(new Request(target.url, { signal })),
          );
          const oidc = new OidcIdTokenSource(as, redirectUri, codeProvider, clientProvider, {
            ...sessionOptions,
            session: solidProvider.session,
            context,
          });
          credentialContext = { oidc, selected, issuer: as.issuer };
        }
        return credentialContext;
      };
      const validate = async (signal: AbortSignal) => {
        const { oidc, selected } = await getOidc(signal);
        const claims = await oidc.identity();
        if (claims === undefined) throw new Error("Authentication did not establish an identity");
        await hooks.session(new Request(target.url, { signal }), claims, "lws", selected);
        setSession(target);
      };
      const source: CredentialSource = {
        id: key,
        fence,
        getCredential: async (request: CredentialRequest) => {
          const interactive = request.interactive !== false;
          const { oidc, selected, issuer } = await getOidc(request.signal, interactive);
          // Record this context's selection for its authorization's getCode, as Solid upgrades do.
          const credential = await inFlight(
            { selection: interactive ? selected : undefined, issuer },
            () => oidc.getCredential(request),
          );
          // Validate the identity of this exact credential context before it leaves the source.
          await validate(request.signal);
          return credential;
        },
      };
      binding = {
        provider: createLwsProvider(source, boundary, fence),
        validate,
      };
      lwsContexts.set(key, binding);
    }
    return binding;
  };
  const lwsProvider: TokenProvider = {
    fence,
    matches: async (request, challenge) =>
      await (await lwsFor(request)).provider.matches(request, challenge),
    upgrade: async (request, challenge, upgradeOptions) => {
      const { provider, validate } = await lwsFor(request);
      const upgraded = await provider.upgrade(request, challenge, upgradeOptions);
      // Cached tokens also use their original credential context, never the latest sessionRequest.
      await validate(request.signal);
      lwsRequests.set(upgraded, provider);
      return upgraded;
    },
    invalidate: async (request, challenge) =>
      await lwsRequests.get(request)!.invalidate!(request, challenge),
    forget: async () => {
      await Promise.all([...lwsContexts.values()].map(({ provider }) => provider.forget!()));
      lwsContexts.clear();
    },
  };
  const observe = (
    provider: TokenProvider,
    protocol: "solid-oidc" | "lws",
    solid = false,
    announce = true,
  ): TokenProvider => ({
    fence,
    // On request, the account's own storage gets the credentials on the first attempt. A publicly readable
    // resource there (CSS makes every pod root one) never answers 401, so a reactive request would
    // be answered as a stranger's: the owner would see a read-only pod. Grants and extra origins
    // stay reactive, and an attempt without a usable session starts unauthenticated.
    ...(solid && announce && options.preemptive === true
      ? { preempts: (request: Request) => solidSession && boundary.allowsOwn(request.url) }
      : {}),
    matches: async (request, challenge) => {
      // The imported DPoP matcher is broad; LWS/UMA challenges belong to their own providers.
      if (
        solid &&
        challenge?.challenges.some(
          (c) =>
            c.scheme === "uma" ||
            (c.scheme === "bearer" && ("resource_metadata" in c.params || "as_uri" in c.params)),
        )
      )
        return false;
      if (!(await provider.matches(request, challenge))) return false;
      if (announce) hooks.challenge(request.url);
      return true;
    },
    upgrade: async (request, challenge, upgradeOptions) => {
      // Decided before any await: a grant revoked mid-upgrade is still not the account's session.
      const granted = !boundary.allowsOwn(request.url);
      // UMA performs its trust check before resolving the selected account or requesting credentials.
      const attemptHint = hint;
      const interactive = upgradeOptions?.interactive !== false;
      let attemptChallenge = challenge;
      if (!interactive) {
        // Reads caches only: no network, picker or credential use before UMA's trust check.
        await assertNoPicker(request, attemptHint);
        // Pin the checked selection for the rest of this upgrade: a concurrent login may reset the
        // hint to {} at any await below. A pre-emptive upgrade has no challenge, so it gets an empty
        // one (no challenges, no DPoP-Nonce: what the engine reads from an absent challenge).
        attemptChallenge ??= { response: new Response(null), challenges: [] };
        pinnedSelections.set(attemptChallenge, attemptHint);
      }
      const selected = solid ? await selectionFor(request, attemptHint) : undefined;
      // An interactive upgrade's authorization names the account it resolved (sst-b160). The
      // engine passes the challenge object through unchanged, so the authorization server lookup
      // can record this upgrade's issuer (sst-f721); a pre-emptive upgrade gets an empty challenge,
      // which the engine reads exactly as an absent one.
      const entry: InFlight = { selection: interactive ? selected : undefined, issuer: undefined };
      if (entry.selection !== undefined) {
        attemptChallenge ??= { response: new Response(null), challenges: [] };
        inFlightByChallenge.set(attemptChallenge, entry);
      }
      const upgraded = await inFlight(entry, () =>
        provider.upgrade(request, attemptChallenge, upgradeOptions),
      );
      if (solid && hint !== attemptHint)
        throw new Error("Login selection changed during authentication");
      const claims = await solidProvider.identity(request);
      if (claims === undefined) throw new Error("Authentication did not establish an identity");
      // A granted upgrade reports and remembers the established session, never the foreign URL.
      await hooks.session(
        granted ? new Request(establishedUrl(), { signal: request.signal }) : request,
        claims,
        protocol,
        selected ?? (await selectionFor(request, interactive ? hint : attemptHint)),
      );
      if (!granted) setSession(request, solid);
      return upgraded;
    },
    invalidate: async (request, challenge) => {
      // A grant's server cannot force the account's shared session to renew by rejecting it.
      if (!boundary.allowsOwn(request.url)) return;
      await provider.invalidate!(request, challenge);
    },
    forget: async () => await provider.forget!(),
  });
  const manager = new ReactiveFetchManager({
    ...(options.maxReplayBodyBytes === undefined
      ? {}
      : { maxReplayBodyBytes: options.maxReplayBodyBytes }),
    providers: [
      observe(solidProvider, "solid-oidc", true),
      observe(umaProvider, "solid-oidc"),
      {
        ...lwsProvider,
        matches: async (request, challenge) => {
          if (!(await lwsProvider.matches(request, challenge))) return false;
          hooks.challenge(request.url);
          return true;
        },
      },
    ],
    boundary,
    fetch: transport,
    fence,
  });
  return {
    manager,
    boundary,
    solidProvider,
    persistence,
    contextFor,
    fence,
    retireIfOwnedBy: async (expected: GrantOwner, retiring: () => void) =>
      await persistence.exclusive(async () => {
        const result = await persistence.retirement(expected);
        if (result.retired) {
          retiring();
          await logout();
        }
        return result;
      }),
    fetchFor: (origins: readonly string[], account: Identity, assertSession: () => void) => {
      const { target, selected, managerFor } = pinnedSession(account, assertSession);
      const resources = new CredentialBoundary(origins.map((origin) => `${origin}/`));
      const scoped = managerFor(resources, transport, true);
      return async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body;
        const request = new Request(input, init);
        const replay = body instanceof Blob ? { body } : undefined;
        // Keep normal pod routing, but never interactively: a pinned handle is background work
        // and must not open a picker or an authorization for a context without a session; it
        // returns the challenged 401 instead. Auxiliary servers refuse every redirect, including
        // before a 401, so application-supplied headers such as Installation-Proof cannot cross
        // origins either.
        if (!resources.allows(request.url))
          return await manager.client.fetch(request, replay, { interactive: false });
        const metadata = await asFor(selected).getAuthorizationServer(
          new Request(target.url, { signal: request.signal }),
        );
        assertSession();
        const destination = new URL(request.url);
        // The issuer's servers are protocol-only, even when an application admits their origin:
        // refuse the whole server of the issuer and of every advertised endpoint, since a server
        // may route other spellings of an endpoint path (`/token/`, `/%74oken`, `/token;x`) to it.
        // Compare hosts without a DNS trailing dot: "issuer.example." is the same server.
        if (
          [metadata.issuer, ...advertisedEndpoints(metadata)].some(
            (endpoint) =>
              typeof endpoint === "string" &&
              URL.canParse(endpoint) &&
              sameServer(new URL(endpoint), destination),
          )
        )
          throw new Error("OIDC credential endpoints cannot be extra resources");
        return await scoped.fetch(
          new Request(request, { redirect: "error", credentials: "omit" }),
          replay,
        );
      };
    },
    /**
     * What the pinned account gets for a name that does not exist in the folder above `root`, one
     * of its verified storages. The boundary picks the address and this request alone may carry
     * credentials there: HEAD, no redirects, no sign-in or picker, Solid-OIDC only.
     *
     * Only a 403 to a request that carried the account's token says "closed". The first attempt
     * goes out without credentials and must have been challenged (401) for a token to be attached,
     * so the server told the two apart. A 401 never counts: a dropped, expired or refused token
     * gives one too. Community Solid Server answers 403 to an agent without access, 401 to a
     * request without credentials and 400 to a token it does not accept.
     */
    accessAbove: async (
      root: string,
      account: Identity,
      assertSession: () => void,
      signal: AbortSignal,
    ): Promise<AboveStorage> => {
      const url = boundary.aboveStorage(root);
      if (url === "none") return "none";
      if (url === undefined) return "unknown";
      const { target, selected, managerFor } = pinnedSession(account, assertSession);
      await assertNoPicker(target, selected);
      let credentialed = false;
      const manager = managerFor(
        new CredentialBoundary([url], { allowInsecureHttp: insecure }),
        (input, init) => {
          credentialed = new Request(input, init).headers.has("authorization");
          return transport(input, init);
        },
        // A folder above the pod cannot make the account's session renew by refusing its token.
        false,
      );
      const response = await manager.client.fetch(
        new Request(url, {
          method: "HEAD",
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          signal,
        }),
        undefined,
        { interactive: false },
      );
      if (response.status === 403 && credentialed) return "closed";
      return response.ok || response.status === 404 ? "open" : "unknown";
    },
    /**
     * Checks and records a consented resource grant for the signed-in account. The issuer's
     * metadata names the endpoints a grant may not contain. `current` is checked synchronously
     * just before the grant is recorded, after every await.
     */
    grant: async (
      url: string,
      issuer: string,
      signal: AbortSignal,
      created: () => number,
      current: () => boolean,
      exact: boolean,
    ) => {
      const started = boundary.generation();
      const generation = fence.signal;
      // Refuse malformed, origin-wide and own-storage grants before any network access.
      boundary.grantRoot(url);
      const as = await asProvider.getAuthorizationServer(
        new Request(establishedUrl(), {
          signal: AbortSignal.any([signal, lifetime, generation]),
        }),
      );
      signal.throwIfAborted();
      lifetime.throwIfAborted();
      if (!current()) throw new ResourceGrantError("signed-out");
      const endpoints = advertisedEndpoints(as);
      return boundary.consent(
        url,
        created(),
        { issuer, endpoints: [as.issuer, ...discoveryUrls(issuer), ...endpoints] },
        started,
        generation,
        exact,
      );
    },
    restore: async (account: import("./sessions.js").ActiveAccount, signal: AbortSignal) => {
      const selected = { ...account.selected, issuer: account.issuer };
      // Pin discovery to the remembered issuer while retaining the original credential key.
      restoredContext = { selected, context: account.context };
      loginContext = undefined;
      hint = selected;
      selections.clear();
      const generation = await fence.generation();
      const request = new Request(account.requestUrl, {
        signal: AbortSignal.any([signal, fence.signalFor(generation)]),
      });
      const claims = await persistence.reading(
        request.signal,
        async () => await solidProvider.restore(request),
      );
      if (claims === undefined) return undefined;
      if (claims.webId !== account.webId || !sameIssuer(claims.issuer, account.issuer)) {
        // The stored grant contradicts the pointer: sign out, revoking every catalogued grant.
        await persistence.exclusive(logout);
        throw new Error("Restored identity does not match the remembered account");
      }
      await hooks.session(request, claims, "solid-oidc", selected);
      setSession(request, true);
      return claims;
    },
    logout: async (keepUnrevoked: boolean) =>
      await persistence.exclusive(
        keepUnrevoked ? async () => await persistence.raw(purgeRevoked) : logout,
      ),
    unlock: persistence.unlock,
    /** Whether a pointer write is the running login's own publication (or no login is running). */
    publishing: (request: Request) => loginRequest === undefined || loginRequest === request,
    /**
     * Rejects an authenticated identity. During a login attempt only that attempt's new grants are
     * removed, restoring what they displaced; other contexts' grants, the owner and the pointer stay.
     * Outside an attempt (a later upgrade authenticated someone else) it signs out as `logout` does,
     * revoking every catalogued grant before clearing them, the owner and the pointer.
     */
    reject: async () => {
      if (!persistence.attempting()) return await persistence.exclusive(logout);
      boundary.clear();
      await persistence.discard();
    },
    /**
     * `granted` runs once a grant may exist (an authorization code went to the token exchange, or the
     * upgrade completed), so an abandoned login knows it must discard one. `ownership` is checked under
     * the namespace mutation lock before authorization and again before each publication.
     */
    login: async (
      value: LoginHint,
      signal: AbortSignal,
      granted: () => void = () => {},
      ownership: LoginOwnership = {},
    ) => {
      let obtained = false;
      const grant = () => {
        obtained = true;
        granted();
      };
      codeRedeemed = grant;
      loginSignal = signal;
      try {
        await persistence.exclusive(async () => await persistence.begin(ownership));
        await loginAttempt(value, signal, grant, ownership.reauthorize !== undefined);
        await persistence.retireReplaced(revokeReplaced);
      } catch (error) {
        // A host refusal or a failed native publication after the grant arrived fails the login
        // with no pointer written: discard only this attempt's new grant rather than orphan it. A
        // storage failure while discarding propagates, as storage failures do everywhere else.
        if (
          obtained &&
          !signal.aborted &&
          (options.refreshTokens !== undefined || injectedFetchFailure(error) !== undefined)
        ) {
          boundary.clear();
          await persistence.discard();
        }
        // Nothing was granted, or the rejected grant was discarded: forget the attempt's account choice.
        if ((signal.aborted && !obtained) || error instanceof OwnershipChangedError) {
          hint = {};
          selections.clear();
          boundary.clear();
        }
        throw error;
      } finally {
        // Logins are serialized by the caller, so this attempt owns both hooks until it ends.
        persistence.end();
        loginRequest = undefined;
        attemptSelection = undefined;
        codeRedeemed = undefined;
        loginSignal = undefined;
      }
    },
  };
  /**
   * The established Solid-OIDC session, pinned to `account`: its managers use cached and refreshed
   * credentials only, never a sign-in, and stop once `assertSession` throws.
   */
  function pinnedSession(account: Identity, assertSession: () => void) {
    if (account.protocol !== "solid-oidc" || account.webId === null || sessionRequest === undefined)
      throw new Error("Extra resource origins require a Solid-OIDC account");
    const target = sessionRequest;
    const selected = { ...hint };
    const context = contextFor(target, selected);
    const provider = new DPoPTokenProvider(
      redirectUri,
      {
        getCode: async () => {
          throw new Error("Account session is unavailable");
        },
      },
      {
        getAuthorizationServer: async (request) =>
          es256(
            await asFor(selected).getAuthorizationServer(
              new Request(target.url, { signal: request.signal }),
            ),
          ),
      },
      clientProvider,
      // Share the normal provider's grant cache and its ownership checks.
      persistence.credentials,
      { ...sessionOptions, context: async () => await context, silentAfterRefreshFailure: false },
    );
    const assertIdentity = async (request: Request) => {
      const identity = await provider.identity(request);
      assertSession();
      if (
        identity?.webId !== account.webId ||
        identity.issuer !== account.issuer ||
        identity.subject !== account.subject ||
        (identity.clientId ?? null) !== account.clientId
      )
        throw new Error("Account session is unavailable");
    };
    /** The provider's own upgraded request, which `invalidate` knows it by. */
    const signedBy = new WeakMap<Request, Request>();
    /** `renew`: whether a 401 to its token makes the session renew it and try once more. */
    const managerFor = (
      resources: CredentialBoundary,
      send: typeof globalThis.fetch,
      renew: boolean,
    ) =>
      new ReactiveFetchManager({
        ...(options.maxReplayBodyBytes === undefined
          ? {}
          : { maxReplayBodyBytes: options.maxReplayBodyBytes }),
        boundary: resources,
        fetch: send,
        fence,
        providers: [
          {
            fence,
            // Reuse the normal Solid-only matcher (including exchange rejection), but without the
            // application `challenge` event: these addresses are not pods, and listeners written
            // for pod challenges (session UI, storage learning) must not see them.
            matches: observe(provider, "solid-oidc", true, false).matches,
            upgrade: async (request, challenge) => {
              assertSession();
              // Only the end of the session or of this instance may cancel a refresh. If the
              // request's own signal cut one off after the issuer rotated the refresh token, the
              // new token would be lost and the next refresh would end the session. An aborted
              // request stops waiting at once; the refresh then finishes and is kept without it.
              const session = AbortSignal.any([lifetime, fence.signal]);
              // Inspect claims without starting a flow, then recheck after any refresh.
              await assertIdentity(request);
              const signed = await abortable(request.signal, () =>
                provider.upgrade(new Request(request, { signal: session }), challenge),
              );
              await assertIdentity(request);
              const upgraded = new Request(signed, { signal: request.signal });
              signedBy.set(upgraded, signed);
              return upgraded;
            },
            ...(renew
              ? {
                  invalidate: async (request: Request) =>
                    await provider.invalidate(signedBy.get(request)!),
                }
              : {}),
            assertAllowed: assertSession,
          },
        ],
      });
    return { target, selected, managerFor };
  }
  /** Revocation and cleanup read every stored credential, including one a reauthorization bypasses. */
  async function logout() {
    await persistence.raw(purge);
  }
  /** Logout that deletes only what the issuer revoked, and parks the rest for another try. */
  async function purgeRevoked() {
    lifetime.throwIfAborted();
    boundary.clear();
    // Unless every credential is parked first, the engine's own cleanup below would delete them.
    await fence.supersede(persistence.park);
    const failures: unknown[] = [];
    let pending: Awaited<ReturnType<typeof persistence.revokeParked>> = false;
    try {
      pending = await persistence.revokeParked(revokeReplaced);
    } catch (error) {
      failures.push(error);
    }
    // Disposed meanwhile: what is parked stays, and the caller learns why it was not revoked.
    lifetime.throwIfAborted();
    try {
      await manager.logout();
    } catch (error) {
      failures.push(error);
    }
    reset();
    if (failures.length > 0) throw new AggregateError(failures, "Logout cleanup failed");
    if (pending) throw new RevocationPendingError(pending === "locked");
  }
  async function purge() {
    lifetime.throwIfAborted();
    boundary.clear();
    const failures: unknown[] = [];
    // Load the catalog without redeeming a token, so a fresh instance can revoke and purge too.
    try {
      await solidProvider.session.forget(persistence.keys);
    } catch (error) {
      failures.push(error);
    }
    lifetime.throwIfAborted();
    try {
      await manager.logout();
    } catch (error) {
      failures.push(error);
    }
    try {
      await fence.supersede(persistence.clear);
    } catch (error) {
      failures.push(error);
    }
    reset();
    if (failures.length > 0) throw new AggregateError(failures, "Logout cleanup failed");
  }
  function reset() {
    hint = {};
    restoredContext = undefined;
    loginContext = undefined;
    setSession(undefined);
    selections.clear();
    authorizationServers.clear();
    issuerCaches.clear();
  }
  async function loginAttempt(
    value: LoginHint,
    signal: AbortSignal,
    granted: () => void,
    reauthorizing: boolean,
  ) {
    restoredContext = undefined;
    loginContext = undefined;
    hint = value;
    selections.clear();
    // A synthetic upgrade obtains a session without sending credentials to a login hint's URL.
    const generation = await fence.generation();
    // Only a login made before any root was known is keyed to the bootstrap URL.
    const bootstrap = boundary.roots().length === 0;
    const request = new Request(boundary.roots()[0] ?? bootstrapUri, {
      signal: AbortSignal.any([signal, fence.signalFor(generation)]),
    });
    request.signal.throwIfAborted();
    loginRequest = request;
    const selected = await selectionFor(request);
    attemptSelection = selected;
    const context = await contextFor(request, selected);
    if (reauthorizing) {
      // Bypass only this context's stored credential, keyed exactly as the engine's OidcSession keys it.
      // Other contexts still refresh normally.
      const as = await asProvider.getAuthorizationServer(request);
      const key = await oidcSessionKey(redirectUri, sessionOptions, as.issuer, context);
      await persistence.retryRetirement(key, revokeReplaced);
      persistence.bypass(key);
    }
    await solidProvider.upgrade(request);
    granted();
    const claims = await solidProvider.identity(request);
    if (claims === undefined) throw new Error("Login did not establish an identity");
    await hooks.session(request, claims, "solid-oidc", selected);
    // hooks.session loaded the verified roots; only the first inherits the login grant.
    const root = boundary.roots()[0];
    if (bootstrap && root !== undefined)
      loginContext = { selected, context, root: await boundary.contextKey(new Request(root)) };
    // Later requests keep the account login selected instead of asking for a WebID again.
    hint = selected;
    setSession(request, true);
  }
}
