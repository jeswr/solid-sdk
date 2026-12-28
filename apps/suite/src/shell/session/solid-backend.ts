// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import {
  AmbiguousIssuerError,
  createPodAuth,
  type FetchForOptions,
  type GrantResourceOptions,
  type Identity,
  IssuerNotAuthorizedError,
  OwnershipChangedError,
  type PodAuth,
  type PodAuthOptions,
  ProviderNotIdentifiedError,
  type RefreshTokenGrant,
  type RefreshTokenStore,
  type ResourceGrant,
  UnboundTokenError,
} from "@jeswr/pod-auth";
import {
  type AccountManager,
  createAccountManager,
  RevocationPendingError,
  UnknownAccountError,
  UnlockRefusedError,
} from "@jeswr/pod-auth/accounts";
import { classifyLoginInput, resolveLoginTarget } from "@jeswr/pod-auth/directory";
import {
  type AuthSessionPlugin,
  createNativeCodeDriver,
  createRefreshTokenStore,
  createSecureStore,
  isNativeApp,
  isUnlockRefused,
  MOBILE_REDIRECT_URI,
  type NativeRefreshTokenStore,
  type SecureStore,
  type SecureStorePlugin,
  secureStoreFailure,
  type UnlockRefusal,
  unlockRefusal,
} from "@jeswr/suite-native";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { revalidated } from "@/lib/session/revalidate";
import { CLIENT_ID_URL } from "@/lib/urls";
import { accountNameFromAddress } from "../lib/account-name";
import { ACCOUNTS_KEY, parseAccounts } from "../lib/accounts-store";
import { openSolidLoginPopup, type SolidLoginPopup } from "./solid-popup";
import {
  type NativeUnlockState,
  type SessionBackend,
  type SessionResourceGrant,
  SignInError,
  type SignInHint,
  type SignInOptions,
  type SignOutNotice,
  type SuiteAccount,
} from "./types";

// Capture before authentication starts. Discovery and display reads never attach credentials.
const pristineFetch = globalThis.fetch.bind(globalThis);
export const nativeNotificationPath = "/.notifications/";
export interface SolidBackendOptions {
  /** Tests inject storage or a mock OP's client here; the default is pod-auth's account manager. */
  createManager?: (options: PodAuthOptions) => AccountManager;
  /**
   * The pre-SH-03 single-session core, used only to purge its stored credentials once. Defaults
   * to `createPodAuth` when the manager is the default; tests that inject a manager opt in.
   */
  createLegacyAuth?: (options: PodAuthOptions) => PodAuth;
  resolveTarget?: typeof resolveLoginTarget;
  publicFetch?: typeof fetch;
  openPopup?: (redirectUri: string) => SolidLoginPopup;
  isNativeApp?: () => boolean;
  loadAuthSessionPlugin?: () => Promise<AuthSessionPlugin>;
  createNativeCodeDriver?: typeof createNativeCodeDriver;
  loadSecureStorePlugin?: () => Promise<SecureStorePlugin>;
  /**
   * Whether the user turned on unlock (MOB-P4 S12). Default: the native preference
   * (`SuiteSecureStore.unlockPreference`, sst-72th), off when it cannot be read. Native code
   * enforces that preference on every write, so a page script cannot downgrade it.
   */
  unlockEnabled?: () => boolean | Promise<boolean>;
}

async function loadAuthSessionPlugin(): Promise<AuthSessionPlugin> {
  const { authSessionPlugin } = await import("@jeswr/suite-native/capacitor");
  // A Capacitor plugin proxy answers every property, `then` included, so resolving an async
  // function with it makes `await` call `then()`, which rejects with "SuiteAuthSession.then()
  // is not implemented" (MOB-07 on Android). Resolve with a plain object that delegates instead.
  return {
    authenticate: (options) => authSessionPlugin.authenticate(options),
    cancel: () => authSessionPlugin.cancel(),
  };
}

async function loadSecureStorePlugin(): Promise<SecureStorePlugin> {
  const { secureStorePlugin } = await import("@jeswr/suite-native/capacitor");
  // As above: resolve with a plain delegating object, never the Capacitor proxy itself.
  return {
    takeMigrationNotice: () => secureStorePlugin.takeMigrationNotice(),
    status: () => secureStorePlugin.status(),
    get: (options) => secureStorePlugin.get(options),
    set: (options) => secureStorePlugin.set(options),
    remove: (options) => secureStorePlugin.remove(options),
    clear: () => secureStorePlugin.clear(),
    cancel: () => secureStorePlugin.cancel(),
    unlockPreference: () => secureStorePlugin.unlockPreference(),
    setUnlockPreference: (options) => secureStorePlugin.setUnlockPreference(options),
  };
}

/** pod-auth is built synchronously; the native binding loads on the first token operation. */
function lazySecureStorePlugin(load: () => Promise<SecureStorePlugin>): SecureStorePlugin {
  let loading: Promise<SecureStorePlugin> | undefined;
  const plugin = () => {
    loading ??= load();
    // A failed load is retried on the next operation.
    loading.catch(() => {
      loading = undefined;
    });
    return loading;
  };
  return {
    takeMigrationNotice: async () => (await plugin()).takeMigrationNotice(),
    status: async () => (await plugin()).status(),
    get: async (options) => (await plugin()).get(options),
    set: async (options) => (await plugin()).set(options),
    remove: async (options) => (await plugin()).remove(options),
    clear: async () => (await plugin()).clear(),
    cancel: async () => (await plugin()).cancel(),
    unlockPreference: async () => (await plugin()).unlockPreference(),
    setUnlockPreference: async (options) => (await plugin()).setUnlockPreference(options),
  };
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/u.test(hostname)
  );
}
export function accountId(webId: string): string {
  return `solid:${webId}`;
}
/**
 * Test-build diagnostic for the native e2e harness (MOB-07): records which error a failed sign-in
 * mapped to "failed", as error names and redacted messages only. Off unless the build sets
 * NEXT_PUBLIC_SIGN_IN_DIAGNOSTICS=1; production builds never set it.
 */
export function signInDiagnostic(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth++) {
    // Any word with a scheme, percent-encoding, "@" or a long run of token characters may be
    // a URL, identifier, address or credential; keep only plain words.
    const redact = (text: unknown) =>
      String(text)
        .replace(/\S*[:%@]\S*/gu, "[value]")
        .replace(/[A-Za-z0-9_~+/=.-]{20,}/gu, "[value]")
        .slice(0, 120);
    parts.push(`${redact(current.name)}: ${redact(current.message)}`);
    current = current.cause;
  }
  return parts.length > 0 ? parts.join(" <- ") : typeof error;
}

function recordSignInDiagnostic(error: unknown): void {
  if (process.env.NEXT_PUBLIC_SIGN_IN_DIAGNOSTICS !== "1") return;
  if (typeof document === "undefined") return;
  document.documentElement.dataset.signInFailure = signInDiagnostic(error);
}

/**
 * The person pressed Cancel (or refused) on their provider's own page: OAuth's `access_denied`
 * (RFC 6749 section 4.1.2.1), which the sign-in library throws as is or as another error's cause.
 */
function refusedAtProvider(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if ("error" in current && current.error === "access_denied") return true;
    current = current.cause;
  }
  return false;
}

/** Refused to a reader without an account: the document is there, but it isn't public. */
const refusesVisitors = (status: number) => status === 401 || status === 403;

/**
 * The profile of the account just signed in to answered 401 or 403 when pod-auth read it to check
 * the provider. Only the profile error starts with its address. The library's
 * "Client ID document" failure ends the same way and says nothing about the profile.
 */
function profileRefused(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    const status = /^https?:\/\/\S+ could not be retrieved \((\d{3})\)$/u.exec(
      current.message,
    )?.[1];
    if (current.name === "ReactiveAuthenticationError" && status && refusesVisitors(Number(status)))
      return true;
    current = current.cause;
  }
  return false;
}

