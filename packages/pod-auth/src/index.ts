// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type Identity as Claims, sameIssuer } from "@jeswr/reactive-authentication";
import { createAgentAuth } from "./agent.js";
import { storageDiscoveryOf } from "./boundary.js";
import { abortable } from "./documents.js";
import { ResourceGrantError } from "./grants.js";
import {
  InjectedFetchError,
  InvalidInjectedResponseError,
  injectedFetchFailure,
} from "./injected-fetch.js";
import { StorageFailure, UnlockRefusedError } from "./kv.js";
import { accountMatches, extraResourceOrigins, secureUrl, validateOptions } from "./options.js";
import { AmbiguousIssuerError, createProviders, RevocationPendingError } from "./providers.js";
import { decideSilentRestore } from "./session-restore.js";
import { type LoginOwnership, OwnershipChangedError } from "./sessions.js";
import type {
  AuthEvent,
  AuthEventType,
  GrantOwner,
  GrantRetirementResult,
  Identity,
  LoginHint,
  LoginOptions,
  PodAuth,
  PodAuthOptions,
} from "./types.js";

export {
  InteractionRequiredError,
  IssuerNotAuthorizedError,
  ProviderNotIdentifiedError,
  ReplayBodyTooLargeError,
  UnboundTokenError,
} from "@jeswr/reactive-authentication";
export type { ResourceGrant, ResourceGrantRefusal } from "./grants.js";
export { ResourceGrantError, withinResourceGrants } from "./grants.js";
export type {
  AboveStorage,
  AuthEvent,
  AuthEventType,
  AuthorizationRequestContext,
  CidSubject,
  FetchAccount,
  FetchForOptions,
  GrantOwner,
  GrantResourceOptions,
  GrantRetirementResult,
  Identity,
  KvStore,
  LoginHint,
  LoginOptions,
  LogoutOptions,
  PodAuth,
  PodAuthOptions,
  RefreshTokenGrant,
  RefreshTokenReadOptions,
  RefreshTokenStore,
  StorageDiscovery,
} from "./types.js";
export {
  AmbiguousIssuerError,
  InjectedFetchError,
  InvalidInjectedResponseError,
  OwnershipChangedError,
  RevocationPendingError,
  UnlockRefusedError,
};

/** How long {@link PodAuth.accessAboveStorage} waits for its answer. */
const ABOVE_STORAGE_TIMEOUT_MS = 10_000;

/** Snapshots and validates a login's observed ownership before any await. */
function loginOwnership(options: LoginOptions | undefined, selected: LoginHint): LoginOwnership {
  const expected = options?.expectRemembered;
  if (
    expected !== undefined &&
    (!Array.isArray(expected) ||
      expected.length > 1 ||
      expected.some(
        (account) => typeof account?.webId !== "string" || typeof account.issuer !== "string",
      ))
  )
    throw new TypeError("expectRemembered must be a remembered() result");
  if (options?.reauthorize === true && selected.webId === undefined)
    throw new TypeError("Reauthorization requires a WebID hint");
  return {
    ...(expected === undefined
      ? {}
      : {
          expectRemembered: expected.map((account) => ({
            webId: account.webId,
            issuer: account.issuer,
          })),
        }),
    ...(options?.reauthorize === true ? { reauthorize: selected.webId! } : {}),
  };
}

