// AUTHORED-BY Claude Fable 5.2
/**
 * The shell's session over the Solid browser extension (bwc.2 I4): the account the extension
 * already holds, reached through `window.solid`. The suite never sees a token.
 *
 * Everything read from `window.solid` is a page-forgeable hint. Grants are copied into plain,
 * validated values before use, reads are bounded, and the extension's worker stays the only
 * gate on every request. The suite holds no credential to renew, so a session whose grant is
 * gone (revoked, expired, another profile, extension removed) is reported through `onExpired`
 * and the accounts provider removes the account (`whenExpired`).
 */
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { boundedRead } from "../../lib/session/bounded-read";
import {
  chooseSession,
  type ExtensionPodSessionDeps,
  ExtensionSessionError,
  isLiveStorageGrant,
  openExtensionSession,
  requestStorageAccess,
} from "../../lib/session/extension-pod-session";
import {
  detectSolidExtension,
  type ExtensionWindow,
  readSolidExtension,
  type SolidExtensionApi,
  type SolidExtensionGrant,
  subscribeSolidExtension,
} from "../../lib/session/extension-session";
import type { ExtensionPodSession } from "../../lib/session/types";
import { ACCOUNTS_KEY, parseAccounts } from "../lib/accounts-store";
import type { SessionBackend, SignInHint, SignInOptions, SuiteAccount } from "./types";

type BackendWindow = ExtensionWindow & NonNullable<ExtensionPodSessionDeps["window"]>;

export interface ExtensionBackendDeps {
  /** Defaults to the browser window; absent during server rendering. */
  readonly window?: BackendWindow;
  readonly storage?: Pick<Storage, "getItem">;
  /** The page's own fetch, for the public profile read (always without credentials). */
  readonly fetch?: typeof globalThis.fetch;
  readonly fetchRdf?: (
    url: string,
    options: { fetch: typeof globalThis.fetch },
  ) => Promise<{ dataset: DatasetCore }>;
}

interface Held {
  readonly win: BackendWindow;
  readonly api: SolidExtensionApi;
  readonly account: SuiteAccount;
  grant: SolidExtensionGrant;
  session: ExtensionPodSession;
  /** Fences the session's fetch: cleared when the session is replaced, lost or signed out. */
  token: { live: boolean };
  stop(): void;
  timer?: unknown;
}

const READ_MS = 5000;
/** The permanent stub announces before the worker's first state reply arrives. */
const STATE_MS = 1500;
/** Browsers clamp timers to a signed 32-bit delay; P30D exceeds it, so re-check in chunks. */
const MAX_TIMER_MS = 2_147_483_647;
const MAX_GRANTS = 64;
const MAX_TARGETS = 64;

export function extensionAccountId(webId: string): string {
  return `extension:${webId}`;
}

/** Copies one page-supplied grant into plain values, or drops it when its shape is wrong. */
function readGrant(value: unknown): SolidExtensionGrant | undefined {
  try {
    if (typeof value !== "object" || value === null) return undefined;
    const { grantId, dataClass, modes, purpose, expiresAt, targets } = value as Record<
      string,
      unknown
    >;
    if (
      typeof grantId !== "string" ||
      typeof dataClass !== "string" ||
      typeof expiresAt !== "number" ||
      !Number.isFinite(expiresAt) ||
      !Array.isArray(modes) ||
      !Array.isArray(targets)
    )
      return undefined;
    const copied: SolidExtensionGrant["targets"][number][] = [];
    for (const target of targets.slice(0, MAX_TARGETS)) {
      if (typeof target !== "object" || target === null) continue;
      const { url, kind } = target as Record<string, unknown>;
      if (typeof url === "string" && (kind === "container" || kind === "instance"))
        copied.push({ url, kind });
    }
    return {
      grantId,
      dataClass,
      modes: modes.filter((mode): mode is string => typeof mode === "string"),
      purpose: typeof purpose === "string" ? purpose : null,
      expiresAt,
      targets: copied,
    };
  } catch {
    return undefined;
  }
}

/** True when the page shows a binding for a WebID this browser does not list. */
function bindingMoved(win: BackendWindow, remembered: ReadonlySet<string>): boolean {
  // readSolidExtension never throws: it reads the page-realm properties inside its own guard.
  const { granted, webId } = readSolidExtension(win);
  return granted && typeof webId === "string" && !remembered.has(webId);
}

