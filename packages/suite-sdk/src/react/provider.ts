// AUTHORED-BY Claude Opus 5.5
"use client";

import type { Identity, PodAuthOptions } from "@jeswr/pod-auth";
import { type AccountManager, createAccountManager } from "@jeswr/pod-auth/accounts";
import { usePodAuth } from "@jeswr/pod-auth/react";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import {
  createElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AccountsProvider, useAccounts } from "../accounts.js";
import { SessionExpiredError } from "../errors.js";
import type { Search } from "../search/types.js";
import { Connection, defaultAdapters, Slot, type SuiteAdapters } from "./connection.js";
import {
  type Account,
  type ClientIdInfo,
  ConnectionContext,
  type ConnectionValue,
  ProfileCache,
  ServicesContext,
  type ServicesValue,
  type Session,
  type SessionStatus,
  ShellContext,
  type ShellValue,
  useServices,
  useShell,
} from "./context.js";

interface ExpiredRecord {
  grantId: string | undefined;
  /** The account has left the manager since it expired; its return is a new sign-in. */
  absent: boolean;
}
interface ExpirySnapshot {
  expired: readonly string[];
  activeExpired: string | null;
}

/**
 * Expiry state derived from data (review M1/M2): the set of expired WebIDs, each cleared when
 * that WebID signs in again or is dismissed, plus which one was active when it expired. The
 * active expiry is cleared by any explicit account action (sign-in, switch, removal).
 */
export class ExpiryTracker {
  readonly #records = new Map<string, ExpiredRecord>();
  readonly #listeners = new Set<() => void>();
  #active: string | null = null;
  #snapshot: ExpirySnapshot = { expired: [], activeExpired: null };

  constructor(private readonly manager: AccountManager) {}

