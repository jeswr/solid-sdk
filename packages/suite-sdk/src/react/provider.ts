// AUTHORED-BY Claude Fable 5.2
"use client";

import type { Identity, PodAuthOptions } from "@jeswr/pod-auth";
import { type AccountManager, createAccountManager } from "@jeswr/pod-auth/accounts";
import { usePodAuth } from "@jeswr/pod-auth/react";
import type { Outbox } from "@jeswr/solid-offline/outbox";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AccountsProvider, useAccounts } from "../accounts.js";
import type { SuiteCapsContext } from "../caps.js";
import type { Search } from "../search/types.js";
import {
  type Connected,
  type Connection,
  createConnection,
  createSuiteStorage,
  noSession,
  type SuiteSdkAdapters,
  type SuiteStorage,
} from "./connection.js";

/** The active account, as the apps render it. Use `useProfile(webId)` for name and avatar. */
export interface Account {
  webId: string;
  issuer: string;
  /** `storages[0]` is the default storage. */
  storages: readonly string[];
  protocol: "solid" | "lws";
}

export interface Session {
  status: "restoring" | "signed-out" | "signed-in" | "expired";
  /** The active account, when signed in. */
  account?: Account;
  /** The active account's bounded fetch; a credential-free transport when signed out. */
  fetch: typeof fetch;
  /** Add an account without dropping the others. No hint signs in at the configured `idp`. */
  signIn(hint?: { issuer?: string; webId?: string }): Promise<void>;
  /** Sign the active account out, or every account with `all`. */
  signOut(options?: { all?: boolean }): Promise<void>;
}

/** The suite's Client ID Document URL and the display fields it publishes. */
export interface ClientId {
  url: string | null;
  name: string | null;
  logo: string | null;
}

interface CommonProps {
  children?: ReactNode;
  /** Issuer used by `signIn()` when the caller passes no hint. */
  idp?: string;
  /** Storage to use instead of the active identity's first storage. */
  storageUrl?: string;
  /** Name and logo from the generated Client ID Document. */
  client?: { name?: string; logo?: string };
  /** Session facts for `deriveSuiteCaps` that no storage advertises. */
  capabilities?: SuiteCapsContext;
  adapters?: SuiteSdkAdapters;
}

/** The provider creates, restores and disposes the account manager. */
export interface SuiteSdkConfigProps extends CommonProps {
  manager?: undefined;
  clientId: PodAuthOptions["clientId"];
  redirectUri: string;
  ui: PodAuthOptions["ui"];
  /** Remaining pod-auth options (boundary, storage, clock…). Read when the manager is created. */
  auth?: Omit<PodAuthOptions, "clientId" | "redirectUri" | "ui" | "sessionScope">;
  /** Rendered until the manager exists (the first commit, and server rendering). */
  fallback?: ReactNode;
}

/** The caller owns the manager: it restores it, disposes it and reports `restoring`. */
export interface SuiteSdkManagerProps extends CommonProps {
  manager: AccountManager;
  /** The Client ID Document URL, for `useClientId()`. */
  clientId?: string;
  /** True while the caller's `restoreAll()` is pending. */
  restoring?: boolean;
}

export type SuiteSdkProviderProps = SuiteSdkConfigProps | SuiteSdkManagerProps;

interface Snapshot {
  connection: Connection | null;
  outbox: Outbox | null;
  connected: Connected | null;
  error: unknown;
  loading: boolean;
}
const IDLE: Snapshot = {
  connection: null,
  outbox: null,
  connected: null,
  error: undefined,
  loading: false,
};

/** Internal provider state. Apps use the hooks. */
export interface SuiteSdkContextValue {
  session: Session;
  connection: Connection | null;
  snapshot: Snapshot;
  storage: SuiteStorage;
  search: Search;
  refresh(): void;
  client: ClientId;
  capabilities: SuiteCapsContext;
  adapters(): SuiteSdkAdapters;
}

export const SuiteSdkContext = createContext<SuiteSdkContextValue | null>(null);

/** Read the provider state; throw a targeted error when it is missing. */
export function useSuiteSdk(hook: string): SuiteSdkContextValue {
  const value = useContext(SuiteSdkContext);
  if (value === null) throw new Error(`${hook}() must be used inside a <SuiteSdkProvider>`);
  return value;
}

const NO_ADAPTERS: SuiteSdkAdapters = {};
const NO_CONTEXT: SuiteCapsContext = {};

function account(identity: Identity | null): Account | undefined {
  if (!identity?.webId) return undefined;
  return {
    webId: identity.webId,
    issuer: identity.issuer,
    storages: identity.storages,
    protocol: identity.protocol === "lws" ? "lws" : "solid",
  };
}

interface ShellProps extends CommonProps {
  manager: AccountManager;
  restoring: boolean;
  clientUrl: string | null;
}
interface InnerProps extends ShellProps {
  expired: boolean;
  setExpired(expired: boolean): void;
}

/** State that must survive the remount of everything below `AccountsProvider` on a core change. */
function Shell(props: ShellProps): ReactNode {
  const { manager } = props;
  const [expired, setExpired] = useState(false);
  useEffect(() => manager.on("expired", () => setExpired(true)), [manager]);
  const { children, ...rest } = props;
  return createElement(
    AccountsProvider,
    { manager },
    createElement(Inner, { ...rest, expired, setExpired }, children),
  );
}

