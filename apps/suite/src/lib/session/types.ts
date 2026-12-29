// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { GrantResourceOptions } from "@jeswr/pod-auth";
import type { SessionResourceGrant } from "@/shell/session/types";
import type { SolidExtensionState } from "./extension-session";

interface SessionAccount {
  readonly webId: string;
  readonly displayName: string;
  readonly storageUrl: string;
  readonly fetch: typeof globalThis.fetch;
  /** Change events or focus-driven revalidation for resources in the storage. */
  subscribe(listener: (url: string) => void): () => void;
  /**
   * False once this session's account was switched away or signed out, which can precede the
   * React commit that replaces it (its `fetch` then throws). Absent: always live.
   */
  active?(): boolean;
  /** A save already started in this app may finish during the short closing grace.
   * It still belongs to the same live account. Calling this never extends the grace. */
  canFinishSave?(): boolean;
  /**
   * The person asked to try a save again after its app closed ("Try again" of `reportUnsaved`):
   * `fetch` sends for another while. False, and nothing is sent, once this session has ended.
   */
  resume?(): boolean;
}

export interface DemoPodSession extends SessionAccount {
  readonly mode: "demo";
  /** Settles once the demo has been made in this browser, which its first answer waits for. */
  made?(): Promise<unknown>;
  reset(): Promise<void>;
}

export interface ExtensionPodSession extends SessionAccount {
  readonly mode: "extension";
  /** Page reads of public profiles/indexes, always without credentials. */
  readonly publicFetch: typeof globalThis.fetch;
  disconnect(): Promise<void>;
}

export interface SolidPodSession extends SessionAccount {
  readonly mode: "solid";
  readonly accountId?: string;
  readonly publicFetch: typeof globalThis.fetch;
  /**
   * Let `fetch` use this account for one resource or container on another person's storage,
   * until sign-out. Call only from the click on a consent screen that names the address, or, for
   * an exact address the person agreed to before, through `lib/other-pods/agreements.ts`.
   */
  readonly grantResource?: (
    url: string,
    options?: GrantResourceOptions,
  ) => Promise<SessionResourceGrant>;
}

export type PodSession = DemoPodSession | ExtensionPodSession | SolidPodSession;

export type SessionResult =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "ready"; session: PodSession }
  | { status: "error"; mode: PodSession["mode"]; error: unknown };

export type SessionState = SessionResult & {
  extension: SolidExtensionState;
  connectExtension(): Promise<void>;
  extensionError?: unknown;
};
