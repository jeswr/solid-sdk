// AUTHORED-BY Claude Opus 5.5
"use client";

import type { AccountManager } from "@jeswr/pod-auth/accounts";
import type { DescriptionCache } from "@jeswr/storage-capabilities";
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { Search } from "../search/types.js";
import type { Connection, ConnectionSnapshot, Slot, SuiteAdapters } from "./connection.js";
import type { ProfileData } from "./profile.js";

/** The Client ID Document the app signs in with (A-21, ADR-004 D7). */
export interface ClientIdInfo {
  /** The document URL, normally `<origin>/.well-known/solid-client-id.jsonld`. */
  url?: string;
  name?: string;
  logo?: string;
}

export type SessionStatus = "restoring" | "signed-out" | "signed-in" | "expired";

/** A signed-in account (00-sdk-assumptions §2). Names and avatars come from `useProfile`. */
export interface Account {
  webId: string;
  issuer: string;
  /** `storages[0]` is the default storage. */
  storages: string[];
  protocol: "solid" | "lws";
}

export interface Session {
  status: SessionStatus;
  /** The active account; undefined unless `status === "signed-in"`. */
  account?: Account;
  /**
   * Authenticated for the active account. While `expired` it rejects with
   * `SessionExpiredError`; while signed out or restoring it sends no credentials.
   */
  fetch: typeof fetch;
  /**
   * WebIDs whose session expired and that have not signed in again or been dismissed, including
   * inactive accounts. Offer `signIn({ webId })` for each (A-3, non-blocking re-auth).
   */
  expired: readonly string[];
  /** Runs pod-auth login without dropping other accounts. Defaults to the provider's `idp`. */
  signIn(options?: { issuer?: string; webId?: string }): Promise<void>;
  /** Signs out the active account, or every account with `all`. While expired: dismisses it. */
  signOut(options?: { all?: boolean }): Promise<void>;
  /** Forget an expiry without signing in again (all of them without an argument). */
  dismissExpired(webId?: string): void;
}

/**
 * The provider's services: created once per provider and never replaced, so nothing that depends
 * on them (above all the active connection) is rebuilt when shell state changes (review M1).
 */
export interface ServicesValue {
  manager: AccountManager;
  adapters: SuiteAdapters;
  cache: DescriptionCache;
  profiles: ProfileCache;
  gate: Slot;
  adopt(connection: Connection): void;
  release(connection: Connection): void;
  dismissExpired(webId?: string): void;
  /** The WebID whose expiry is the active one now, read at call time. */
  activeExpired(): string | null;
}

/** Shell state that changes over the provider's life (the provider's outer component). */
export interface ShellValue {
  restoring: boolean;
  expired: readonly string[];
  activeExpired: string | null;
  idp: string | undefined;
  /** Memoised by its fields, not by the identity of the prop object. */
  clientId: ClientIdInfo;
  selfRegistration: boolean;
  storageUrl: string | undefined;
}

/** Per-account-session state below the accounts boundary. */
export interface ConnectionValue {
  slot: Slot;
  connection: Connection | null;
  session: Session;
  /** The session's non-interactive fetch: rejects while expired, anonymous while signed out. */
  background: typeof fetch;
  /** Set when the active account has no storage to connect to. */
  storageError: Error | undefined;
  search: Search;
}

/** Profile reads cached per (session fetch, WebID); `invalidate` makes every reader reload. */
export class ProfileCache {
  readonly #entries = new WeakMap<typeof globalThis.fetch, Map<string, Promise<ProfileData>>>();
  readonly #versions = new Map<string, number>();
  readonly #listeners = new Set<() => void>();

  get(
    fetch: typeof globalThis.fetch,
    webId: string,
    read: SuiteAdapters["readProfile"],
  ): Promise<ProfileData> {
    let entries = this.#entries.get(fetch);
    if (entries === undefined) {
      entries = new Map();
      this.#entries.set(fetch, entries);
    }
    let entry = entries.get(webId);
    if (entry === undefined) {
      entry = read(webId, { fetch });
      const cached = entries;
      // A failed read is not remembered: the next reader tries again.
      entry.catch(() => {
        if (cached.get(webId) === entry) cached.delete(webId);
      });
      entries.set(webId, entry);
    }
    return entry;
  }

  invalidate(fetch: typeof globalThis.fetch, webId: string): void {
    this.#entries.get(fetch)?.delete(webId);
    this.#versions.set(webId, this.version(webId) + 1);
    for (const listener of [...this.#listeners]) listener();
  }

  version(webId: string): number {
    return this.#versions.get(webId) ?? 0;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
}

export const ServicesContext = createContext<ServicesValue | null>(null);
export const ShellContext = createContext<ShellValue | null>(null);
export const ConnectionContext = createContext<ConnectionValue | null>(null);

export function useServices(): ServicesValue {
  const services = useContext(ServicesContext);
  if (services === null) throw new Error("Suite hooks must be used inside a <SuiteSdkProvider>");
  return services;
}

export function useShell(): ShellValue {
  const shell = useContext(ShellContext);
  if (shell === null) throw new Error("Suite hooks must be used inside a <SuiteSdkProvider>");
  return shell;
}

export function useConnectionValue(): ConnectionValue {
  const value = useContext(ConnectionContext);
  if (value === null) throw new Error("Suite hooks must be used inside a <SuiteSdkProvider>");
  return value;
}

const IDLE: ConnectionSnapshot = {
  status: "connecting",
  refreshing: false,
  attempt: 0,
  outbox: null,
  hasInbox: false,
};
const idleStore = { subscribe: () => () => {}, snapshot: () => IDLE };

/** The connection's render snapshot; the idle snapshot without one (or outside a provider). */
export function useConnectionSnapshot(connection: Connection | null | undefined) {
  const store = useMemo(() => connection ?? idleStore, [connection]);
  return useSyncExternalStore(store.subscribe, store.snapshot, idleStore.snapshot);
}