function Inner(props: InnerProps): ReactNode {
  const { restoring, idp, storageUrl, clientUrl, expired, setExpired, children } = props;
  const auth = usePodAuth();
  const accounts = useAccounts();
  const [cache] = useState(createMemoryCache);
  const [generation, setGeneration] = useState(0);
  const [snapshot, setSnapshot] = useState(IDLE);
  const adapters = useRef(props.adapters ?? NO_ADAPTERS);
  adapters.current = props.adapters ?? NO_ADAPTERS;
  const readAdapters = useCallback(() => adapters.current, []);

  const active = useMemo(() => account(auth.identity), [auth.identity]);
  const webId = active?.webId;
  const root = storageUrl ?? active?.storages[0];
  const fetch = auth.fetch;
  const connection = useMemo(
    () =>
      webId && root
        ? createConnection({
            webId,
            storageUrl: root,
            fetch,
            cache,
            adapters: readAdapters,
            generation,
          })
        : null,
    [webId, root, fetch, cache, readAdapters, generation],
  );
  useEffect(() => {
    if (!connection) {
      setSnapshot(IDLE);
      return;
    }
    let live = true;
    const { outbox, ready } = connection.open();
    const base = { connection, outbox, connected: null, error: undefined };
    setSnapshot({ ...base, loading: true });
    void ready
      .then(
        (connected) => ({ connected }),
        (error: unknown) => ({ error }),
      )
      .then((settled) => {
        if (live) setSnapshot({ ...base, ...settled, loading: false });
      });
    return () => {
      live = false;
      connection.close();
    };
  }, [connection]);

  // A snapshot of another connection is never shown as this one's.
  const current = useMemo<Snapshot>(
    () =>
      snapshot.connection === connection
        ? snapshot
        : { ...IDLE, connection, loading: connection !== null },
    [snapshot, connection],
  );
  const storageId = current.connected?.storageId ?? null;
  const refresh = useCallback(() => {
    void Promise.resolve(storageId === null ? undefined : cache.delete(storageId))
      .catch(() => {})
      .then(() => setGeneration((value) => value + 1));
  }, [cache, storageId]);

  const session = useMemo<Session>(() => {
    const status =
      restoring || auth.status === "restoring"
        ? "restoring"
        : active
          ? "signed-in"
          : expired
            ? "expired"
            : "signed-out";
    return {
      status,
      account: active,
      fetch,
      async signIn(hint = {}) {
        const issuer = hint.issuer ?? (hint.webId === undefined ? idp : undefined);
        await accounts.add({
          ...(hint.webId !== undefined && { webId: hint.webId }),
          ...(issuer !== undefined && { issuer }),
        });
        setExpired(false);
      },
      async signOut(options = {}) {
        const targets = options.all ? accounts.accounts : accounts.active ? [accounts.active] : [];
        setExpired(false);
        // Account managers hold WebID sessions only.
        for (const { webId } of targets) await accounts.remove(webId as string);
      },
    };
  }, [restoring, auth.status, active, expired, setExpired, fetch, idp, accounts]);

  const storage = useMemo(() => createSuiteStorage(connection), [connection]);
  const search = useMemo<Search>(
    () => async (query, options) => {
      if (!connection) throw noSession("SEARCH", "");
      return (await connection.ready("SEARCH")).search.search(query, options);
    },
    [connection],
  );
  const name = props.client?.name ?? null;
  const logo = props.client?.logo ?? null;
  const client = useMemo(() => ({ url: clientUrl, name, logo }), [clientUrl, name, logo]);
  const capabilities = props.capabilities ?? NO_CONTEXT;
  const value = useMemo<SuiteSdkContextValue>(
    () => ({
      session,
      connection,
      snapshot: current,
      storage,
      search,
      refresh,
      client,
      capabilities,
      adapters: readAdapters,
    }),
    [session, connection, current, storage, search, refresh, client, capabilities, readAdapters],
  );
  return createElement(SuiteSdkContext.Provider, { value }, children);
}

type Owned = { manager: AccountManager; restoring: boolean };

/** Create one manager per (clientId, redirectUri) after commit; restore it and dispose it. */
function useOwnedManager(config: SuiteSdkConfigProps | null): Owned | null {
  const [owned, setOwned] = useState<Owned | null>(null);
  const latest = useRef(config);
  latest.current = config;
  const key = config ? JSON.stringify([config.clientId, config.redirectUri]) : null;
  useEffect(() => {
    if (key === null) return;
    const options = latest.current as SuiteSdkConfigProps;
    const manager = createAccountManager({
      ...options.auth,
      clientId: options.clientId,
      redirectUri: options.redirectUri,
      ui: options.ui,
    });
    let live = true;
    setOwned({ manager, restoring: true });
    void manager
      .restoreAll()
      .catch(() => [])
      .then(() => {
        if (live) setOwned({ manager, restoring: false });
      });
    return () => {
      live = false;
      manager.dispose();
    };
  }, [key]);
  return owned;
}

/**
 * The suite's single React provider: accounts, the active account's `PodAuthProvider`, and one
 * storage connection for the active account. Existing `usePodAuth`, `useAccounts`, `useNotify`,
 * `useInbox` and `useRegistration` consumers work underneath it and follow the active account.
 */
export function SuiteSdkProvider(props: SuiteSdkProviderProps): ReactNode {
  const owned = useOwnedManager(props.manager ? null : props);
  const render = (manager: AccountManager, restoring: boolean) =>
    createElement(
      Shell,
      {
        manager,
        restoring,
        idp: props.idp,
        storageUrl: props.storageUrl,
        client: props.client,
        capabilities: props.capabilities,
        adapters: props.adapters,
        clientUrl: typeof props.clientId === "string" ? props.clientId : null,
      },
      props.children,
    );
  if (props.manager) return render(props.manager, props.restoring === true);
  return owned ? render(owned.manager, owned.restoring) : (props.fallback ?? null);
}