function signInFailure(error: unknown): SignInError {
  if (error instanceof SignInError) return error;
  if (error instanceof IssuerNotAuthorizedError) return new SignInError("issuer-not-authorized");
  if (error instanceof ProviderNotIdentifiedError)
    return new SignInError(
      error.reason === "missing" ? "provider-unconfirmed" : "provider-mismatch",
    );
  if (error instanceof UnboundTokenError) return new SignInError("provider-unsupported");
  if (error instanceof AmbiguousIssuerError) return new SignInError("ambiguous-issuer");
  // pod-auth refused to publish over a sign-in another tab committed after this one was decided.
  if (error instanceof OwnershipChangedError) return new SignInError("session-elsewhere");
  // The stored session survives a refused unlock (MOB-P4 S12); signing in again retries it.
  const refusal = unlockRefusal(error);
  if (refusal) return refusedUnlock(refusal);
  // sst-06gd: the native store's key cap counts grants, and pod-auth keeps superseded grants
  // until logout, so a new grant can fail to store after its code was redeemed. Signing out of
  // the account revokes and deletes them all.
  if (secureStoreFailure(error) === "full") return new SignInError("storage-full");
  if (
    error instanceof Error &&
    ["AbortError", "CodeRequestCancelledError", "UserCancelledError"].includes(error.name)
  )
    return new SignInError("cancelled");
  if (refusedAtProvider(error)) return new SignInError("cancelled");
  if (profileRefused(error)) return new SignInError("profile-closed");
  recordSignInDiagnostic(error);
  return new SignInError("failed");
}

/**
 * A refused unlock as a sign-in failure (sst-nmgf): a platform lockout asks the user to unlock
 * the device itself; a cancelled or backgrounded prompt is a cancelled sign-in.
 */
function refusedUnlock(refusal: UnlockRefusal): SignInError {
  return new SignInError(refusal === "lockout" ? "locked-out" : "cancelled");
}

/** An account this tab accepted. Replaced, never mutated, when the account signs in again. */
interface LiveAccount {
  account: SuiteAccount;
  identity: Identity & { webId: string };
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** The address of the document a URL is in, without its fragment. */
function documentOf(url: string): string {
  const document = new URL(url);
  document.hash = "";
  return document.href;
}

/** A URL's origin, or nothing for an unparseable or opaque one. */
function originOf(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}

/**
 * The storages a verified identity offers. Storage roots are containers; an entry that is not one
 * (an LWS storage's identifier) only counts when no container stands beside it.
 */
function storageRoots(identity: Identity): string[] {
  const containers = identity.storages.filter((storage) => storage.endsWith("/"));
  return [...new Set(containers.length ? containers : identity.storages)];
}

/** A display profile being read ahead of its account's restore. */
type EarlyProfile = Promise<Agent | null | undefined>;

/** The storage this device already uses for a WebID's Solid account, if it lists one. */
function rememberedStorage(webId: string): string | undefined {
  try {
    return parseAccounts(localStorage.getItem(ACCOUNTS_KEY)).accounts.find(
      (account) => account.id === accountId(webId),
    )?.storageUrl;
  } catch {
    return undefined;
  }
}

/** Whether a URL resolves inside a storage root (same origin, path under the root). */
function inStorage(url: string, storageUrl: string): boolean {
  try {
    const target = new URL(url);
    const root = new URL(storageUrl);
    return target.origin === root.origin && target.pathname.startsWith(root.pathname);
  } catch {
    return false;
  }
}

/**
 * How long a provider may take to renew one account's session. Longer than the shell waits before
 * it opens, so a slow answer still counts: abandoning a request whose answer is on its way could
 * lose a rotated refresh token.
 */
export const RESTORE_TIMEOUT_MS = 30_000;

/** Set once the pre-SH-03 single-session credentials have been purged from this browser. */
export const LEGACY_PURGED_KEY = "suite.auth.legacy-purged.v1";

/**
 * Grant IDs of discarded sign-ins whose removal from pod-auth is not known to have happened
 * (see `discard`). A grant ID is pod-auth's public name for a grant: no token, key or WebID.
 */
export const PENDING_DISCARDS_KEY = "suite.auth.pending-discards.v1";
const MAX_PENDING_DISCARDS = 32;

/** None where browser storage is blocked or holds something else. */
function pendingDiscards(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PENDING_DISCARDS_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((item) => typeof item === "string").slice(-MAX_PENDING_DISCARDS);
  } catch {
    return [];
  }
}

function setPendingDiscard(grantId: string, pending: boolean): void {
  try {
    const stored = pendingDiscards();
    const others = stored.filter((item) => item !== grantId);
    // Nothing of ours to take back: write nothing.
    if (!pending && others.length === stored.length) return;
    const next = pending ? [...others, grantId].slice(-MAX_PENDING_DISCARDS) : others;
    if (next.length) localStorage.setItem(PENDING_DISCARDS_KEY, JSON.stringify(next));
    else localStorage.removeItem(PENDING_DISCARDS_KEY);
  } catch {
    /* Blocked storage: the removal is best effort for this page only. */
  }
}

const signInAgain = () => new Error("Sign in to continue");

/**
 * Sign-out of a locked account whose unlock was refused (sst-htgg): nothing was revoked or
 * deleted. The shell has already unlisted the account; the grant comes back, still locked, at
 * the next start, where unlocking it and signing out again ends it at the provider too.
 */
export const lockedSignOut: SignOutNotice = {
  notice:
    "Sign-out isn't finished: Solid Suite needs you to unlock it to end your sign-in with your provider. Your sign-in stays locked on this device. Unlock Solid Suite when it next asks, then sign out again.",
  persistent: true,
};

/**
 * Sign-out removed the account here, but its provider did not confirm ending the sign-in (no
 * connection, most often). pod-auth keeps what it needs to try again (sst-6c4a): when the
 * connection comes back, and at each start.
 */
export const pendingSignOut: SignOutNotice = {
  notice:
    "You're signed out on this device. Solid Suite couldn't reach your provider to end your sign-in there too, so it will try again when you're back online.",
};

/**
 * Sign-out removed the account here, but pod-auth met a stored grant of it (an older, superseded
 * one, say) whose unlock was refused only then (review M1). pod-auth keeps that grant, unusable for
 * anything but ending it, and asks again at the next start (sst-6c4a).
 */
export const refusedSignOut: SignOutNotice = {
  notice:
    "You're signed out on this device, but Solid Suite needs you to unlock it to end one or more of your sign-ins with your provider. It will ask again when you next open it.",
  persistent: true,
};

/**
 * Sign-out removed the account here, but a stored grant's token could not be read for a reason
 * other than a refusal (a key invalidated by a biometric change, say), so the grant was purged
 * without being revoked (review M2).
 */
export const unrevokedSignOut: SignOutNotice = {
  notice:
    "You're signed out on this device, but Solid Suite couldn't read one or more of your stored sign-ins to end them with your provider. They may stay active until they expire.",
};

/**
 * Sign-out removed the account here, but its provider refused to end a sign-in and always will, so
 * pod-auth deleted it here without trying again and said so through `onError`.
 */
export const unendedSignOut: SignOutNotice = {
  notice:
    "You're signed out on this device, but your provider wouldn't end one or more of your sign-ins. They may stay active there until they expire.",
};

/**
 * Any number of Solid accounts signed in at once, over pod-auth's account manager: each account
 * has its own pod-auth core, session scope, DPoP key and refresh lock. Every request names its
 * account explicitly (`manager.fetchFor(webId)`); nothing here follows a "current account", so a
 * credential of one account cannot be sent on a request made as another. Requests never start
 * sign-in; only an explicit sign-in owns the popup. No application code reads credentials.
 */