export class ExtensionBackend implements SessionBackend {
  readonly kind = "extension";
  readonly whenExpired = "remove";
  private held: Held | undefined;
  private signingIn: Promise<SuiteAccount> | undefined;
  private checking: Promise<void> | undefined;
  private again = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: ExtensionBackendDeps = {}) {}

  private win(): BackendWindow | undefined {
    return (
      this.deps.window ??
      (typeof window === "undefined" ? undefined : (window as unknown as BackendWindow))
    );
  }

  /** WebIDs of the extension accounts this browser already lists. */
  private remembered(): Set<string> {
    try {
      const storage = this.deps.storage ?? localStorage;
      return new Set(
        parseAccounts(storage.getItem(ACCOUNTS_KEY))
          .accounts.filter((account) => account.kind === "extension")
          .map((account) => account.webId),
      );
    } catch {
      return new Set();
    }
  }

  private async grants(
    win: BackendWindow,
    api: SolidExtensionApi,
    signal?: AbortSignal,
  ): Promise<SolidExtensionGrant[]> {
    const listGrants = api.listGrants;
    if (typeof listGrants !== "function") throw new ExtensionSessionError("unavailable");
    const raw: unknown = await boundedRead(async () => listGrants.call(api), READ_MS, signal, win);
    if (!Array.isArray(raw)) throw new ExtensionSessionError("unavailable");
    const grants: SolidExtensionGrant[] = [];
    for (const item of raw.slice(0, MAX_GRANTS)) {
      const grant = readGrant(item);
      if (grant) grants.push(grant);
    }
    return grants;
  }

  private async liveGrant(
    win: BackendWindow,
    api: SolidExtensionApi,
    signal?: AbortSignal,
  ): Promise<SolidExtensionGrant> {
    const grants = await this.grants(win, api, signal);
    const grant = chooseSession(grants);
    if (grant) return grant;
    throw new ExtensionSessionError(
      grants.some((candidate) => isLiveStorageGrant(candidate, Date.now()))
        ? "no-storage"
        : "not-granted",
    );
  }

  private async open(
    win: BackendWindow,
    api: SolidExtensionApi,
    grant: SolidExtensionGrant,
    token: { live: boolean },
    signal?: AbortSignal,
  ): Promise<ExtensionPodSession> {
    const { fetch, fetchRdf } = this.deps;
    const session = await openExtensionSession(api, {
      window: win,
      grant,
      isCurrent: () => token.live,
      ...(signal && { signal }),
      ...(fetch && { fetch }),
      ...(fetchRdf && { fetchRdf }),
    });
    // The helper validates the storage root and has parsed the WebID as a URL. The WebID is
    // persisted and shown, so it must also be http(s).
    if (!/^https?:$/.test(new URL(session.webId).protocol)) {
      token.live = false;
      throw new ExtensionSessionError("unavailable");
    }
    return session;
  }

  /** True while the page still shows this account's binding on the same `window.solid`. */
  private bound(held: Held): boolean {
    try {
      const state = readSolidExtension(held.win);
      return state.granted && state.webId === held.account.webId && held.win.solid === held.api;
    } catch {
      return false;
    }
  }

  private arm(held: Held): void {
    held.win.clearTimeout(held.timer);
    held.timer = held.win.setTimeout(
      () => void this.check(),
      Math.max(0, Math.min(held.grant.expiresAt - Date.now(), MAX_TIMER_MS)),
    );
  }

  private detach(held: Held): void {
    held.stop();
    held.win.clearTimeout(held.timer);
    this.held = undefined;
  }

  private release(held: Held): void {
    this.detach(held);
    held.token.live = false;
  }

  private hold(
    win: BackendWindow,
    api: SolidExtensionApi,
    grant: SolidExtensionGrant,
    session: ExtensionPodSession,
    token: { live: boolean },
  ): SuiteAccount {
    if (this.held) this.release(this.held);
    const account: SuiteAccount = {
      id: extensionAccountId(session.webId),
      webId: session.webId,
      name: session.displayName,
      storageUrl: session.storageUrl,
      kind: "extension",
    };
    // Re-made on the extension's state messages, on focus, and by a timer at `expiresAt` (I4).
    const held: Held = {
      win,
      api,
      account,
      grant,
      session,
      token,
      stop: subscribeSolidExtension(() => void this.check(), win),
    };
    this.held = held;
    this.arm(held);
    return { ...account };
  }

  private lose(held: Held): void {
    if (this.held !== held) return;
    this.release(held);
    for (const listener of [...this.listeners]) listener();
  }

  /** Re-makes the session decision. A changed binding is acted on at once, even mid-read. */
  private check(): Promise<void> {
    const held = this.held;
    if (!held) return Promise.resolve();
    if (!this.bound(held)) {
      this.lose(held);
      return Promise.resolve();
    }
    if (this.checking) {
      this.again = true;
      return this.checking;
    }
    this.checking = (async () => {
      do {
        this.again = false;
        await this.verify();
      } while (this.again);
    })().finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  private async verify(): Promise<void> {
    const held = this.held;
    if (!held) return;
    let grant: SolidExtensionGrant | undefined;
    try {
      grant = chooseSession(await this.grants(held.win, held.api));
    } catch {
      // A slow or failed read keeps a session whose grant is unexpired: the worker still
      // gates every request, and the next state message, focus or timer checks again.
      if (!this.bound(held) || held.grant.expiresAt <= Date.now()) this.lose(held);
      // Kept: re-arm, or a grant longer than one timer chunk is never checked again.
      else if (this.held === held) this.arm(held);
      return;
    }
    if (this.held !== held) return;
    if (!grant || !this.bound(held)) return this.lose(held);
    if (JSON.stringify(grant) === JSON.stringify(held.grant)) return this.arm(held);
    // A renewed or replaced grant: keep the account only when it still names the same storage.
    const token = { live: true };
    let session: ExtensionPodSession;
    try {
      session = await this.open(held.win, held.api, grant, token);
    } catch {
      return this.lose(held);
    }
    if (this.held !== held) {
      token.live = false;
      return;
    }
    if (
      session.webId !== held.account.webId ||
      session.storageUrl !== held.account.storageUrl ||
      !this.bound(held)
    ) {
      token.live = false;
      return this.lose(held);
    }
    held.token.live = false;
    held.token = token;
    held.session = session;
    held.grant = grant;
    this.arm(held);
  }

  private async connect(signal?: AbortSignal): Promise<SuiteAccount> {
    const win = this.win();
    if (!win || !readSolidExtension(win).present) throw new ExtensionSessionError("unavailable");
    const api = win.solid as SolidExtensionApi;
    let grant: SolidExtensionGrant | undefined;
    // A usable grant the person already approved needs no second consent window.
    if (readSolidExtension(win).granted)
      grant = await this.liveGrant(win, api, signal).catch(() => undefined);
    if (!grant) {
      signal?.throwIfAborted();
      // Called in the same task as the click when ungranted: the extension requires a gesture.
      if ((await requestStorageAccess(api)) !== true)
        throw new ExtensionSessionError("not-granted");
      signal?.throwIfAborted();
      grant = await this.liveGrant(win, api, signal);
    }
    const token = { live: true };
    const session = await this.open(win, api, grant, token, signal);
    return this.hold(win, api, grant, session, token);
  }

  /** The hint is ignored: the extension, not the page, says which account this origin has. */
  signIn(_hint?: SignInHint, options?: SignInOptions): Promise<SuiteAccount> {
    this.signingIn ??= this.connect(options?.signal).finally(() => {
      this.signingIn = undefined;
    });
    return this.signingIn;
  }

  /** Resolves once this origin shows a binding, or false when none appears in time. */
  private granted(win: BackendWindow): Promise<boolean> {
    if (readSolidExtension(win).granted) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer: unknown;
      const finish = (value: boolean) => {
        stop();
        win.clearTimeout(timer);
        resolve(value);
      };
      const stop = subscribeSolidExtension(() => {
        if (readSolidExtension(win).granted) finish(true);
      }, win);
      timer = win.setTimeout(() => finish(readSolidExtension(win).granted), STATE_MS);
    });
  }

  /**
   * Never opens a consent window. Only an extension account this browser already lists is
   * restored, and only for the same WebID with a live read+write storage grant that has a
   * usable root. A definite answer that the account is gone (another WebID, no live storage
   * grant) returns null and the provider drops the remembered account. Anything that may be
   * transient (no extension or binding seen in time, a slow or failed read) throws instead,
   * so the provider keeps the account as expired rather than wiping it.
   */
  async restore(): Promise<SuiteAccount | null> {
    const win = this.win();
    if (!win) return null;
    const remembered = this.remembered();
    if (!remembered.size) return null;
    const token = { live: true };
    try {
      if (!(await detectSolidExtension(500, win)) || !(await this.granted(win)))
        throw new ExtensionSessionError("unavailable");
      const api = win.solid as SolidExtensionApi;
      const webId = readSolidExtension(win).webId;
      if (!webId || !remembered.has(webId)) return null;
      const grant = await this.liveGrant(win, api);
      const session = await this.open(win, api, grant, token);
      if (session.webId !== webId) {
        token.live = false;
        return null;
      }
      return this.hold(win, api, grant, session, token);
    } catch (error) {
      token.live = false;
      if (
        error instanceof ExtensionSessionError &&
        (error.code === "not-granted" || error.code === "no-storage")
      )
        return null;
      // The extension moved to another WebID mid-restore: a definite answer, too.
      if (bindingMoved(win, remembered)) return null;
      throw error;
    }
  }

  /**
   * Ends this origin's binding (I6); the extension's own account stays signed in. A session
   * that is already lost, or a binding that now belongs to another profile, is left alone.
   */
  async signOut(account: SuiteAccount): Promise<void> {
    const held = this.held;
    if (!held || held.account.id !== account.id) return;
    // Stop watching first: the extension's own broadcast must not report this as a loss.
    this.detach(held);
    try {
      await boundedRead(() => held.session.disconnect(), READ_MS, undefined, held.win);
    } catch (error) {
      if (!(error instanceof ExtensionSessionError && error.code === "stale")) throw error;
    } finally {
      held.token.live = false;
    }
  }

  /** The extension's guarded fetch. The worker decides which origins it serves. */
  fetchFor(account: SuiteAccount): typeof fetch {
    return async (input, init) => {
      const held = this.held;
      if (!held || held.account.id !== account.id) throw new Error("Sign in to continue");
      try {
        return await held.session.fetch(input, init);
      } catch (error) {
        if (error instanceof ExtensionSessionError) void this.check();
        throw error;
      }
    };
  }

  onExpired(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}
