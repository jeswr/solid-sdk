// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import type { FetchForOptions, GrantResourceOptions } from "@jeswr/pod-auth";
import { en } from "@jeswr/suite-i18n";
export interface SuiteAccount {
  id: string;
  webId: string;
  name: string;
  photoUrl?: string;
  storageUrl: string;
  issuer?: string;
  /** "extension": the session comes from the Solid browser extension (window.solid). */
  kind: "demo" | "solid" | "extension";
}
export type SessionStatus = "loading" | "signed-out" | "ready" | "expired";
export type SignInHint = { issuer: string } | { webId: string };
/** Which of the storages a verified WebID names the suite should use. */
export interface StorageChoice {
  webId: string;
  /** Two or more storage roots, in the order the profile gave them. */
  storages: readonly string[];
}
export interface SignInOptions {
  signal?: AbortSignal;
  /**
   * Ask the person which storage to use, when their WebID names several and none was chosen on
   * this device before. Resolves to nothing when they decline, which cancels the sign-in.
   */
  chooseStorage?(choice: StorageChoice, signal: AbortSignal): Promise<string | undefined>;
}
/** Local sign-out completed, but a shared session may remain in another tab. */
export interface SignOutNotice {
  /** English text, also the fallback where no translator is in reach. */
  notice: string;
  /** The same text in the suite catalog, when it has one. */
  message?: "account.extensionStillConnected";
  /** Asks the person to do something: shown until they close it, never timed out. */
  persistent?: boolean;
}
/**
 * Local sign-out is complete and the account can go at once; a check that is still running
 * (it never rejects) may add a notice afterwards.
 */
export interface SignOutPending {
  later: Promise<SignOutNotice | undefined>;
}
// biome-ignore lint/suspicious/noConfusingVoidType: Existing backends return Promise<void> when no notice is needed.
export type SignOutResult = void | SignOutNotice | SignOutPending;
/** Ends this resource grant on the account that issued it. */
export interface SessionResourceGrant {
  revoke(): void;
}
export interface SessionBackend {
  kind: SuiteAccount["kind"];
  /**
   * "remove": this backend's sessions cannot be renewed from the suite, so an account whose
   * session is lost or not restored is signed out and removed instead of shown as expired.
   */
  readonly whenExpired?: "remove";
  restore(): Promise<SuiteAccount | null>;
  /**
   * Every account this backend can restore at once; backends without it restore one.
   * `onRestored` hears of each account as soon as it is live, before slower ones have settled.
   * `again` tries the accounts that are not live once more, leaving live ones alone.
   */
  restoreAll?(
    onRestored?: (account: SuiteAccount) => void,
    options?: { again?: boolean },
  ): Promise<SuiteAccount[]>;
  /**
   * Whether this account's session is remembered but could not be checked (no connection, or
   * a provider that did not answer), rather than ended. Read once a restore has settled.
   */
  unverified?(account: SuiteAccount): boolean;
  /**
   * Whether this account's sign-in is still on this device but was not unlocked (the prompt for
   * Face ID, a fingerprint or the passcode was dismissed), rather than ended.
   */
  locked?(account: SuiteAccount): boolean;
  /**
   * Every account this backend holds a stored sign-in for, whichever tab made it and whether or
   * not it restored. "Sign out of all accounts" ends these too.
   */
  storedAccounts?(): Promise<SuiteAccount[]>;
  signIn(hint: SignInHint, options?: SignInOptions): Promise<SuiteAccount>;
  signOut(account: SuiteAccount): Promise<SignOutResult>;
  /**
   * Another tab signed this account out: let go of its session here and settle nothing else. A
   * backend with this method has its sign-outs recorded, shared with other tabs, and finished on
   * a later start when the tab closed first.
   */
  signedOutElsewhere?(account: SuiteAccount): void;
  fetchFor(account: SuiteAccount, options?: FetchForOptions): typeof fetch;
  /**
   * Let this account open one resource or container on another person's storage, for this
   * session only. Call only from the click on a consent screen that names the address, or with
   * `agreedBefore` for an exact address in this account's kept agreements.
   */
  grantResource?(
    account: SuiteAccount,
    url: string,
    options?: GrantResourceOptions,
  ): Promise<SessionResourceGrant>;
  /**
   * Release the session of a sign-in whose result the provider discarded. Never called for an
   * account the provider still maps to this backend.
   */
  discard?(account: SuiteAccount): void;
  /**
   * `cb(accountId)` ends that account's session only (its grant ended, or another account
   * replaced it); the backend's other sessions stay. A call without an ID ends every session
   * this backend holds.
   */
  onExpired(cb: (accountId?: string) => void): () => void;
  /**
   * Whether this device gates sign-ins behind Face ID, a fingerprint or the passcode (MOB-P4
   * S12, sst-72th), and whether this device can (a screen lock or biometrics is set up);
   * undefined where the backend has no native secure store.
   */
  nativeUnlock?(): Promise<NativeUnlockState | undefined>;
  /** Change that preference; turning it off asks the device owner to confirm. */
  setNativeUnlock?(enabled: boolean): Promise<void>;
}

/** The native unlock preference and whether the device can honour it (sst-e090). */
export interface NativeUnlockState {
  /** The stored preference. */
  enabled: boolean;
  /**
   * Whether the device can check user presence (a screen lock or biometrics is set up). When it
   * cannot, nothing is gated whatever the preference holds, so Settings offers no toggle.
   */
  available: boolean;
}

/** The native unlock preference as Settings sees it (sst-e090). */
export interface NativeUnlockControl {
  /** The stored preference and device support, or undefined outside the native app. */
  get(): Promise<NativeUnlockState | undefined>;
  /** Rejects, changing nothing, when the device owner refuses to confirm. */
  set(enabled: boolean): Promise<void>;
}
/** English text for logs and errors; the sign-in page translates by code (`signin.errors`). */
const signInMessages = en.signin.errors;
export class SignInError extends Error {
  readonly code: keyof typeof signInMessages;
  constructor(code: keyof typeof signInMessages) {
    super(signInMessages[code]);
    this.name = "SignInError";
    this.code = code;
  }
}