export class SolidBackend implements SessionBackend {
  readonly kind = "solid";
  readonly #options: SolidBackendOptions;
  readonly #publicFetch: typeof fetch;
  readonly #native: boolean;
  /** Numbers refused unlocks in order (MOB-P4 S12), so a sign-in sees only its own. */
  #refusalCount = 0;
  /** Per WebID, the number and kind of the latest refused unlock of one of its grants. */
  readonly #refusals = new Map<string, { at: number; refusal: UnlockRefusal }>();
  /** How many stored sign-ins pod-auth has deleted here without their provider ending them. */
  #unended = 0;
  /** The native secure store under the refresh-token adapter, to dismiss a pending unlock. */
  #secureStore: SecureStore | undefined;
  /** The adapter itself, to re-gate held tokens when the unlock preference changes. */
  #nativeTokens: NativeRefreshTokenStore | undefined;
  /** Per WebID, the last grant whose read the user refused to unlock and nothing has read since. */
  readonly #locked = new Map<string, RefreshTokenGrant>();
  /** Per WebID, how many token reads were refused and how many failed otherwise. */
  readonly #readFailures = new Map<string, { refused: number; failed: number }>();
  /** The native refresh-token store as pod-auth sees it, once the manager exists. */
  #tokens: RefreshTokenStore | undefined;
  readonly #listeners = new Set<(accountId?: string) => void>();
  readonly #live = new Map<string, LiveAccount>();
  /** Advances on each sign-out or expiry of a WebID, fencing work that started before it. */
  readonly #epochs = new Map<string, number>();
  /** The grant each WebID's last ended session here held; it is never revived in this tab. */
  readonly #ended = new Map<string, string | undefined>();
  #manager: AccountManager | undefined;
  /** Per pod-auth core, how many open `grantResource` handles hold each resource grant. */
  readonly #grantHolders = new WeakMap<PodAuth, Map<ResourceGrant, number>>();
  #restoring: Promise<SuiteAccount[]> | undefined;
  /** Whether the latest restore round has finished; only then may `again` start another. */
  #restoreSettled = false;
  readonly #restoredListeners = new Set<(account: SuiteAccount) => void>();
  /** WebIDs whose grant the provider or storage refused: ended, not merely unchecked. */
  readonly #lapsed = new Set<string>();
  /** The WebIDs pod-auth still remembered when the latest restore round finished. */
  #remembered: ReadonlySet<string> | undefined;
  #legacyPurge: Promise<void> | undefined;
  #attempt: AbortController | undefined;
  /** The sign-in attempt that is authorizing now; only it may open the sign-in window. */
  #authorizing: AbortController | undefined;
  /** The attempt that already received the sign-in window: each attempt gets it once. */
  #windowFor: AbortController | undefined;
  #popup: SolidLoginPopup | undefined;
  #nativeDriver: PodAuthOptions["ui"]["getCode"] | undefined;
  #redirectUri = "";
  #insecure = false;

  constructor(options: SolidBackendOptions = {}) {
    this.#options = options;
    this.#native = (options.isNativeApp ?? isNativeApp)();
    const transport = options.publicFetch ?? pristineFetch;
    this.#publicFetch = (input, init) =>
      transport(input, { ...revalidated(input, init), credentials: "omit" });
  }

