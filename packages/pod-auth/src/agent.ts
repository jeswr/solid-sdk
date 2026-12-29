// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { sameIssuer } from "@jeswr/reactive-authentication";
import { storageDiscoveryOf } from "./boundary.js";
import { accountMatches, extraResourceOrigins } from "./options.js";
import { type AgentConfiguration, type AgentPolicy, createAgentProviders } from "./providers.js";
import type { AuthEvent, AuthEventType, Identity, PodAuth } from "./types.js";

/** In-memory agent lifecycle. Credentials remain owned by the protocol providers. */
export function createAgentAuth(policy: AgentPolicy, config: AgentConfiguration): PodAuth {
  return compose(policy, config).auth;
}

/**
 * An agent whose identity comes from its session store, or null when the store holds no usable
 * session. It never requests a token; the caller decides whether to log in instead.
 */
export async function restoreAgentAuth(
  policy: AgentPolicy,
  config: AgentConfiguration,
  signal?: AbortSignal,
): Promise<PodAuth | null> {
  const { auth, restore } = compose(policy, config);
  return (await restore(signal)) ? auth : null;
}

function compose(policy: AgentPolicy, config: AgentConfiguration) {
  let current: Identity | null = null;
  let epoch = 0;
  let pending: Promise<Identity> | undefined;
  let loggingOut: Promise<void> | undefined;
  const listeners = new Map<AuthEventType, Set<(event: AuthEvent) => void>>();
  const snapshot = () =>
    current === null ? null : { ...current, storages: [...current.storages] };
  const emit = (type: AuthEventType, url?: string) => {
    for (const handler of [...(listeners.get(type) ?? [])]) {
      try {
        handler({
          type,
          identity: snapshot(),
          timestamp: (policy.clock ?? Date.now)(),
          ...(url === undefined ? {} : { url }),
        });
      } catch {
        /* Observers cannot interrupt credential policy. */
      }
    }
  };
  const providers = createAgentProviders(policy, config, {
    challenge: (url) => emit("challenge", url),
    session: (signal) => {
      signal.throwIfAborted();
      if (loggingOut) throw new Error("Logout is in progress");
      const first = current === null;
      current = {
        ...providers.identity,
        storages: providers.boundary.storages(),
        ...storageDiscoveryOf(providers.boundary),
      };
      if (first) emit("login");
    },
  });
  const auth: PodAuth = {
    fetch: providers.manager.fetch as typeof fetch,
    // Agent credentials never involve a user.
    nonInteractiveFetch: providers.manager.fetch as typeof fetch,
    fetchFor: (account, options) => {
      if (extraResourceOrigins(options).length)
        throw new Error("Extra resource origins require a Solid-OIDC account");
      if (!accountMatches(account, current)) throw new Error("Account session is unavailable");
      const selected = snapshot()!;
      const started = epoch;
      return async (input, init) => {
        if (started !== epoch || !accountMatches(selected, current))
          throw new Error("Account session is unavailable");
        return await providers.manager.fetch(input, init);
      };
    },
    identity: async () => snapshot(),
    remembered: async () => [],
    retireIfOwnedBy: async () => ({ retired: false, reason: "no-grant" }),
    restore: async () => snapshot(),
    login: (hint, loginOptions) => {
      if (loginOptions?.signal?.aborted) return Promise.reject(loginOptions.signal.reason);
      if (loggingOut) return Promise.reject(new Error("Logout is in progress"));
      // Client credentials are opaque; never infer a human WebID from an access token.
      if (
        hint?.webId !== undefined ||
        (hint?.issuer !== undefined && !sameIssuer(hint.issuer, providers.identity.issuer))
      )
        return Promise.reject(new Error("Agent identity does not match the selected account"));
      if (pending) return pending;
      const started = epoch;
      pending = (async () => {
        await providers.login();
        if (started !== epoch) throw new Error("Session changed during authentication");
        return snapshot()!;
      })().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    logout: () => {
      if (loggingOut) return loggingOut;
      ++epoch;
      current = null;
      loggingOut = providers.logout().finally(() => {
        current = null;
        emit("logout");
        loggingOut = undefined;
      });
      return loggingOut;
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
  };
  return { auth, restore: providers.restore };
}
