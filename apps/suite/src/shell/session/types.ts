// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import type { FetchForOptions } from "@jeswr/pod-auth";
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
export interface SignInOptions {
  signal?: AbortSignal;
}
/** Local sign-out completed, but a shared session may remain in another tab. */
export interface SignOutNotice {
  notice: string;
}
// biome-ignore lint/suspicious/noConfusingVoidType: Existing backends return Promise<void> when no notice is needed.
export type SignOutResult = void | SignOutNotice;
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
  signIn(hint: SignInHint, options?: SignInOptions): Promise<SuiteAccount>;
  signOut(account: SuiteAccount): Promise<SignOutResult>;
  fetchFor(account: SuiteAccount, options?: FetchForOptions): typeof fetch;
  /**
   * Let this account open one resource or container on another person's storage, for this
   * session only. Call only from the click on a consent screen that names the address.
   */
  grantResource?(account: SuiteAccount, url: string): Promise<SessionResourceGrant>;
  /**
   * Release the session of a sign-in whose result the provider discarded. Never called for an
   * account the provider still maps to this backend.
   */
  discard?(account: SuiteAccount): void;
  /**
   * Called when sessions are lost. With `lost`, only that account's session is gone (another
   * account replaced it); without it, every session of this backend is gone.
   */
  onExpired(cb: (lost?: SuiteAccount) => void): () => void;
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
