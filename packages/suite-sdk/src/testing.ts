// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import type { Identity, LoginHint, PodAuth } from "@jeswr/pod-auth";
import type { AccountManager } from "@jeswr/pod-auth/accounts";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createElement, type ReactNode, useState } from "react";
import type { SuiteSdkAdapters } from "./react/connection.js";
import { SuiteSdkProvider } from "./react/provider.js";

/** Tests can provide a caller-owned fetch to the real notifier without a network service. */
export { createNotify } from "@jeswr/pod-access/notify";

/** A signed-in or known identity of the fake provider. No credentials exist anywhere. */
export interface FakeAccount {
  webId: string;
  /** Default: the WebID's origin. */
  issuer?: string;
  /** Default: one storage, the WebID's origin root. */
  storages?: readonly string[];
  /** The authentication protocol pod-auth would report. Default "solid-oidc". */
  protocol?: Identity["protocol"];
}

export interface FakeAccountManagerOptions {
  /** Identities `add()` can sign in. Default: Alice at `https://alice.example/profile#me`. */
  accounts?: readonly FakeAccount[];
  /** WebIDs signed in from the start. Default: the first account. Pass `[]` to start signed out. */
  signedIn?: readonly string[];
  /** Transport behind every account's fetch. Default: answers 404 without a network. */
  fetch?: typeof fetch;
}

/** An in-memory `AccountManager`, with `expire(webId)` to simulate a lost session. */
export interface FakeAccountManager extends AccountManager {
  expire(webId: string): void;
}

type Memory = ReturnType<typeof createMemoryStorage>;
type AuthEvent = Parameters<Parameters<PodAuth["on"]>[1]>[0];

/** `createAccountManager`'s contract without OIDC: sessions are plain public identities. */
export function createFakeAccountManager(
  options: FakeAccountManagerOptions = {},
): FakeAccountManager {
  const known = (options.accounts ?? [{ webId: "https://alice.example/profile#me" }]).map(
    (account): Identity & { webId: string } => {
      const origin = `${new URL(account.webId).origin}/`;
      return {
        webId: account.webId,
        issuer: account.issuer ?? origin,
        subject: account.webId,
        clientId: null,
        protocol: account.protocol ?? "solid-oidc",
        storages: account.storages ?? [origin],
      };
    },
  );
  const transport = options.fetch ?? (async () => new Response(null, { status: 404 }));
  const anonymousFetch: typeof fetch = (input, init) => transport(input, init);
  type Session = { identity: Identity; auth: PodAuth; fetch: typeof fetch };
  const sessions = new Map<string, Session>();
  const handlers = new Map<PodAuth, Map<string, Set<(event: AuthEvent) => void>>>();
  const listeners = { change: new Set<() => void>(), expired: new Set<(webId: string) => void>() };
  let active: string | null = null;

  const emit = (auth: PodAuth, type: AuthEvent["type"], identity: Identity | null) => {
    for (const handler of [...(handlers.get(auth)?.get(type) ?? [])])
      handler({ type, identity, timestamp: Date.now() });
  };
  const changed = () => {
    for (const listener of [...listeners.change]) listener();
  };
  const find = (hint: LoginHint = {}): Identity & { webId: string } => {
    const match = known.find(
      (identity) =>
        (hint.webId === undefined || identity.webId === hint.webId) &&
        (hint.issuer === undefined || identity.issuer === hint.issuer),
    );
    if (!match) throw new Error("No fake account matches this sign-in hint");
    return match;
  };
  const core = (identity: Identity | null, fetch: typeof globalThis.fetch): PodAuth => {
    const auth: PodAuth = {
      fetch,
      fetchFor: () => fetch,
      login: async (hint) => manager.add(hint),
      restore: async () => identity,
      logout: async () => {
        if (identity?.webId) await manager.remove(identity.webId);
      },
      retireIfOwnedBy: async () => ({ retired: false, reason: "no-grant" }),
      remembered: async () => [],
      identity: async () => identity,
      on(type, handler) {
        let types = handlers.get(auth);
        if (!types) {
          types = new Map();
          handlers.set(auth, types);
        }
        const set = types.get(type) ?? new Set();
        types.set(type, set);
        set.add(handler);
        return () => set.delete(handler);
      },
    };
    return auth;
  };
  const anonymous = core(null, anonymousFetch);
  /** Each session has its own fetch identity, as each real account has its own core. */
  const open = (identity: Identity & { webId: string }) => {
    const fetch: typeof globalThis.fetch = (input, init) => transport(input, init);
    sessions.set(identity.webId, { identity, auth: core(identity, fetch), fetch });
    return identity;
  };
  const drop = (webId: string, type: "logout" | "expired") => {
    const session = sessions.get(webId);
    if (!session) return;
    sessions.delete(webId);
    if (active === webId) active = sessions.keys().next().value ?? null;
    emit(session.auth, type, null);
    changed();
  };
  const manager: FakeAccountManager = {
    accounts: () => [...sessions.values()].map((session) => session.identity),
    active: () => (active === null ? null : (sessions.get(active) as Session).identity),
    async switchTo(webId) {
      if (!sessions.has(webId)) throw new Error("Unknown account");
      active = webId;
      changed();
    },
    async add(hint) {
      const identity = open(find(hint));
      active = identity.webId;
      changed();
      return identity;
    },
    async remove(webId) {
      drop(webId, "logout");
    },
    restoreAll: async () => manager.accounts(),
    fetchFor(webId) {
      const session = sessions.get(webId);
      if (!session) throw new Error("Unknown account");
      return session.fetch;
    },
    fetch: (input, init) =>
      (active === null ? anonymousFetch : manager.fetchFor(active))(input, init),
    authFor: (webId) => (webId === null ? anonymous : (sessions.get(webId)?.auth ?? anonymous)),
    on(event, handler) {
      const set = listeners[event] as Set<typeof handler>;
      set.add(handler);
      return () => set.delete(handler);
    },
    dispose() {
      listeners.change.clear();
      listeners.expired.clear();
    },
    expire(webId) {
      if (!sessions.has(webId)) return;
      for (const listener of [...listeners.expired]) listener(webId);
      drop(webId, "expired");
    },
  };
  for (const webId of options.signedIn ?? known.slice(0, 1).map((identity) => identity.webId)) {
    open(find({ webId }));
    active ??= webId;
  }
  return manager;
}