  #epoch(webId: string): number {
    return this.#epochs.get(webId) ?? 0;
  }

  /**
   * Record each refused unlock: pod-auth's account manager restores every core quietly and
   * reports none. A later successful read or write for the WebID clears its record.
   */
  #watchUnlock(store: RefreshTokenStore): RefreshTokenStore {
    const watched: RefreshTokenStore = {
      ...store,
      // pod-auth passes its restore's signal; the native store abandons the read and dismisses
      // its prompt when it aborts (sst-nmgf).
      get: async (grant, options) => {
        try {
          const token = await (options === undefined
            ? store.get(grant)
            : store.get(grant, options));
          this.#locked.delete(grant.webId);
          return token;
        } catch (error) {
          const refusal = unlockRefusal(error);
          const failures = this.#failures(grant.webId);
          if (refusal && options?.signal?.aborted) {
            // Abandoned, not refused: the user gave no answer, so nothing counts it as a refusal
            // or cancels a sign-in over it. The grant is still unread, so a sign-in of its WebID
            // asks to unlock it before any login.
            this.#locked.set(grant.webId, grant);
            throw error;
          }
          if (refusal) {
            this.#refusalCount += 1;
            this.#refusals.set(grant.webId, { at: this.#refusalCount, refusal });
            this.#locked.set(grant.webId, grant);
            failures.refused += 1;
          } else {
            failures.failed += 1;
          }
          this.#readFailures.set(grant.webId, failures);
          throw error;
        }
      },
      set: async (grant, token) => {
        await store.set(grant, token);
        this.#locked.delete(grant.webId);
      },
    };
    this.#tokens = watched;
    return watched;
  }

  locked(account: SuiteAccount): boolean {
    return this.#locked.has(account.webId);
  }

  /** A copy of the WebID's read-failure counts. */
  #failures(webId: string): { refused: number; failed: number } {
    return { refused: 0, failed: 0, ...this.#readFailures.get(webId) };
  }

  /**
   * MOB-P4 S12: before a new login for a WebID whose stored grant stayed locked, ask to unlock
   * it again. Only a successful read lets the login go on: a refusal cancels (a lockout says
   * so), so a refused unlock never leads to a login over that grant. Any other storage failure
   * reports the store as unavailable once and forgets the record, so the next attempt can sign
   * in. Cancelling the attempt dismisses the prompt (sst-nmgf): the read carries the attempt's
   * signal, and the native store abandons it and dismisses its prompt on abort. True when a
   * recorded grant was read (unlocked) now, false when none was recorded.
   */
  async #unlock(webId: string, signal: AbortSignal): Promise<boolean> {
    const grant = this.#locked.get(webId);
    if (!grant || !this.#tokens) return false;
    let stop = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
      stop = () => reject(new SignInError("cancelled"));
      signal.addEventListener("abort", stop, { once: true });
    });
    try {
      await Promise.race([this.#tokens.get(grant, { signal }), aborted]);
      return true;
    } catch (error) {
      if (error instanceof SignInError) throw error;
      const refusal = unlockRefusal(error);
      if (refusal) throw refusedUnlock(refusal);
      this.#locked.delete(webId);
      throw new SignInError("unavailable");
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  #createNativeTokens(): NativeRefreshTokenStore {
    const store = createSecureStore(
      lazySecureStorePlugin(this.#options.loadSecureStorePlugin ?? loadSecureStorePlugin),
    );
    this.#secureStore = store;
    this.#nativeTokens = createRefreshTokenStore(store, {
      unlock:
        this.#options.unlockEnabled ??
        // A build whose native code predates the preference cannot gate by it: off.
        (() => store.unlockPreference().catch(() => false)),
    });
    return this.#nativeTokens;
  }

  /**
   * Whether refresh tokens are gated behind Face ID, a fingerprint or the passcode, as the
   * native preference holds it (sst-72th), and whether the device can check user presence at all
   * (`status().userPresence`, sst-e090): without a screen lock nothing is gated whatever the
   * preference says. A status that cannot be read counts as unavailable. Undefined outside the
   * native app.
   */
  async nativeUnlock(): Promise<NativeUnlockState | undefined> {
    if (!this.#native) return undefined;
    this.#accounts();
    const store = this.#secureStore as SecureStore;
    const [enabled, available] = await Promise.all([
      store.unlockPreference(),
      store.status().then(
        (status) => status.available && status.userPresence,
        () => false,
      ),
    ]);
    return { enabled, available };
  }

  /**
   * Turn unlock on or off for a Settings toggle (sst-72th). The native app stores the preference
   * and asks the user to confirm turning it off; a refused prompt rejects with its code
   * (`isUnlockRefused`) and changes nothing. Once it changed, every token held in memory is
   * rewritten under it at once. A token that cannot be rewritten now (signed out elsewhere, a
   * failed write) is left to its next write, which native code gates by the new preference.
   */
  async setNativeUnlock(enabled: boolean): Promise<void> {
    if (!this.#native) throw new SignInError("unavailable");
    this.#accounts();
    await (this.#secureStore as SecureStore).setUnlockPreference(enabled);
    await this.#nativeTokens?.regate().catch(() => undefined);
  }

  #accounts(): AccountManager {
    if (this.#manager) return this.#manager;
    if (typeof location === "undefined") throw new SignInError("unavailable");
    this.#insecure =
      !this.#native && process.env.NODE_ENV !== "production" && isLoopback(location.hostname);
    this.#redirectUri = this.#native
      ? MOBILE_REDIRECT_URI
      : new URL("/auth/callback.html", location.origin).href;
    const options: PodAuthOptions = {
      // Native identity stays on the public deployment, independently of the local WebView origin.
      clientId: this.#native
        ? CLIENT_ID_URL
        : this.#insecure
          ? { dynamicRegistration: true }
          : new URL("/.well-known/solid-client-id.jsonld", location.origin).href,
      redirectUri: this.#redirectUri,
      allowInsecureLoopback: this.#insecure,
      // Pod roots are publicly readable on Community Solid Server, so waiting for a 401 would read
      // the owner's own pod as a visitor's and report it as read-only.
      preemptive: true,
      onError: () => {
        this.#unended += 1;
      },
      // The scheme callback is accepted only with pod-auth's explicit native opt-in.
      ...(this.#native ? { nativeRedirect: true as const } : {}),
      // CSS's standard subscription service is outside the pod folder. Pin its path in
      // application policy; service descriptions cannot grant sibling paths or origins.
      ...(this.#native ? { boundary: { storageEndpoints: [nativeNotificationPath] } } : {}),
      // MOB-P4 S12: on native the refresh token lives in the platform secure store, gated when
      // the device supports user presence and the user turned unlock on. pod-auth moves a token
      // an earlier build left in IndexedDB there on first read. The web keeps IndexedDB.
      ...(this.#native
        ? {
            refreshTokens: this.#watchUnlock(this.#createNativeTokens()),
          }
        : {}),
      ui: {
        getWebId: async () => {
          throw new SignInError("invalid-url");
        },
        // Every core shares this UI. Requests are non-interactive, so only the one explicit
        // sign-in attempt (one popup at a time) can reach it; restore and anything else fail.
        // The window belongs to the attempt that opened it and serves it once: a second code
        // flow during the same attempt (another account's core) is refused, and the window
        // closes with the attempt.
        getCode: async (url, requestSignal) => {
          const owner = this.#authorizing;
          if (
            !owner ||
            owner.signal.aborted ||
            this.#windowFor === owner ||
            (!this.#native && !this.#popup) ||
            url.searchParams.get("prompt")?.split(/\s+/u).includes("none")
          )
            throw new SignInError("cancelled");
          this.#windowFor = owner;
          const signal = AbortSignal.any([requestSignal, owner.signal]);
          if (this.#native) {
            if (!this.#nativeDriver) {
              const plugin = await (this.#options.loadAuthSessionPlugin ?? loadAuthSessionPlugin)();
              this.#nativeDriver = (this.#options.createNativeCodeDriver ?? createNativeCodeDriver)(
                { plugin, redirectUri: this.#redirectUri, returns: "callback" },
              );
            }
            if (signal.aborted || this.#authorizing !== owner) throw new SignInError("cancelled");
            return this.#nativeDriver(url, signal);
          }
          if (!this.#popup) throw new SignInError("cancelled");
          return this.#popup.getCode(url, signal);
        },
      },
    };
    const manager = (this.#options.createManager ?? createAccountManager)(options);
    void this.#purgeLegacySessions(options);
    manager.on("expired", (webId) => {
      this.#lapsed.add(webId);
      this.#drop(webId);
    });
    // Logout in another tab, retirement or replacement: drop every account whose exact grant
    // the manager no longer holds.
    manager.on("change", () => {
      for (const { identity } of [...this.#live.values()])
        if (!this.#holds(identity)) this.#drop(identity.webId);
    });
    // Sign-outs their provider has not confirmed yet: no session is involved, so no app waits.
    if (typeof window !== "undefined")
      window.addEventListener?.("online", () => {
        void manager.finishSignOuts?.().catch(() => undefined);
      });
    this.#manager = manager;
    return manager;
  }

  /**
   * Once per browser profile: revoke and delete the credentials the single-session backend kept
   * in pod-auth's unscoped namespace for this client, which the account manager never reads. The
   * legacy core has its own namespace and storage, so this cannot touch the manager's sessions.
   * It never prompts; a failure is logged and retried on a later start, never surfaced.
   */
  #purgeLegacySessions(options: PodAuthOptions): Promise<void> {
    if (this.#legacyPurge) return this.#legacyPurge;
    const create =
      this.#options.createLegacyAuth ?? (this.#options.createManager ? undefined : createPodAuth);
    const storage = (() => {
      try {
        return globalThis.localStorage;
      } catch {
        return undefined;
      }
    })();
    const done = () => {
      try {
        return storage?.getItem(LEGACY_PURGED_KEY) === "1";
      } catch {
        return false;
      }
    };
    if (!create || done()) {
      this.#legacyPurge = Promise.resolve();
      return this.#legacyPurge;
    }
    this.#legacyPurge = (async () => {
      let legacy: PodAuth | undefined;
      try {
        legacy = create({
          clientId: options.clientId,
          redirectUri: options.redirectUri,
          ...(options.allowInsecureLoopback ? { allowInsecureLoopback: true } : {}),
          ...(options.nativeRedirect ? { nativeRedirect: true as const } : {}),
          ui: {
            getWebId: async () => {
              throw new SignInError("cancelled");
            },
            getCode: async () => {
              throw new SignInError("cancelled");
            },
          },
        });
        // Unscoped logout revokes and deletes every grant catalogued in the legacy namespace,
        // including superseded ones that no longer have a pointer; it is a no-op when empty.
        await legacy.logout();
        try {
          storage?.setItem(LEGACY_PURGED_KEY, "1");
        } catch {
          /* Without storage the purge repeats harmlessly on the next start. */
        }
      } catch (error) {
        console.warn("Legacy Solid session cleanup failed; it will be retried", {
          name: error instanceof Error ? error.name : typeof error,
        });
      } finally {
        legacy?.dispose?.();
      }
    })();
    return this.#legacyPurge;
  }

  /** The one-time legacy cleanup started with this backend's first use (resolved if none). */
  legacyCleanup(): Promise<void> {
    return this.#legacyPurge ?? Promise.resolve();
  }

  /** The manager still holds this exact grant (WebID, issuer and grant ID). */
  #holds(identity: Identity): boolean {
    return (
      this.#manager
        ?.accounts()
        .some(
          (held) =>
            held.webId === identity.webId &&
            held.issuer === identity.issuer &&
            held.grantId === identity.grantId,
        ) ?? false
    );
  }

  /**
   * Remove a discarded sign-in's grant from pod-auth. The grant ID is recorded first and taken
   * back only once the manager no longer holds the grant, so a removal that fails, or that the
   * page never gets to run, is retried by `restoreAll` on a later start.
   */
  #removeDiscarded(identity: Identity & { webId: string }): void {
    const { grantId } = identity;
    if (grantId) setPendingDiscard(grantId, true);
    const settle = () => {
      // The manager forgets the stored session before it revokes, and itself tries a failed
      // revocation again. A failed forget keeps the record.
      if (grantId && !this.#holds(identity)) setPendingDiscard(grantId, false);
    };
    void this.#manager?.remove(identity.webId).then(settle, settle);
  }

  /** End the shell session of one account; other accounts are untouched. */
  #drop(webId: string): void {
    this.#epochs.set(webId, this.#epoch(webId) + 1);
    const id = accountId(webId);
    const live = this.#live.get(id);
    if (live) this.#ended.set(webId, live.identity.grantId);
    // A refused grant also ends an account that was listed but never live, without waiting for
    // the rest of the round it was checked in.
    if (!this.#live.delete(id) && !this.#lapsed.has(webId)) return;
    for (const listener of [...this.#listeners]) {
      try {
        listener(id);
      } catch {
        /* Observers cannot interrupt authentication. */
      }
    }
  }

  /** The public profile, read without credentials, for display only. */
  async #agent(webId: string, signal = AbortSignal.timeout(5_000)): Promise<Agent> {
    const { dataset } = await fetchRdf(webId, {
      fetch: this.#publicFetch,
      signal,
      maxBytes: 1_048_576,
    });
    return new Agent(webId, dataset, DataFactory);
  }

  /**
   * Start reading the profiles of the accounts about to be restored, beside pod-auth's own
   * checks instead of after them. Only the name and photo shown for an account come from here:
   * pod-auth reads the profile itself for every decision about the session. Each read ends in the
   * profile, in null when it took too long to be worth another try, or in nothing.
   */
  async #profilesAhead(manager: AccountManager, ahead: Map<string, EarlyProfile>) {
    try {
      for (const { webId, live } of (await manager.remembered?.()) ?? []) {
        if (live || ahead.has(webId) || this.#ended.has(webId)) continue;
        const limit = AbortSignal.timeout(5_000);
        ahead.set(
          webId,
          this.#agent(webId, limit).catch(() => (limit.aborted ? null : undefined)),
        );
      }
    } catch {
      /* Each account reads its own profile once it is restored. */
    }
  }

  /** `early` is a read already under way (see `#profilesAhead`). */
  async #profile(account: SuiteAccount, early?: EarlyProfile): Promise<void> {
    try {
      const read = await early;
      if (read === null) return;
      const agent = read ?? (await this.#agent(account.webId));
      try {
        // Not `agent.name`: without a name in the profile it is the end of the WebID ("card").
        account.name = agent.vcardFn?.trim() || agent.foafName?.trim() || account.name;
      } catch {
        /* Malformed display metadata cannot undo verified authentication. */
      }
      try {
        const photo = agent.photoUrl && new URL(agent.photoUrl);
        if (
          photo &&
          !photo.username &&
          !photo.password &&
          (photo.protocol === "https:" ||
            (this.#insecure && photo.protocol === "http:" && isLoopback(photo.hostname)))
        )
          account.photoUrl = photo.href;
      } catch {
        /* An invalid avatar is optional. */
      }
    } catch {
      /* Verified claims and storage roots remain usable when display metadata is unavailable. */
    }
  }

  /**
   * The storage to use for a verified identity: the one this device already uses for the account,
   * else its only one, else the one the person picks now. Nothing when none of these gives an
   * answer. The suite never picks among several pods itself, nor moves an account to the one
   * left when its own is gone from the profile: new data would go there without a word.
   */
  async #selectStorage(
    identity: Identity,
    signal?: AbortSignal,
    choose?: SignInOptions["chooseStorage"],
  ): Promise<string | undefined> {
    const { webId } = identity;
    const storages = storageRoots(identity);
    if (!webId || !storages.length) return undefined;
    const used = rememberedStorage(webId);
    if (used !== undefined && storages.includes(used)) return used;
    if (used === undefined && storages.length === 1) return storages[0];
    if (!choose || !signal) return undefined;
    // Signing in is done: its window must not cover the question.
    this.#popup?.close();
    this.#popup = undefined;
    const picked = signal.aborted
      ? undefined
      : await choose({ webId, storages }, signal).catch(() => undefined);
    if (picked !== undefined && storages.includes(picked) && !signal.aborted) return picked;
    if (this.#holds(identity)) await this.#manager?.remove(webId).catch(() => undefined);
    throw new SignInError("cancelled");
  }

  /**
   * Accept a verified identity as a shell account on the storage selected for it. Never invent a
   * pod from the issuer or WebID path: an identity without a storage is signed out again (only
   * this grant) and refused. `epoch` is the WebID's epoch when the work began, and `early` a read
   * of its public profile already under way.
   */
  async #accept(
    identity: Identity,
    epoch: number,
    storageUrl: string | undefined,
    early?: EarlyProfile,
  ): Promise<SuiteAccount> {
    const webId = identity.webId;
    if (!webId || !storageUrl) {
      // An account listed here whose storage left its profile keeps its grant: it shows as
      // ended, and signing in again asks which of those left to use.
      const undecided =
        webId && storageRoots(identity).length > 0 && rememberedStorage(webId) !== undefined;
      if (webId && !undecided && this.#holds(identity))
        await this.#manager?.remove(webId).catch(() => undefined);
      throw new SignInError(
        webId && !storageRoots(identity).length ? "no-storage" : "invalid-identity",
      );
    }
    const account: SuiteAccount = {
      id: accountId(webId),
      kind: "solid",
      webId,
      issuer: identity.issuer,
      storageUrl,
      name: accountNameFromAddress(webId, storageUrl),
    };
    await this.#profile(account, early);
    // A sign-out, expiry or replacement while display metadata loaded wins.
    if (this.#epoch(webId) !== epoch || !this.#holds(identity)) throw new SignInError("cancelled");
    this.#live.set(account.id, { account, identity: { ...identity, webId } });
    this.#lapsed.delete(webId);
    return account;
  }

  /**
   * The account for a WebID that is not live here but whose session pod-auth holds or can still
   * restore without UI, or nothing. Start-up restore runs once per page, so this retries it for
   * the one account being signed in before any authorization window opens.
   */
  async #revive(
    webId: string,
    signal: AbortSignal,
    choose: SignInOptions["chooseStorage"],
  ): Promise<SuiteAccount | undefined> {
    const manager = this.#accounts();
    const epoch = this.#epoch(webId);
    const discarded = pendingDiscards();
    // A grant whose session ended here (its storage refused it, say) needs a new sign-in, and
    // so does one whose sign-in was discarded and is still to be removed.
    const find = (identities: readonly Identity[]) =>
      identities.find(
        (identity) =>
          identity.webId === webId &&
          this.#holds(identity) &&
          !(this.#ended.has(webId) && this.#ended.get(webId) === identity.grantId) &&
          !discarded.includes(identity.grantId ?? ""),
      );
    const held = manager.accounts();
    let identity = find(held);
    // Never retried for a WebID whose session ended in this tab. pod-auth's single-account
    // restore (sst-ab8d) leaves every other core alone, so it runs whatever else is live. A
    // manager without it can only restore every remembered core at once, and restoring a live
    // core starts a new session epoch for it: in-flight and relay-scoped requests of that
    // account fail, and a failed restore releases it. So that retry runs only while no core is.
    const restore = manager.restore?.bind(manager);
    const single = restore
      ? async () => {
          const restored = await restore(webId, { timeoutMs: RESTORE_TIMEOUT_MS });
          return restored ? [restored] : [];
        }
      : held.length === 0 && this.#live.size === 0
        ? () => manager.restoreAll({ timeoutMs: RESTORE_TIMEOUT_MS })
        : undefined;
    if (!identity && single && !this.#ended.has(webId)) {
      const store = this.#secureStore;
      let stop = () => {};
      const aborted = new Promise<never>((_resolve, reject) => {
        stop = () => {
          reject(new SignInError("cancelled"));
          // The restore may be asking to unlock this account's grant: dismiss that prompt, as
          // `#unlock` does (sst-nmgf). A dismissed read is a refusal and keeps the grant.
          void store?.cancel().catch(() => undefined);
        };
        signal.addEventListener("abort", stop, { once: true });
      });
      try {
        identity = find(await Promise.race([single(), aborted]));
      } catch (error) {
        if (error instanceof SignInError) throw error;
        return undefined;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    }
    if (!identity || signal.aborted) return undefined;
    // Declining to pick a storage cancels the sign-in instead of starting a new login.
    const storageUrl = await this.#selectStorage(identity, signal, choose);
    try {
      return await this.#accept(identity, epoch, storageUrl);
    } catch {
      return undefined;
    }
  }

  /**
   * Every remembered account whose session pod-auth can still renew, without any UI. Each has its
   * own limit and is reported as it lands, so a provider that never answers holds up no other
   * account. `again` starts another round for the accounts that are not live, unless one is
   * still under way; it never touches a live one, and never revives a session that ended here.
   */
  restoreAll(
    onRestored?: (account: SuiteAccount) => void,
    { again = false }: { again?: boolean } = {},
  ): Promise<SuiteAccount[]> {
    if (!this.#options.createManager && typeof window === "undefined") return Promise.resolve([]);
    if (onRestored) {
      // A repeated call (StrictMode) also hears of what the first one already restored.
      for (const { account } of this.#live.values()) onRestored(account);
      this.#restoredListeners.add(onRestored);
    }
    if (!this.#restoring || (again && this.#restoreSettled)) {
      this.#restoreSettled = false;
      const restoring = (async () => {
        let manager: AccountManager;
        try {
          manager = this.#accounts();
        } catch (error) {
          // It cannot start here (say, an address it refuses), so no later check can succeed.
          this.#remembered = new Set();
          throw error;
        }
        const epochs = new Map(this.#epochs);
        const taken = new Map<string | null, Promise<SuiteAccount | null>>();
        const take = (identity: Identity) => {
          const { webId } = identity;
          const live = this.#live.get(accountId(webId ?? ""));
          let account = taken.get(webId);
          if (!account) {
            account =
              again && (live || this.#ended.has(webId ?? ""))
                ? Promise.resolve(live?.account ?? null)
                : accept(identity);
            taken.set(webId, account);
          }
          return account;
        };
        const discarded = pendingDiscards();
        const accept = async (identity: Identity) => {
          const { webId, grantId } = identity;
          // A discarded sign-in whose removal did not complete (it failed, or the page
          // closed first) is not listed or revived; its removal is tried again.
          if (webId && grantId && discarded.includes(grantId)) {
            this.#ended.set(webId, grantId);
            this.#removeDiscarded({ ...identity, webId });
            return null;
          }
          const account = await this.#selectStorage(identity)
            .then((storageUrl) =>
              this.#accept(
                identity,
                epochs.get(webId ?? "") ?? 0,
                storageUrl,
                ahead.get(webId ?? ""),
              ),
            )
            .catch(() => null);
          if (account) for (const listener of [...this.#restoredListeners]) listener(account);
          return account;
        };
        const ahead = new Map<string, EarlyProfile>();
        // Later rounds are repeated in the background, where nobody waits for a name.
        if (!again) void this.#profilesAhead(manager, ahead);
        const identities = await manager.restoreAll({
          timeoutMs: RESTORE_TIMEOUT_MS,
          onRestored: (identity) => void take(identity),
          keepLive: again,
        });
        const accounts = await Promise.all(identities.map(take));
        const remembered = await manager.remembered?.();
        this.#remembered = remembered && new Set(remembered.map(({ webId }) => webId));
        return accounts.filter((account) => account !== null);
      })();
      this.#restoring = restoring;
      const settle = () => {
        if (this.#restoring !== restoring) return false;
        this.#restoreSettled = true;
        this.#restoredListeners.clear();
        return true;
      };
      void restoring.then(settle, () => {
        if (settle()) this.#restoring = undefined;
      });
    }
    // A repeated call (StrictMode) reports only accounts that are still live.
    return this.#restoring.then((accounts) =>
      accounts.filter((account) => this.#live.get(account.id)?.account === account),
    );
  }

  /**
   * pod-auth still remembers this account's session and nothing here ended or refused it: its
   * grant was not rejected by the provider, its storage did not refuse it, and no unlock was
   * declined. Its provider could not be reached, or did not answer in time.
   */
  unverified({ id, webId }: SuiteAccount): boolean {
    return (
      !this.#live.has(id) &&
      !this.#lapsed.has(webId) &&
      !this.#ended.has(webId) &&
      !this.#locked.has(webId) &&
      (this.#remembered?.has(webId) ?? true)
    );
  }

  /** Every account with a stored grant, this tab's or another's, restorable or not. */
  async storedAccounts(): Promise<SuiteAccount[]> {
    if (!this.#options.createManager && typeof window === "undefined") return [];
    const pointers = (await this.#accounts().remembered?.()) ?? [];
    return pointers.map(({ webId }) => {
      const id = accountId(webId);
      return (
        this.#live.get(id)?.account ?? {
          id,
          webId,
          name: webId,
          // The pointer names no storage, and nothing may be read or cleaned up under a guess.
          storageUrl: webId,
          kind: "solid",
        }
      );
    });
  }

  async restore(): Promise<SuiteAccount | null> {
    const accounts = await this.restoreAll();
    const active = this.#manager?.active()?.webId;
    return accounts.find((account) => account.webId === active) ?? accounts[0] ?? null;
  }

  /**
   * Sign in to one more account without signing any other out. A WebID that already has a live
   * session here is returned at once, without authorization; any other sign-in authorizes in a
   * fresh pod-auth session scope with its own DPoP key.
   */
  async signIn(hint: SignInHint, options: SignInOptions = {}): Promise<SuiteAccount> {
    const input = "issuer" in hint ? hint.issuer : hint.webId;
    const insecure =
      !this.#native &&
      typeof location !== "undefined" &&
      process.env.NODE_ENV !== "production" &&
      isLoopback(location.hostname);
    if (classifyLoginInput(input, { allowInsecureLoopback: insecure }) === "invalid")
      throw new SignInError("invalid-url");
    if (options.signal?.aborted) throw new SignInError("cancelled");
    if (this.#attempt) throw new SignInError("in-progress");
    const choose = options.chooseStorage;
    const attempt = new AbortController();
    const onAbort = () => {
      attempt.abort(options.signal?.reason);
      const popup = this.#popup;
      this.#popup = undefined;
      popup?.close();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    this.#attempt = attempt;
    try {
      const manager = this.#accounts();
      if (!this.#native)
        this.#popup = (this.#options.openPopup ?? openSolidLoginPopup)(this.#redirectUri);
      // Cancelling this attempt must not cancel the independently restoring sessions.
      let cancelRestore = () => {};
      const cancelled = new Promise<never>((_resolve, reject) => {
        cancelRestore = () => reject(new SignInError("cancelled"));
        attempt.signal.addEventListener("abort", cancelRestore, { once: true });
        if (attempt.signal.aborted) cancelRestore();
      });
      // sst-c9cf: only a refusal for the account this attempt may land in cancels it. A refused
      // refresh of an account that was already live here (its own prompt) is not about it.
      const since = this.#refusalCount;
      const liveAtStart = new Set([...this.#live.values()].map(({ identity }) => identity.webId));
      try {
        await Promise.race([this.restoreAll(), cancelled]);
      } catch (error) {
        if (error instanceof SignInError) throw error;
        /* A failed restore leaves no live account; signing in can still proceed. */
      } finally {
        attempt.signal.removeEventListener("abort", cancelRestore);
      }
      attempt.signal.throwIfAborted();
      // MOB-P4 S12: the manager restores each core quietly, so a refused unlock surfaces only
      // in the store's record. Refusing unlock cancels the sign-in and keeps the stored grant for
      // a later unlock, instead of replacing it with a new login. A WebID sign-in checks its own
      // WebID; a provider address could land in any account that was not live when it began.
      const refused = (webId?: string) => {
        for (const [refusedId, { at, refusal }] of this.#refusals)
          if (
            at > since &&
            (webId === undefined ? !liveAtStart.has(refusedId) : refusedId === webId)
          )
            throw refusedUnlock(refusal);
      };
      refused("issuer" in hint ? undefined : hint.webId);
      let target: Awaited<ReturnType<typeof resolveLoginTarget>>;
      // Only an account ID names a profile, and only its own document's answer counts: a provider
      // address, or a sign-in service that refuses to be looked up, says nothing about one.
      const profile =
        "webId" in hint &&
        classifyLoginInput(input, { allowInsecureLoopback: insecure }) === "webid"
          ? documentOf(input.trim())
          : undefined;
      let profileClosed = false;
      try {
        target = await (this.#options.resolveTarget ?? resolveLoginTarget)(input, {
          fetch: async (request, init) => {
            const response = await this.#publicFetch(request, init);
            if (profile !== undefined && documentOf(requestUrl(request)) === profile)
              profileClosed =
                !response.redirected &&
                (!response.url || documentOf(response.url) === profile) &&
                refusesVisitors(response.status);
            return response;
          },
          signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(15_000)]),
          allowInsecureLoopback: this.#insecure,
        });
      } catch {
        if (attempt.signal.aborted) throw new SignInError("cancelled");
        throw new SignInError(profileClosed ? "profile-closed" : "invalid-url");
      }
      // Preserve the field's meaning: a provider address must resolve to an issuer, and vice versa.
      if ("issuer" in hint ? target.kind !== "issuer" : target.kind !== "webid")
        throw new SignInError("invalid-url");
      attempt.signal.throwIfAborted();
      if (target.kind === "webid") {
        // Switching to an account whose session is still valid needs no authorization.
        const live = this.#live.get(accountId(target.webId));
        if (live && this.#holds(live.identity)) return live.account;
        refused(target.webId);
        // A remembered session that did not restore at start-up (offline, say) may still renew.
        const revived = await this.#revive(target.webId, attempt.signal, choose);
        if (revived) return revived;
        attempt.signal.throwIfAborted();
        refused(target.webId);
        // An account whose unlock was refused earlier asks again here. Once unlocked, its stored
        // grant restores (sst-ab8d) instead of being replaced by a new login; only a manager
        // without single-account restore, while another account is live, still needs one.
        if (await this.#unlock(target.webId, attempt.signal)) {
          attempt.signal.throwIfAborted();
          const unlocked = await this.#revive(target.webId, attempt.signal, choose);
          if (unlocked) return unlocked;
          refused(target.webId);
        }
        attempt.signal.throwIfAborted();
      }
      // A provider-address sign-in is an explicit new login: it may land in an account whose
      // unlock was refused and replace that grant, as signing in from scratch always has. Only
      // a refusal during this attempt (a start-up restore it raced, say) cancels it.
      if (target.kind === "issuer") refused();
      this.#authorizing = attempt;
      const identity = await manager.add(
        target.kind === "webid" ? { webId: target.webId } : { issuer: target.issuer },
        { signal: attempt.signal },
      );
      this.#authorizing = undefined;
      // A provider address could not know its account in advance, so an account that was live
      // when the attempt began was exempt above. If the login landed in an account whose unlock
      // the user refused during this attempt, that refusal still wins: the sign-in reports it
      // instead of surfacing a session over the grant the user just declined to unlock. The new
      // grant is stored by then and took the old one's place, so it is removed too: left behind,
      // the next start would open the account by itself.
      if (target.kind === "issuer" && identity.webId) {
        const { webId, grantId } = identity;
        try {
          refused(webId);
        } catch (refusal) {
          this.#drop(webId);
          this.#ended.set(webId, grantId);
          this.#removeDiscarded({ ...identity, webId });
          throw refusal;
        }
      }
      const epoch = this.#epoch(identity.webId ?? "");
      // Cancelling still reaches the question which storage to use. After it, display metadata
      // is best effort and cannot abandon an already committed session.
      const storageUrl = await this.#selectStorage(identity, attempt.signal, choose);
      return await this.#accept(identity, epoch, storageUrl);
    } catch (error) {
      throw signInFailure(error);
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
      this.#popup?.close();
      this.#popup = undefined;
      this.#attempt = undefined;
      this.#authorizing = undefined;
    }
  }

  /**
   * Sign out of this account only: its scope's credentials and key; other accounts stay. On
   * native, a grant that stayed locked asks to unlock first (sst-htgg); if that is refused, the
   * grant is kept and the returned notice says so.
   */
  async signOut(account: SuiteAccount): Promise<SignOutNotice | undefined> {
    if (account.kind !== "solid" || account.id !== accountId(account.webId)) return undefined;
    // A check read its grant and only its provider did not answer: nothing is left to unlock.
    const checked = this.#remembered?.has(account.webId) === true && this.unverified(account);
    // Fence pending work first, so nothing can bring the removed account back.
    this.#epochs.set(account.webId, this.#epoch(account.webId) + 1);
    this.#live.delete(account.id);
    this.#lapsed.add(account.webId);
    this.#attempt?.abort();
    const manager =
      this.#manager ??
      (this.#options.createManager || typeof location !== "undefined"
        ? this.#accounts()
        : undefined);
    if (!manager) return undefined;
    const { webId } = account;
    // pod-auth's logout reads every stored grant of the WebID, superseded ones included. It keeps
    // one it could not revoke (`RevocationPendingError`), but purges one whose token can never be
    // read (review M1, M2). Each read failure during a removal is noticed, so sign-out never
    // reports a clean end over it.
    let pending = false;
    let refused = false;
    let unreadable = false;
    let unended = false;
    /** False when the manager does not know the account. */
    const end = async (work: () => Promise<void>) => {
      const before = this.#failures(webId);
      const unendedBefore = this.#unended;
      try {
        await work();
        this.#locked.delete(webId);
        return true;
      } catch (error) {
        if (error instanceof UnknownAccountError) return false;
        if (!(error instanceof RevocationPendingError)) throw error;
        pending = true;
        return true;
      } finally {
        const after = this.#failures(webId);
        refused ||= after.refused > before.refused;
        unreadable ||= after.failed > before.failed;
        unended ||= this.#unended > unendedBefore;
      }
    };
    const remove = () => end(() => manager.remove(webId));
    try {
      // sst-htgg: revoking a grant at the issuer needs its refresh token, and pod-auth purges a
      // grant whose read is refused without revoking it. So a locked grant is unlocked first, and
      // a refused unlock ends here: the grant stays stored, still gated, instead of being dropped
      // while the issuer keeps it alive.
      if (!(await this.#unlockToSignOut(account.webId))) return lockedSignOut;
      // Not live here (another tab signed it in, or its check got no answer): `forget` drops its
      // pointer, then revokes and purges its scope, without asking its provider for a session first.
      // Only two cases still restore it, within a limit: a native grant that no check has read, so
      // that a refused unlock keeps it (sst-htgg), and a manager without `forget`. pod-auth's
      // single-account restore leaves every other core alone (sst-cf30).
      if (!(await remove())) {
        let removed = false;
        if (!manager.forget || (this.#native && !checked)) {
          const before = this.#failures(webId);
          const limit = { timeoutMs: RESTORE_TIMEOUT_MS };
          if (manager.restore) await manager.restore(webId, limit).catch(() => null);
          else await manager.restoreAll(limit).catch(() => []);
          // That restore asked to unlock this grant and was refused: keep it, as above. Counting
          // refusals as well catches one whose record a concurrent read already cleared.
          if (this.#locked.has(webId) || this.#failures(webId).refused > before.refused)
            return lockedSignOut;
          removed = await remove();
        }
        const forget = manager.forget?.bind(manager);
        if (!removed && forget) await end(() => forget(webId));
      }
    } catch (error) {
      // pod-auth asked to unlock before it changed anything: the account and its grant stay.
      if (error instanceof UnlockRefusedError) return lockedSignOut;
      throw error;
    }
    // The restore above cannot bring the account back: its epoch advanced first.
    if (refused) return refusedSignOut;
    if (pending) return pendingSignOut;
    if (unreadable) return unrevokedSignOut;
    if (unended) return unendedSignOut;
    return undefined;
  }

  /**
   * Whether sign-out may go on for a WebID whose stored grant stayed locked: true when there is
   * no such grant or the user unlocks it now (the adapter then keeps the token in memory, so
   * the revocation that follows reads it without a second prompt). Only a refused unlock
   * (`cancelled`, `background`, `lockout`) returns false. Any other storage failure lets
   * sign-out go on: that token cannot be read, so it cannot be revoked from here either way;
   * if the removal's own read fails too, sign-out returns `unrevokedSignOut` (review M2).
   */
  async #unlockToSignOut(webId: string): Promise<boolean> {
    const grant = this.#locked.get(webId);
    if (!grant || !this.#tokens) return true;
    try {
      await this.#tokens.get(grant);
      return true;
    } catch (error) {
      if (isUnlockRefused(error)) return false;
      this.#locked.delete(webId);
      return true;
    }
  }

  /**
   * Remove a sign-in the accounts provider discarded after pod-auth had committed it (a
   * sign-out won while its profile loaded, say). Left alone, its grant would stay stored but
   * unlisted and `restoreAll` would list the account again after a reload. Only the exact
   * account a sign-in or restore returned is removed: a later sign-in of the same WebID is
   * another object, and so is kept. Nothing is reported through `onExpired`, because the
   * provider does not list the account. The removal is recorded until it is known to have
   * happened (`#removeDiscarded`), so one that fails or never runs is retried after a reload.
   */
  discard(account: SuiteAccount): void {
    const live = this.#live.get(account.id);
    if (live?.account !== account) return;
    const { webId } = live.identity;
    // Fence pending work first, as sign-out does.
    this.#epochs.set(webId, this.#epoch(webId) + 1);
    this.#live.delete(account.id);
    // The removal below is queued behind pod-auth's lock, and the manager lists the grant
    // until then: a sign-in of this WebID meanwhile must authorize anew, not revive it.
    this.#ended.set(webId, live.identity.grantId);
    // Another tab may already have removed or replaced the grant: that one is not ours to end.
    if (!this.#holds(live.identity)) return;
    this.#removeDiscarded(live.identity);
  }

  /**
   * Another tab signed this account out: let go of it here at once, and never take it up again.
   * The tabs share one stored grant. Ending that is for the tab that signs out, which may still
   * be saving open documents with it, or for the next start.
   */
  signedOutElsewhere(account: SuiteAccount): void {
    const { id, webId } = account;
    this.#epochs.set(webId, this.#epoch(webId) + 1);
    this.#lapsed.add(webId);
    const live = this.#live.get(id);
    if (!live) return;
    this.#live.delete(id);
    this.#ended.set(webId, live.identity.grantId);
  }

  /** The exact live account and grant this handle was made for, or nothing. */
  #check(account: SuiteAccount, live: LiveAccount | undefined): live is LiveAccount {
    return (
      live !== undefined &&
      account.kind === "solid" &&
      account.id === accountId(account.webId) &&
      this.#live.get(account.id) === live &&
      live.account.webId === account.webId &&
      live.account.issuer === account.issuer &&
      live.account.storageUrl === account.storageUrl &&
      this.#holds(live.identity)
    );
  }

  fetchFor(account: SuiteAccount, options?: FetchForOptions): typeof fetch {
    // Bind to the grant live now: a later sign-in of the same account gets a new handle.
    const live = this.#live.get(account.id);
    // Snapshot the build-selected origins; callers cannot mutate a handle's grants later. An
    // empty list grants nothing extra, so it takes the plain non-interactive path.
    const origins = options?.extraResourceOrigins?.length
      ? [...options.extraResourceOrigins]
      : undefined;
    const extra = new Set(origins?.map(originOf).filter((origin) => origin !== undefined));
    let scoped: typeof fetch | undefined;
    return async (input, init) => {
      if (!this.#check(account, live) || !this.#manager) throw signInAgain();
      const { webId, issuer } = live.identity;
      let transport: typeof fetch;
      try {
        // Both name the account: neither follows the manager's active account. Only a request
        // to one of the extra origins uses the scoped fetch: pod-auth's scoped fetch sends every
        // other URL through the account's interactive fetch, and requests never start sign-in.
        const target = originOf(requestUrl(input));
        if (!origins || target === undefined || !extra.has(target))
          transport = this.#manager.fetchFor(webId, { interactive: false });
        else {
          scoped ??= this.#manager
            .authFor(webId)
            .fetchFor({ webId, issuer }, { extraResourceOrigins: origins });
          transport = scoped;
        }
      } catch {
        throw signInAgain();
      }
      let response: Response;
      try {
        response = await transport(input, revalidated(input, init));
      } catch (error) {
        // A scoped handle is bound to its core's session epoch; make a fresh one next time.
        if (transport === scoped) scoped = undefined;
        throw error;
      }
      if (!this.#check(account, live)) throw signInAgain();
      // The account's own storage refused its credentials, and requests never prompt: the
      // session needs a new sign-in. Elsewhere a 401 is just that resource's answer.
      if (response.status === 401 && inStorage(requestUrl(input), live.account.storageUrl))
        this.#drop(webId);
      return response;
    };
  }

  async grantResource(
    account: SuiteAccount,
    url: string,
    options?: GrantResourceOptions,
  ): Promise<SessionResourceGrant> {
    const live = this.#live.get(account.id);
    if (!this.#check(account, live) || !this.#manager) throw signInAgain();
    const core = this.#manager.authFor(live.identity.webId);
    const revokeResource = core.revokeResource?.bind(core);
    if (!core.grantResource || !revokeResource)
      throw new Error("Opening shared resources isn't available here");
    // pod-auth checks the click, the signed-in account and the address before recording it,
    // so nothing is awaited before it: the click's activation must still be live.
    const grant = await (options ? core.grantResource(url, options) : core.grantResource(url));
    // pod-auth returns the identical grant object for a URL an existing grant covers, and a
    // revocation ends it for every holder (sst-3f71): count this core's holders of each grant
    // and revoke only when the last handle lets go.
    const holders = this.#grantHolders.get(core) ?? new Map<ResourceGrant, number>();
    this.#grantHolders.set(core, holders);
    holders.set(grant, (holders.get(grant) ?? 0) + 1);
    let held = true;
    const revoke = () => {
      if (!held) return;
      held = false;
      const left = (holders.get(grant) ?? 1) - 1;
      if (left > 0) {
        holders.set(grant, left);
        return;
      }
      holders.delete(grant);
      // pod-auth removes by root. A later session may have a new grant for the same URL.
      if (!core.grants || core.grants().includes(grant)) revokeResource(grant);
    };
    if (!this.#check(account, live)) {
      revoke();
      throw signInAgain();
    }
    return { revoke };
  }

  /** Called with the shell account ID whose session ended. */
  onExpired(cb: (accountId?: string) => void): () => void {
    this.#listeners.add(cb);
    return () => {
      this.#listeners.delete(cb);
    };
  }
}