export function createPodAuth(options: PodAuthOptions): PodAuth {
  validateOptions(options);
  if (options.lws !== undefined && options.lws.subject !== "oidc-id-token")
    return createAgentAuth(options, { kind: "cid", cid: { ...options.lws.subject.cid } });
  const lifetime = new AbortController();
  let current: Identity | null = null;
  let durableSession = false;
  let expired = false;
  let expiring: Promise<void> | undefined;
  /** One shared restore; it is cancelled only when every waiter has cancelled (or the instance is disposed). */
  interface SharedRestore {
    promise: Promise<Identity | null>;
    controller: AbortController;
    waiters: number;
    uncancellable: boolean;
  }
  let restoring: SharedRestore | undefined;
  let loggingOut: Promise<void> | undefined;
  let retiring = false;
  let epoch = 0;
  let mode: "login" | "restore" = "login";
  let pending: { key: string; promise: Promise<Identity>; cancellable: boolean } | undefined;
  const listeners = new Map<AuthEventType, Set<(event: AuthEvent) => void>>();
  const snapshot = () =>
    current === null ? null : { ...current, storages: [...current.storages] };
  const emit = (type: AuthEventType, url?: string) => {
    for (const handler of [...(listeners.get(type) ?? [])]) {
      try {
        handler({
          type,
          identity: snapshot(),
          timestamp: (options.clock ?? Date.now)(),
          ...(url === undefined ? {} : { url }),
          ...(type === "grants" ? { grants: providers.boundary.grants() } : {}),
        });
      } catch {
        /* Observers cannot interrupt credential policy or other observers. */
      }
    }
  };
  const session = async (
    request: Request,
    claims: Claims,
    protocol: Identity["protocol"],
    expected: LoginHint,
  ) => {
    lifetime.signal.throwIfAborted();
    if (loggingOut !== undefined || retiring) throw new Error("Logout is in progress");
    const started = epoch;
    if (await checkExpiry(started)) throw new Error("Session expired");
    if (started !== epoch) throw new Error("Session changed during authentication");
    if (
      (expected.webId !== undefined && expected.webId !== claims.webId) ||
      (expected.issuer !== undefined && !sameIssuer(expected.issuer, claims.issuer)) ||
      (current !== null &&
        (claims.issuer !== current.issuer ||
          claims.subject !== current.subject ||
          (claims.webId ?? null) !== current.webId))
    ) {
      current = null;
      await providers.reject();
      throw new Error("Authenticated identity does not match the selected account");
    }
    const generation = await providers.fence.generation();
    const context = await providers.contextFor(request, expected);
    await providers.boundary.learn(claims.webId, request.signal, providers.fence.signal);
    request.signal.throwIfAborted();
    const webId = claims.webId;
    if (webId !== undefined) {
      const account = {
        webId,
        issuer: claims.issuer,
        selected: expected,
        requestUrl: request.url,
        context,
      };
      const publishing = providers.publishing(request);
      await providers.persistence.withPublicationLock(publishing, request.signal, () =>
        providers.fence.commit(
          generation,
          () => providers.persistence.remember(account, publishing),
          request.signal,
        ),
      );
      if (current === null) durableSession = await providers.persistence.present(account);
    }
    if (started !== epoch) throw new Error("Session changed during authentication");
    // A cancelled restore or login publishes no identity and emits no event.
    request.signal.throwIfAborted();
    const first = current === null;
    observedFence = providers.fence.signal;
    current = {
      grantId: providers.persistence.grantFor(claims),
      webId: claims.webId ?? null,
      issuer: claims.issuer,
      subject: claims.subject,
      clientId: claims.clientId ?? null,
      protocol,
      storages: providers.boundary.storages(),
      ...storageDiscoveryOf(providers.boundary),
    };
    expired = false;
    if (first) emit(mode);
  };
  const providers = createProviders(
    options,
    {
      challenge: (url) => emit("challenge", url),
      session,
    },
    lifetime.signal,
  );
  let observedFence = providers.fence.signal;
  providers.boundary.onGrants(() => emit("grants"));
  /**
   * Ends a session an abandoned login may hold. A logout since the attempt began already superseded the
   * fence, so the attempt cannot commit, and a second purge could remove another tab's newer session.
   * A logout failure (such as failed revocation) leaves local state cleared; the caller sees the abort.
   */
  const discard = async (started: number) => {
    if (started !== epoch) return;
    await api.logout().catch(() => undefined);
  };
  const readIdentity = async () => {
    const started = epoch;
    await providers.fence.generation();
    if (providers.fence.signal !== observedFence) {
      observedFence = providers.fence.signal;
      current = null;
    }
    return started === epoch ? snapshot() : null;
  };
  const expire = async () => {
    expired = true;
    ++epoch;
    current = null;
    durableSession = false;
    providers.boundary.clear();
    // Cancel cached upgrades now; explicit login waits for this generation change to finish.
    const invalidation = providers.fence.supersede().then(() => {
      expiring = undefined;
    });
    expiring = invalidation;
    emit("expired");
    await invalidation;
  };
  const checkExpiry = async (started: number) => {
    if (expired && !pending) return true;
    const identity = current;
    const unchanged = () =>
      started === epoch &&
      current === identity &&
      !pending &&
      !restoring &&
      !loggingOut &&
      !retiring;
    if (identity === null || !durableSession || !unchanged()) return false;
    const account = await providers.persistence.active();
    const present =
      account !== null &&
      (await providers.persistence.present({
        ...account,
        webId: identity.webId!,
        issuer: identity.issuer,
      }));
    if (!unchanged()) return false;
    if (!present) {
      await expire();
      return true;
    }
    return false;
  };
  /** Whether a request starts inside a grant and outside own storage, following redirects. */
  const confined = (input: RequestInfo | URL, init?: RequestInit) => {
    const mode = init?.redirect ?? (input instanceof Request ? input.redirect : "follow");
    if (mode !== "follow") return false;
    try {
      // A body-free Request resolves the URL exactly as the engine will, without reading a body.
      return providers.boundary.confined(
        new Request(input instanceof Request ? input.url : input).url,
      );
    } catch {
      return false;
    }
  };
  const fetchWithExpiry =
    (fetch: typeof globalThis.fetch): typeof globalThis.fetch =>
    async (input, init) => {
      lifetime.signal.throwIfAborted();
      if (expired) throw new Error("Session expired");
      const started = epoch;
      if (await checkExpiry(started)) throw new Error("Session expired");
      if (started !== epoch) throw new Error("Session changed during authentication");
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      try {
        const response = await fetch(input, {
          ...init,
          // A request into a grant never follows a redirect, natively or after a 401, so a grant's
          // server cannot steer it (with the account's credentials) into the user's own storage.
          ...(confined(input, init) ? { redirect: "error" as const } : {}),
          signal: AbortSignal.any([lifetime.signal, ...(signal == null ? [] : [signal])]),
        });
        if (response.status === 401) await checkExpiry(started);
        return response;
      } catch (error) {
        await checkExpiry(started);
        throw error;
      }
    };
  const api: PodAuth = {
    fetch: fetchWithExpiry(providers.manager.fetch),
    // Same expiry checks as fetch; providers use cached and refreshed credentials only.
    nonInteractiveFetch: fetchWithExpiry((input, init) =>
      providers.manager.client.fetch(input, init, { interactive: false }),
    ),
    fetchFor: (account, fetchOptions) => {
      const origins = extraResourceOrigins(fetchOptions);
      if (!accountMatches(account, current)) throw new Error("Account session is unavailable");
      const selected = snapshot()!;
      const started = epoch;
      const sessionSignal = providers.fence.signal;
      const assertSession = () => {
        if (
          started !== epoch ||
          !accountMatches(selected, current) ||
          (origins.length > 0 && current?.protocol !== "solid-oidc")
        )
          throw new Error("Account session is unavailable");
        sessionSignal.throwIfAborted();
      };
      const scoped = origins.length
        ? providers.fetchFor(origins, selected, assertSession)
        : providers.manager.fetch;
      const fetchScoped = fetchWithExpiry((input, init) => {
        assertSession();
        return scoped(input, init);
      });
      return async (input, init) => {
        const body = init?.body;
        const request = new Request(input, init);
        // Durable generation reads detect another realm's logout even before its broadcast arrives.
        await readIdentity();
        assertSession();
        return await fetchScoped(
          new Request(request, { signal: AbortSignal.any([request.signal, sessionSignal]) }),
          body instanceof Blob ? { body } : undefined,
        );
      };
    },
    identity: readIdentity,
    remembered: async () => {
      const account = await providers.persistence.active();
      return account === null ? [] : [{ webId: account.webId, issuer: account.issuer }];
    },
    restore: (restoreOptions) => {
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason);
      const abort = restoreOptions?.signal;
      if (abort?.aborted) return Promise.reject(abort.reason);
      if (loggingOut || retiring || pending)
        return Promise.reject(new Error("Authentication is in progress"));
      // Each caller's signal cancels only its own wait; the shared work stops once nobody waits.
      const join = (shared: SharedRestore): Promise<Identity | null> => {
        if (abort === undefined) {
          shared.uncancellable = true;
          return shared.promise;
        }
        shared.waiters++;
        return new Promise<Identity | null>((resolve, reject) => {
          const onAbort = () => {
            reject(abort.reason);
            if (--shared.waiters === 0 && !shared.uncancellable)
              shared.controller.abort(abort.reason);
          };
          abort.addEventListener("abort", onAbort, { once: true });
          shared.promise.then(
            (value) => {
              abort.removeEventListener("abort", onAbort);
              resolve(value);
            },
            (error: unknown) => {
              abort.removeEventListener("abort", onAbort);
              reject(error);
            },
          );
        });
      };
      if (restoring !== undefined && !restoring.controller.signal.aborted) return join(restoring);
      if (expired) return Promise.resolve(null);
      const started = ++epoch;
      const controller = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, controller.signal]);
      let failure: unknown;
      const promise = (async () => {
        mode = "restore";
        const existing = await readIdentity();
        if (started !== epoch) return null;
        signal.throwIfAborted();
        if (existing !== null) return existing;
        const account = await providers.persistence.active();
        if (started !== epoch) return null;
        signal.throwIfAborted();
        const decision = await decideSilentRestore({
          lastActiveWebId: account?.webId,
          remembered: account === null ? [] : [account],
          restoreIssuer: async () => {
            try {
              const claims = await providers.restore(account!, signal);
              return claims?.webId === undefined ? undefined : { webId: claims.webId };
            } catch (error) {
              // Transport/protocol failures are fail-closed; storage errors still propagate below.
              failure = error;
              return undefined;
            }
          },
        });
        if (started !== epoch) return null;
        signal.throwIfAborted();
        if (decision.outcome === "restored") return snapshot();
        current = null;
        // A missing credential (invalid_grant or unusable key) drops its pointer. Transient failures keep it.
        let present = true;
        if (account !== null) {
          present = await providers.persistence.present(account);
          signal.throwIfAborted();
          if (!present) {
            await providers.persistence.forgetPointer();
            signal.throwIfAborted();
            if (started === epoch) await expire();
          }
        }
        if (failure instanceof StorageFailure) throw failure.cause;
        // A refusal by the supplied transport is not a verdict on the session, which stays stored so
        // the host can allow the origin and restore again. When the session was dropped for another
        // reason (a dead grant), that outcome is reported as it always was: null, never a refusal.
        const refusal = injectedFetchFailure(failure);
        if (refusal !== undefined && present) throw refusal;
        return null;
      })().finally(() => {
        if (restoring === shared) {
          restoring = undefined;
          mode = "login";
        }
      });
      // Waiters observe the outcome; a restore cancelled after its last waiter left has no observer.
      promise.catch(() => {});
      const shared: SharedRestore = { promise, controller, waiters: 0, uncancellable: false };
      restoring = shared;
      return join(shared);
    },
    unlock: async () => {
      lifetime.signal.throwIfAborted();
      await providers.unlock();
    },
    logout: (logoutOptions) => {
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason);
      if (logoutOptions?.scope === "session" && options.sessionScope === undefined)
        return Promise.reject(new Error("Session-only logout requires sessionScope"));
      if (loggingOut) return loggingOut;
      ++epoch;
      current = null;
      durableSession = false;
      providers.boundary.clear();
      const promise = providers.logout(logoutOptions?.keepUnrevoked === true).finally(() => {
        observedFence = providers.fence.signal;
        current = null;
        emit("logout");
        loggingOut = undefined;
      });
      loggingOut = promise;
      return promise;
    },
    retireIfOwnedBy: (expected: GrantOwner): Promise<GrantRetirementResult> => {
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason);
      // Snapshot before waiting for any lock: callers may mutate their own metadata objects.
      const owner = { ...expected };
      let accepted = false;
      return providers
        .retireIfOwnedBy(owner, () => {
          lifetime.signal.throwIfAborted();
          accepted = true;
          retiring = true;
          ++epoch;
          current = null;
          durableSession = false;
          providers.boundary.clear();
        })
        .finally(() => {
          if (accepted) {
            observedFence = providers.fence.signal;
            current = null;
            retiring = false;
            emit("logout");
          }
        });
    },
    login: (hint, loginOptions) => {
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason);
      const abort = loginOptions?.signal;
      if (abort?.aborted) return Promise.reject(abort.reason);
      if (loggingOut || retiring || restoring)
        return Promise.reject(new Error("Authentication is in progress"));
      let selected: LoginHint;
      let ownership: LoginOwnership;
      try {
        const normalize = (value: string, name: string) =>
          secureUrl(value, options.allowInsecureLoopback === true, name).href;
        selected = {
          ...(hint?.webId === undefined ? {} : { webId: normalize(hint.webId, "WebID") }),
          ...(hint?.issuer === undefined ? {} : { issuer: normalize(hint.issuer, "issuer") }),
        };
        ownership = loginOwnership(loginOptions, selected);
      } catch (error) {
        return Promise.reject(error);
      }
      const key = JSON.stringify(selected);
      // A cancellable or ownership-guarded attempt is never shared: one caller's abort or observed
      // ownership must not decide another caller's login.
      const exclusive =
        abort !== undefined ||
        ownership.expectRemembered !== undefined ||
        ownership.reauthorize !== undefined;
      if (pending)
        return pending.key === key && !exclusive && !pending.cancellable
          ? pending.promise
          : Promise.reject(new Error("Another login is in progress"));
      const wasExpired = expired;
      const started = ++epoch;
      const promise = (async () => {
        if (expiring !== undefined) await expiring;
        const existing = await readIdentity();
        if (started !== epoch) throw new Error("Session changed during authentication");
        if (existing !== null) {
          if (
            (selected.webId !== undefined && selected.webId !== existing.webId) ||
            (selected.issuer !== undefined && !sameIssuer(selected.issuer, existing.issuer))
          )
            throw new Error("Account changes require logout");
          return existing;
        }
        // Keep preflight cancellation even if provider startup observes a newer generation.
        const signal = AbortSignal.any([
          providers.fence.signal,
          lifetime.signal,
          ...(abort === undefined ? [] : [abort]),
        ]);
        let granted = false;
        try {
          await providers.login(
            selected,
            signal,
            () => {
              granted = true;
            },
            ownership,
          );
        } catch (error) {
          // A grant obtained before the abort was observed must not outlive the abandoned attempt.
          if (abort?.aborted && granted) await discard(started);
          throw injectedFetchFailure(error) ?? error;
        }
        if (abort?.aborted) {
          await discard(started);
          throw abort.reason;
        }
        // Native grant retirement can still be in flight when a logout starts.
        if (started !== epoch) throw new Error("Session changed during authentication");
        signal.throwIfAborted();
        return snapshot()!;
      })().finally(() => {
        if (wasExpired && current === null) expired = true;
        pending = undefined;
      });
      pending = { key, promise, cancellable: exclusive };
      return promise;
    },
    grantResource: async (url, grantOptions) => {
      // Transient activation is read before any await; it is what a consent click provides.
      const activation = (globalThis.navigator as { userActivation?: { isActive: boolean } })
        ?.userActivation;
      // An agreement the app kept stands for the click, for one exact resource and never a container.
      const agreed =
        grantOptions?.agreedBefore === true && typeof url === "string" && !url.endsWith("/");
      if (!agreed && activation !== undefined && !activation.isActive)
        throw new ResourceGrantError("no-user-activation");
      lifetime.signal.throwIfAborted();
      const signal = AbortSignal.any([
        lifetime.signal,
        ...(grantOptions?.signal === undefined ? [] : [grantOptions.signal]),
      ]);
      signal.throwIfAborted();
      const started = epoch;
      // Retirement is a sign-out in progress: no new grant may be recorded under it.
      if (current === null || expired || loggingOut !== undefined || retiring)
        throw new ResourceGrantError("signed-out");
      // Upgrades refresh the snapshot object; the account is what must stay the same.
      const account = (identity: Identity | null) =>
        identity === null
          ? null
          : JSON.stringify([identity.issuer, identity.subject, identity.webId]);
      const selected = account(current);
      return await providers.grant(
        url,
        current.issuer,
        signal,
        options.clock ?? Date.now,
        () =>
          account(current) === selected &&
          epoch === started &&
          !expired &&
          loggingOut === undefined &&
          !retiring,
        agreed || grantOptions?.exact === true,
      );
    },
    revokeResource: (grant) =>
      providers.boundary.revoke(typeof grant === "string" ? grant : grant.root),
    grants: () => providers.boundary.grants(),
    isWithinGrantedScope: (url) => providers.boundary.withinGrants(url),
    accessAboveStorage: async (storage, aboveOptions) => {
      const abort = aboveOptions?.signal;
      const signal = AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(ABOVE_STORAGE_TIMEOUT_MS),
        ...(abort === undefined ? [] : [abort]),
      ]);
      try {
        return await abortable(signal, async () => {
          const started = epoch;
          // Durable reads detect a sign-out in another realm before its broadcast arrives.
          await checkExpiry(started);
          const account = await readIdentity();
          if (account === null) return "unknown";
          const generation = providers.fence.signal;
          const assertSession = () => {
            if (started !== epoch || !accountMatches(account, current))
              throw new Error("Account session is unavailable");
            generation.throwIfAborted();
          };
          assertSession();
          const answer = await providers.accessAbove(
            storage,
            account,
            assertSession,
            AbortSignal.any([signal, generation]),
          );
          assertSession();
          return answer;
        });
      } catch {
        // No reason leaves this call: "unknown" is the only failure besides the caller's own abort.
        abort?.throwIfAborted();
        return "unknown";
      }
    },
    on: (event, handler) => {
      let handlers = listeners.get(event);
      if (!handlers) {
        handlers = new Set();
        listeners.set(event, handlers);
      }
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    dispose: () => {
      ++epoch;
      current = null;
      lifetime.abort(new Error("PodAuth instance disposed"));
      providers.boundary.clear();
      providers.fence.close();
      listeners.clear();
    },
  };
  return api;
}