export interface FakeSuiteOptions extends FakeAccountManagerOptions {
  /** Protocol of every memory storage. Default "solid". */
  protocol?: "solid" | "lws";
  /** Extra seams; `createClient` and `createOutbox` default to memory storage and no outbox. */
  adapters?: SuiteSdkAdapters;
}

export interface FakeSuite {
  manager: FakeAccountManager;
  /** The memory storage behind a storage root; seed it before or after rendering. */
  storage(root?: string): Memory;
  adapters: SuiteSdkAdapters;
  /** `<SuiteSdkProvider>` over the fake manager and memory storages. */
  Provider: (props: { children?: ReactNode }) => ReactNode;
}

/**
 * A complete suite session for app unit tests: fake accounts, and one memory storage per
 * storage root in the chosen protocol. No network, IndexedDB or service worker is used.
 */
export function createFakeSuite(options: FakeSuiteOptions = {}): FakeSuite {
  const manager = createFakeAccountManager(options);
  const storages = new Map<string, Memory>();
  const storage = (root = manager.active()?.storages[0]): Memory => {
    if (!root) throw new Error("No active fake account; pass a storage root");
    let memory = storages.get(root);
    if (!memory) {
      memory = createMemoryStorage({ protocol: options.protocol ?? "solid", root });
      storages.set(root, memory);
    }
    return memory;
  };
  const adapters: SuiteSdkAdapters = {
    createClient: async (client) => {
      const memory = storage(client.storage);
      return { storage: memory, features: memory.features, description: { id: memory.root } };
    },
    createOutbox: () => null,
    ...options.adapters,
  };
  return {
    manager,
    storage,
    adapters,
    Provider: ({ children }) => createElement(SuiteSdkProvider, { manager, adapters }, children),
  };
}

/** `createFakeSuite(options).Provider` for tests that need no handle on the storage. */
export function FakeSuiteSdkProvider({
  children,
  ...options
}: FakeSuiteOptions & { children?: ReactNode }): ReactNode {
  // Options are read once: the fake session lives as long as the component.
  const [suite] = useState(() => createFakeSuite(options));
  return createElement(suite.Provider, null, children);
}