  snapshot = (): ExpirySnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #publish(): void {
    const expired = [...this.#records.keys()];
    const same =
      expired.length === this.#snapshot.expired.length &&
      expired.every((webId, index) => this.#snapshot.expired[index] === webId) &&
      this.#active === this.#snapshot.activeExpired;
    if (same) return;
    this.#snapshot = { expired, activeExpired: this.#active };
    for (const listener of [...this.#listeners]) listener();
  }

  /** `manager.on("expired")`: the manager still lists the account when it emits. */
  expired(webId: string): void {
    const account = this.manager.accounts().find((identity) => identity.webId === webId);
    this.#records.set(webId, { grantId: account?.grantId, absent: account === undefined });
    if (account !== undefined && this.manager.active()?.webId === webId) this.#active = webId;
    this.#publish();
  }

  /** `manager.on("change")`: a WebID back in the manager after expiring has signed in again. */
  changed(): void {
    const accounts = this.manager.accounts();
    for (const [webId, record] of this.#records) {
      const account = accounts.find((identity) => identity.webId === webId);
      if (account === undefined) record.absent = true;
      else if (record.absent || account.grantId !== record.grantId) this.dismiss(webId, false);
    }
    this.#publish();
  }

  /**
   * After start-up restore, the account that was active last time is the active expiry when it
   * expired while restoring, even when another account restored (review L2): the user chooses to
   * sign in again, switch, or dismiss, and nothing is read or written as the other account until
   * then. An inactive account expiring during restore is only listed (review N2). When the
   * manager cannot say which account was active last time, any restore-time expiry is treated as
   * the active one.
   *
   * The same holds when the last active account did not come back without expiring (sst-tgzs):
   * its restore was refused by fetch policy (`refused`) or failed transiently. If another account
   * restored, the app would otherwise start as that account in silence, so the last active one is
   * recorded as the active expiry until the user signs in again, switches, dismisses or signs out.
   * With no account restored the app is simply signed out, as before, and an active account that
   * itself expired while restoring stays the active expiry.
   */
  restored(): void {
    const remembered = this.manager.rememberedActive?.() ?? null;
    const selected = this.manager.active()?.webId;
    if (
      remembered !== null &&
      !this.#records.has(remembered) &&
      // Another account was selected, and is not already blocked by its own expiry.
      selected != null &&
      !this.#records.has(selected) &&
      !this.manager.accounts().some((identity) => identity.webId === remembered)
    )
      this.#records.set(remembered, { grantId: undefined, absent: true });
    if (this.#records.size > 0) {
      if (remembered === null) this.#active = this.#records.keys().next().value as string;
      else if (this.#records.has(remembered)) this.#active = remembered;
    }
    this.#publish();
  }

  /** An explicit sign-in, switch or removal: the user has moved on from the active expiry. */
  acknowledge(): void {
    this.#active = null;
    this.#publish();
  }

  dismiss(webId?: string, publish = true): void {
    if (webId === undefined) this.#records.clear();
    else this.#records.delete(webId);
    if (webId === undefined || this.#active === webId) this.#active = null;
    if (publish) this.#publish();
  }
}

/** The manager the accounts boundary sees: explicit actions acknowledge an active expiry. */
export function observedManager(manager: AccountManager, acknowledge: () => void): AccountManager {
  const remembered = manager.rememberedActive;
  const { remembered: list, restore, forget } = manager;
  return {
    accounts: () => manager.accounts(),
    active: () => manager.active(),
    switchTo: async (webId) => {
      await manager.switchTo(webId);
      acknowledge();
    },
    add: async (hint, options) => {
      const identity = await manager.add(hint, options);
      acknowledge();
      return identity;
    },
    remove: async (webId) => {
      await manager.remove(webId);
      acknowledge();
    },
    restoreAll: () => manager.restoreAll(),
    ...(remembered === undefined ? {} : { rememberedActive: () => remembered.call(manager) }),
    // Optional manager members pass through only when the manager has them.
    ...(list === undefined ? {} : { remembered: () => list.call(manager) }),
    ...(restore === undefined ? {} : { restore: (webId) => restore.call(manager, webId) }),
    ...(forget === undefined
      ? {}
      : {
          forget: async (webId) => {
            await forget.call(manager, webId);
            acknowledge();
          },
        }),
    fetchFor: (webId, options) => manager.fetchFor(webId, options),
    fetch: (input, init) => manager.fetch(input, init),
    nonInteractiveFetch: (input, init) => manager.nonInteractiveFetch(input, init),
    authFor: (webId) => manager.authFor(webId),
    on: (event, handler) => manager.on(event, handler),
    dispose: () => manager.dispose(),
  };
}

interface Common {
  children?: ReactNode;
  /** Which of the active account's storages to connect to; default `storages[0]`. */
  storageUrl?: string;
  /** Default issuer for `signIn()` without a hint (the suite identity provider, A-4). */
  idp?: string;
  /** Name and logo for `useClientId()`; `url` defaults to `clientId`. */
  clientIdDocument?: ClientIdInfo;
  /** `useRegistration().available` for the configured provider (`caps.selfRegistration`). */
  selfRegistration?: boolean;
  /** Replace SDK services (tests). Read once, on mount. */
  adapters?: Partial<SuiteAdapters>;
}

/**
 * Either an `AccountManager` the caller owns (restored here, never disposed here), or the
 * pod-auth options to create one (owned by the provider, disposed on unmount).
 */
export type SuiteSdkProviderProps = Common &
  (
    | {
        manager: AccountManager;
        clientId?: never;
        redirectUri?: never;
        ui?: never;
        authOptions?: never;
      }
    | {
        manager?: never;
        /** The Client ID Document URL (T-034). */
        clientId: string;
        redirectUri: string;
        /** pod-auth login UI: WebID prompt and the authorization popup (`getCode`). */
        ui: PodAuthOptions["ui"];
        authOptions?: Omit<PodAuthOptions, "clientId" | "redirectUri" | "ui">;
      }
  );

function useManager(props: SuiteSdkProviderProps): AccountManager {
  // A ref, not a state initialiser: StrictMode calls initialisers twice and would leave the
  // discarded manager undisposed (review L6); the ref survives the double render.
  const ref = useRef<{ manager: AccountManager; mounted: number } | null>(null);
  if (props.manager === undefined) {
    ref.current ??= {
      manager: createAccountManager({
        ...props.authOptions,
        clientId: props.clientId,
        redirectUri: props.redirectUri,
        ui: props.ui,
      }),
      mounted: 0,
    };
  }
  const owned = ref.current;
  useEffect(() => {
    if (owned === null) return;
    owned.mounted++;
    return () => {
      owned.mounted--;
      // StrictMode replays effects synchronously; only a real unmount disposes.
      setTimeout(() => {
        if (owned.mounted === 0) owned.manager.dispose();
      }, 0);
    };
  }, [owned]);
  return owned?.manager ?? (props.manager as AccountManager);
}

const restores = new WeakMap<AccountManager, Promise<unknown>>();

/**
 * The suite apps' single provider (SDK-APP-01/02): concurrent accounts through pod-auth's
 * account manager (`AccountsProvider`, so `useAccounts()` and `usePodAuth()` work below it), one
 * storage connection for the active account, and the shared description and profile caches.
 * Everything below the accounts boundary remounts when the active account changes.
 */
export function SuiteSdkProvider(props: SuiteSdkProviderProps): ReactNode {
  const manager = useManager(props);
  const [tracker] = useState(() => new ExpiryTracker(manager));
  const expiry = useSyncExternalStore(tracker.subscribe, tracker.snapshot, tracker.snapshot);
  const observed = useMemo(
    () => observedManager(manager, () => tracker.acknowledge()),
    [manager, tracker],
  );
  const [restoring, setRestoring] = useState(true);
  // Shared across account switches (review L4): discovery is not repeated on switching back.
  const [cache] = useState(createMemoryCache);
  const [profiles] = useState(() => new ProfileCache());
  const [adapters] = useState<SuiteAdapters>(() => ({ ...defaultAdapters, ...props.adapters }));
  const [gate] = useState(() => new Slot("about:restore"));

  useEffect(() => {
    let live = true;
    const stops = [
      manager.on("expired", (webId) => tracker.expired(webId)),
      manager.on("change", () => tracker.changed()),
    ];
    let restore = restores.get(manager);
    if (restore === undefined) {
      restore = manager.restoreAll().catch(() => undefined);
      restores.set(manager, restore);
    }
    void restore.then(() => {
      if (!live) return;
      tracker.restored();
      if (manager.active() === null || tracker.snapshot().activeExpired !== null) gate.close(false);
      setRestoring(false);
    });
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [manager, tracker, gate]);

  const dismissExpired = useCallback((webId?: string) => tracker.dismiss(webId), [tracker]);
  // Stable for the provider's life: the connection effect depends on these (review M1).
  const services = useMemo<ServicesValue>(
    () => ({
      manager: observed,
      adapters,
      cache,
      profiles,
      gate,
      adopt: (connection) => {
        if (gate.current === null && !gate.closed) gate.attach(connection);
      },
      release: (connection) => {
        if (gate.current === connection) gate.close();
      },
      dismissExpired,
      activeExpired: () => tracker.snapshot().activeExpired,
    }),
    [observed, adapters, cache, profiles, gate, dismissExpired, tracker],
  );
  const url = props.clientIdDocument?.url ?? props.clientId;
  const name = props.clientIdDocument?.name;
  const logo = props.clientIdDocument?.logo;
  const shell = useMemo<ShellValue>(
    () => ({
      restoring,
      expired: expiry.expired,
      activeExpired: expiry.activeExpired,
      idp: props.idp,
      clientId: {
        ...(url === undefined ? {} : { url }),
        ...(name === undefined ? {} : { name }),
        ...(logo === undefined ? {} : { logo }),
      },
      selfRegistration: props.selfRegistration === true,
      storageUrl: props.storageUrl,
    }),
    [restoring, expiry, props.idp, url, name, logo, props.selfRegistration, props.storageUrl],
  );
  return createElement(
    ServicesContext.Provider,
    { value: services },
    createElement(
      ShellContext.Provider,
      { value: shell },
      createElement(
        AccountsProvider,
        { manager: observed },
        createElement(AccountSession, null, props.children),
      ),
    ),
  );
}

function toAccount(identity: Identity): Account {
  return {
    webId: identity.webId as string,
    issuer: identity.issuer,
    storages: [...identity.storages],
    protocol: identity.protocol === "lws" ? "lws" : "solid",
  };
}

function chooseStorage(storages: readonly string[], preferred: string | undefined) {
  return preferred !== undefined && storages.includes(preferred) ? preferred : storages[0];
}

/** One mount per active account core (the accounts boundary remounts it on every switch). */
function AccountSession({ children }: { children?: ReactNode }): ReactNode {
  const shell = useShell();
  const services = useServices();
  const pod = usePodAuth();
  const { active } = useAccounts();
  const status: SessionStatus = shell.restoring
    ? "restoring"
    : shell.activeExpired !== null
      ? "expired"
      : active !== null
        ? "signed-in"
        : "signed-out";
  const webId = status === "signed-in" ? (active as Identity).webId : null;
  const storage =
    status === "signed-in" ? chooseStorage((active as Identity).storages, shell.storageUrl) : null;
  const [slot] = useState(
    () => new Slot(storage ?? "about:session", shell.restoring ? services.gate : null),
  );
  useEffect(() => slot.retain(), [slot]);
  const { adapters, cache, profiles, adopt, release, gate } = services;
  const available = status === "restoring" || (storage !== null && storage !== undefined);
  const restoring = status === "restoring";
  useEffect(() => {
    slot.setAvailable(available);
    // After restore, a session that cannot connect ends the restore gate's wait too.
    if (!available && !restoring && gate.current === null) gate.close(false);
  }, [slot, available, restoring, gate]);
  const [connection, setConnection] = useState<Connection | null>(null);
  const fetch = pod.fetch;
  const background = pod.nonInteractiveFetch;

  // Depends only on the account, its storage and the stable services: shell state changes (an
  // inactive account expiring, a dismissal, a parent re-render) keep the connection (review M1).
  useEffect(() => {
    if (webId === null || storage === undefined || storage === null) {
      setConnection(null);
      return;
    }
    const opened = new Connection({
      webId,
      storage,
      fetch,
      background,
      adapters,
      cache,
      // Inbox detection is background work (review L1).
      profile: (target) => profiles.get(background, target, adapters.readProfile),
    });
    slot.attach(opened);
    adopt(opened);
    setConnection(opened);
    return () => {
      opened.close();
      slot.detach(opened);
      release(opened);
    };
  }, [webId, storage, fetch, background, slot, adapters, cache, profiles, adopt, release]);

  const expiredWebId = shell.activeExpired;
  const expiredFetch = useMemo<typeof globalThis.fetch>(
    () => async () => {
      // Only handed out while expired, when the expired WebID is known.
      throw new SessionExpiredError(expiredWebId as string);
    },
    [expiredWebId],
  );
  const { manager, dismissExpired, activeExpired } = services;
  const { idp, expired } = shell;
  const session = useMemo<Session>(
    () => ({
      status,
      ...(status === "signed-in" ? { account: toAccount(active as Identity) } : {}),
      fetch: status === "expired" ? expiredFetch : fetch,
      expired,
      signIn: async (options = {}) => {
        const hint =
          options.webId !== undefined || options.issuer !== undefined
            ? {
                ...(options.webId === undefined ? {} : { webId: options.webId }),
                ...(options.issuer === undefined ? {} : { issuer: options.issuer }),
              }
            : idp === undefined
              ? undefined
              : { issuer: idp };
        await manager.add(hint);
      },
      // Reads the live state, not this render's: a handler kept across a switch acts on the
      // account that is active when it runs (review I3).
      signOut: async (options = {}) => {
        if (options.all === true) {
          for (const identity of manager.accounts()) await manager.remove(identity.webId as string);
          dismissExpired();
          return;
        }
        const expiredNow = activeExpired();
        if (expiredNow !== null) {
          dismissExpired(expiredNow);
          return;
        }
        const current = manager.active();
        if (current !== null) await manager.remove(current.webId as string);
      },
      dismissExpired,
    }),
    [status, active, expiredFetch, fetch, expired, idp, manager, dismissExpired, activeExpired],
  );
  const backgroundFetch = status === "expired" ? expiredFetch : background;
  const search = useMemo<Search>(
    () => async (query, options) => (await slot.get()).search(query, options),
    [slot],
  );
  const storageError = useMemo(
    () =>
      status === "signed-in" && storage === undefined
        ? new Error("The signed-in account has no storage")
        : undefined,
    [status, storage],
  );
  const value = useMemo<ConnectionValue>(
    () => ({ slot, connection, session, background: backgroundFetch, storageError, search }),
    [slot, connection, session, backgroundFetch, storageError, search],
  );
  return createElement(ConnectionContext.Provider, { value }, children);
}
