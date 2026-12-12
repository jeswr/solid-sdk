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
import { en } from "@jeswr/suite-i18n";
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
import type {
  SessionBackend,
  SignInHint,
  SignInOptions,
  SignOutNotice,
  SignOutResult,
  SuiteAccount,
} from "./types";

type BackendWindow = ExtensionWindow & NonNullable<ExtensionPodSessionDeps["window"]>;

export interface ExtensionBackendDeps {
  /** Defaults to the browser window; absent during server rendering. */
  readonly window?: BackendWindow;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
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
  /**
   * Fences the session's fetch: cleared when the account is lost, replaced or signed out. A
   * renewed grant for the same WebID and storage keeps the token, so a request already in
   * flight on the earlier session finishes instead of being reported as stale.
   */
  readonly token: { live: boolean };
  stop(): void;
  timer?: unknown;
  /** Pending while the page shows no binding and no reason for it (see `unbound`). */
  doubt?: unknown;
}

const READ_MS = 5000;
/** The permanent stub announces before the worker's first state reply arrives. */
const STATE_MS = 1500;
/** Browsers clamp timers to a signed 32-bit delay; P30D exceeds it, so re-check in chunks. */
const MAX_TIMER_MS = 2_147_483_647;
/**
 * A read made between a click and `requestAccess`. The extension's worker wants the click's
 * transient activation, which Chromium keeps for about five seconds, so this stays well inside.
 */
const QUICK_MS = 2000;
/**
 * How long an unexplained "no binding" may last before the account is removed. The extension
 * sends `webId: null` for a real revoke, but also when its own re-check loses a race with a
 * grant or session being replaced (apps/extension service-worker.ts, `broadcastTabStateChange`:
 * a failed `checkOriginAuthority` that was not cancelled is sent as null) and when the worker
 * does not answer a state query (content-script.ts: `response?.webId ?? null`). The correcting
 * state message follows at once, so a short wait tells the two apart. Nothing is at risk while
 * waiting: the stub has no `fetch`, and the session's own fence fails every request.
 */
const DOUBT_MS = 1000;
/**
 * Set when the person signed out but the extension kept this origin's binding. localStorage is
 * per origin, as the binding is. The value is a JSON list with one random marker per sign-out
 * (never a WebID), so that a tab whose disconnect is confirmed takes back only its own marker
 * and tabs do not clear each other's. A new approval removes the whole key. Any other value,
 * such as the "1" an earlier build stored, reads as one marker that no tab owns.
 */
export const EXTENSION_SIGNED_OUT_KEY = "suite.extension.signed-out.v1";
const LEGACY_MARKER = "1";
/** Far more than tabs can add (each needs a session, and the first marker ends the others). */
const MAX_MARKERS = 32;
/**
 * Shown, until closed, after such a sign-out. The catalog text (`account.extensionStillConnected`)
 * follows the extension's side panel, whose button is "Revoke".
 */
export const EXTENSION_STILL_CONNECTED_NOTICE: SignOutNotice = {
  notice: en.account.extensionStillConnected,
  message: "account.extensionStillConnected",
  persistent: true,
};
/** The whole of a sign-out's disconnect, check and retry: the old single disconnect's bound. */
const SIGN_OUT_MS = 5000;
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

/** The sign-out markers in a stored value of EXTENSION_SIGNED_OUT_KEY; none when it is unset. */
function readMarkers(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string"))
      return value.slice(-MAX_MARKERS);
  } catch {
    /* Not a list: read as set, below. */
  }
  return [LEGACY_MARKER];
}

/** Unique among the tabs of one origin; it is not a secret. */
function newMarker(): string {
  try {
    return crypto.randomUUID();
  } catch {
    // No `randomUUID` outside a secure context.
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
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
  private signingIn:
    | { promise: Promise<SuiteAccount>; controller: AbortController; waiting: number }
    | undefined;
  private checking: Promise<void> | undefined;
  private again = false;
  /**
   * Stands in for EXTENSION_SIGNED_OUT_KEY in this tab when a sign-out's marker could not be
   * stored (storage blocked or full), until an approval, a confirmed disconnect or a later
   * sign-out whose marker is stored. It holds also when the key can be read: reading "unset"
   * says nothing about a marker that was never written.
   */
  private leftConnected = false;
  /** The latest sign-out's marker here, so a slow earlier one cannot clear a later one's. */
  private signedOutAs: string | undefined;
  private readonly listeners = new Set<(accountId?: string) => void>();

  constructor(private readonly deps: ExtensionBackendDeps = {}) {}

  private win(): BackendWindow | undefined {
    return (
      this.deps.window ??
      (typeof window === "undefined" ? undefined : (window as unknown as BackendWindow))
    );
  }

  /** Throws where browser storage is blocked. */
  private storage(): NonNullable<ExtensionBackendDeps["storage"]> {
    return this.deps.storage ?? localStorage;
  }

  /**
   * True after a sign-out whose disconnect the extension has not confirmed (see `signOut`).
   * Read from storage every time, so tabs agree: another tab's approval clears it here too.
   */
  private signedOutButConnected(): boolean {
    if (this.leftConnected) return true;
    try {
      return this.storage().getItem(EXTENSION_SIGNED_OUT_KEY) !== null;
    } catch {
      return false;
    }
  }

  /** Adds a marker for one sign-out and returns it; other tabs' markers stay. */
  private markSignedOut(): string {
    const marker = newMarker();
    try {
      const storage = this.storage();
      const markers = [...readMarkers(storage.getItem(EXTENSION_SIGNED_OUT_KEY)), marker];
      storage.setItem(EXTENSION_SIGNED_OUT_KEY, JSON.stringify(markers.slice(-MAX_MARKERS)));
      this.leftConnected = false;
    } catch {
      this.leftConnected = true;
    }
    return marker;
  }

  /** Whether this sign-out's own marker is still stored: no approval has ended it. */
  private marked(marker: string): boolean {
    // An unstored marker is the latest sign-out's here; `stands` tells an earlier one apart.
    if (this.leftConnected) return true;
    try {
      return readMarkers(this.storage().getItem(EXTENSION_SIGNED_OUT_KEY)).includes(marker);
    } catch {
      return false;
    }
  }

  /**
   * Takes back one sign-out's marker (its disconnect is confirmed) and leaves the others, or
   * with no marker removes the key: a new approval ends every earlier sign-out.
   */
  private clearSignedOut(marker?: string): void {
    this.leftConnected = false;
    try {
      const storage = this.storage();
      const markers = readMarkers(storage.getItem(EXTENSION_SIGNED_OUT_KEY));
      const others = marker === undefined ? [] : markers.filter((item) => item !== marker);
      // Nothing of ours to take back: write nothing, so other tabs see no change.
      if (others.length === markers.length) return;
      if (others.length) storage.setItem(EXTENSION_SIGNED_OUT_KEY, JSON.stringify(others));
      else storage.removeItem(EXTENSION_SIGNED_OUT_KEY);
    } catch {
      /* Blocked storage: the in-memory flag above is all there is. */
    }
  }

  /** WebIDs of the extension accounts this browser already lists. */
  private remembered(): Set<string> {
    try {
      return new Set(
        parseAccounts(this.storage().getItem(ACCOUNTS_KEY))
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
    timeoutMs = READ_MS,
  ): Promise<SolidExtensionGrant[]> {
    const listGrants = api.listGrants;
    if (typeof listGrants !== "function") throw new ExtensionSessionError("unavailable");
    const raw: unknown = await boundedRead(
      async () => listGrants.call(api),
      timeoutMs,
      signal,
      win,
    );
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
    timeoutMs?: number,
  ): Promise<SolidExtensionGrant> {
    const grants = await this.grants(win, api, signal, timeoutMs);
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
    // The token is left alone: a renewal opens on the held account's own token.
    if (!/^https?:$/.test(new URL(session.webId).protocol))
      throw new ExtensionSessionError("unavailable");
    return session;
  }

  /**
   * What the page shows for this account's binding on the same `window.solid`: "held", "gone"
   * for a definite loss (extension removed or replaced, another WebID), or "unset" when the
   * stub is there without a binding, which the extension also shows for a moment (DOUBT_MS).
   */
  private binding(held: Held): "held" | "unset" | "gone" {
    try {
      const state = readSolidExtension(held.win);
      if (!state.present || held.win.solid !== held.api) return "gone";
      if (!state.granted) return "unset";
      return state.webId === held.account.webId ? "held" : "gone";
    } catch {
      return "gone";
    }
  }

  private bound(held: Held): boolean {
    return this.binding(held) === "held";
  }

  /**
   * True when the page does not show this account's binding. A definite loss is reported at
   * once. An unexplained one waits DOUBT_MS for the extension's next state message: `check`
   * then re-reads the grants with `listGrants` and keeps the account, or the wait ends and the
   * account is removed.
   */
  private unbound(held: Held): boolean {
    const binding = this.binding(held);
    if (binding === "held") return false;
    if (binding === "gone") this.lose(held);
    else
      held.doubt ??= held.win.setTimeout(() => {
        held.doubt = undefined;
        // A binding that came back without a state message is still verified before it is kept.
        if (this.bound(held)) void this.check();
        else this.lose(held);
      }, DOUBT_MS);
    return true;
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
    held.win.clearTimeout(held.doubt);
    held.doubt = undefined;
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
    const previous = this.held;
    if (previous) this.release(previous);
    const account: SuiteAccount = {
      id: extensionAccountId(session.webId),
      webId: session.webId,
      name: session.displayName,
      storageUrl: session.storageUrl,
      kind: "extension",
    };
    // Re-made on the extension's state messages, on focus, and by a timer at `expiresAt` (I4).
    const unsubscribe = subscribeSolidExtension(() => void this.check(), win);
    // Another tab signed this origin out of the extension: this tab leaves too, so no tab
    // keeps (or writes back) an account whose binding is being ended.
    // A list that only lost markers is a confirmed disconnect elsewhere, not a sign-out.
    const onStorage = (event?: unknown) => {
      const { key, oldValue, newValue } = event as StorageEvent;
      if (key !== EXTENSION_SIGNED_OUT_KEY) return;
      const before = readMarkers(oldValue);
      if (readMarkers(newValue).some((marker) => !before.includes(marker))) this.lose(held);
    };
    win.addEventListener("storage", onStorage);
    const held: Held = {
      win,
      api,
      account,
      grant,
      session,
      token,
      stop: () => {
        unsubscribe();
        win.removeEventListener("storage", onStorage);
      },
    };
    this.held = held;
    this.arm(held);
    // Another account took this backend over, so the earlier one has no session any more. The
    // provider is told which account, on the next task: by then it has stored the new one, and
    // removing the earlier account can no longer make it discard this sign-in.
    if (previous && previous.account.id !== account.id)
      win.setTimeout(() => {
        if (this.held?.account.id !== previous.account.id) this.notify(previous.account);
      }, 0);
    return { ...account };
  }

  private notify(lost?: SuiteAccount): void {
    for (const listener of [...this.listeners]) listener(lost?.id);
  }

  /**
   * Every session of this backend is gone: the provider removes each account it maps here.
   * Callers pass the session that is held now (each re-checks `this.held` after an await, and
   * `detach` cancels the timers), so a session that was replaced is never reported.
   */
  private lose(held: Held): void {
    this.release(held);
    this.notify();
  }

  /** Re-makes the session decision. A changed binding is acted on at once, even mid-read. */
  private check(): Promise<void> {
    const held = this.held;
    if (!held) return Promise.resolve();
    if (this.unbound(held)) return Promise.resolve();
    // The binding is (back) on the page: the grant read below decides, not the earlier doubt.
    held.win.clearTimeout(held.doubt);
    held.doubt = undefined;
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
      if (this.held !== held || this.unbound(held)) return;
      if (held.grant.expiresAt <= Date.now()) return this.lose(held);
      // Kept: re-arm, or a grant longer than one timer chunk is never checked again.
      return this.arm(held);
    }
    if (this.held !== held || this.unbound(held)) return;
    if (!grant) return this.lose(held);
    if (JSON.stringify(grant) === JSON.stringify(held.grant)) return this.arm(held);
    // A renewed or replaced grant: keep the account only when it still names the same storage.
    // The new session shares the account's token, so requests in flight on the earlier session
    // finish (still fenced by that session's own WebID and expiry checks) and are not reported
    // as stale after the pod may have applied them.
    let session: ExtensionPodSession;
    try {
      session = await this.open(held.win, held.api, grant, held.token);
    } catch {
      // A binding that went away mid-open is handled like any other (it may be back at once).
      if (this.held !== held || this.unbound(held)) return;
      return this.lose(held);
    }
    if (this.held !== held || this.unbound(held)) return;
    if (session.webId !== held.account.webId || session.storageUrl !== held.account.storageUrl)
      return this.lose(held);
    held.session = session;
    held.grant = grant;
    this.arm(held);
  }

  private async connect(signal: AbortSignal): Promise<SuiteAccount> {
    const win = this.win();
    if (!win || !readSolidExtension(win).present) throw new ExtensionSessionError("unavailable");
    const api = win.solid as SolidExtensionApi;
    let grant: SolidExtensionGrant | undefined;
    // A usable grant the person already approved needs no second consent window, unless they
    // signed out and the extension kept the binding: then only a fresh approval signs in.
    // The read is short (QUICK_MS) so that a slow answer still leaves `requestAccess` inside
    // the click's activation; a late answer costs one more consent window, never a silent skip.
    if (readSolidExtension(win).granted && !this.signedOutButConnected()) {
      grant = await this.liveGrant(win, api, signal, QUICK_MS).catch(() => undefined);
      // Another tab may have signed out during that read: then only a fresh approval signs in.
      if (this.signedOutButConnected()) grant = undefined;
    }
    if (!grant) {
      signal.throwIfAborted();
      // The extension requires a gesture: this runs in the click's own task when the origin is
      // unbound or signed out, and at most QUICK_MS after it otherwise.
      if ((await requestStorageAccess(api)) !== true)
        throw new ExtensionSessionError("not-granted");
      // Approved in the extension's own window: the earlier sign-out no longer applies.
      this.clearSignedOut();
      signal.throwIfAborted();
      grant = await this.liveGrant(win, api, signal);
    }
    const token = { live: true };
    const session = await this.open(win, api, grant, token, signal);
    return this.hold(win, api, grant, session, token);
  }

  /**
   * The hint is ignored: the extension, not the page, says which account this origin has.
   * Concurrent callers share one consent window, but each is cancelled only by its own signal;
   * the shared attempt is cancelled when every caller has left.
   */
  signIn(_hint?: SignInHint, options?: SignInOptions): Promise<SuiteAccount> {
    const signal = options?.signal;
    if (signal?.aborted) return Promise.reject(signal.reason);
    let shared = this.signingIn;
    if (!shared) {
      const controller = new AbortController();
      const started = {
        controller,
        waiting: 0,
        promise: this.connect(controller.signal).finally(() => {
          if (this.signingIn === started) this.signingIn = undefined;
        }),
      };
      shared = started;
      this.signingIn = started;
    }
    const attempt = shared;
    attempt.waiting++;
    // A caller without a signal never leaves, so the attempt is never stopped under it.
    if (!signal) return attempt.promise;
    return new Promise<SuiteAccount>((resolve, reject) => {
      const onAbort = () => {
        reject(signal.reason);
        if (--attempt.waiting > 0) return;
        // Nobody is waiting: stop the attempt, and let the next caller start a new one.
        if (this.signingIn === attempt) this.signingIn = undefined;
        attempt.controller.abort(signal.reason);
      };
      attempt.promise
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", onAbort));
      // The signal may have fired while `connect` ran its first, synchronous part.
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * Lets go of a session whose sign-in the accounts provider discarded, so the backend never
   * holds an account the provider does not list. The extension's binding is left alone.
   */
  discard(account: SuiteAccount): void {
    const held = this.held;
    if (held && held.account.id === account.id) this.release(held);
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
    // Signed out, whatever the list says (another tab may have written the account back):
    // a definite answer, so the provider forgets the account. Only `signIn` asks again.
    if (this.signedOutButConnected()) return null;
    const token = { live: true };
    try {
      if (!(await detectSolidExtension(500, win)) || !(await this.granted(win)))
        throw new ExtensionSessionError("unavailable");
      const api = win.solid as SolidExtensionApi;
      const webId = readSolidExtension(win).webId;
      if (!webId || !remembered.has(webId)) return null;
      const grant = await this.liveGrant(win, api);
      const session = await this.open(win, api, grant, token);
      if (session.webId !== webId) return null;
      // Another tab may have signed out during those reads; a tab that holds nothing yet gets
      // no storage event for it, so the key is read again before anything is held.
      if (this.signedOutButConnected()) {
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
   * Whether a sign-out is still the last word: no later sign-out here, its own marker still
   * stored (any tab's approval removes it), and no session or sign-in in this tab.
   */
  private stands(marker: string): boolean {
    return marker === this.signedOutAs && this.marked(marker) && !this.held && !this.signingIn;
  }

  /**
   * Asks the extension to end this origin's binding and reports whether it is known to be
   * gone, all within SIGN_OUT_MS. `disconnect` is called on the stub itself, not through the
   * session: the session refuses once it is stale (an expired grant, a moment without a
   * binding), and the binding may be there all the same.
   */
  private async disconnected(held: Held, marker: string): Promise<boolean> {
    const deadline = Date.now() + SIGN_OUT_MS;
    for (let attempt = 0; ; attempt++) {
      // The first answer may come late, after the person approved a new sign-in (here or in
      // another tab): a second disconnect would end that new binding, so none is sent.
      if (attempt > 0 && !this.stands(marker)) return false;
      // No extension, or the binding now belongs to another profile: not ours to end.
      if (this.binding(held) === "gone") return true;
      let answer: unknown;
      try {
        answer = await boundedRead(
          async () => held.api.disconnect?.call(held.api),
          deadline - Date.now(),
          undefined,
          held.win,
        );
      } catch {
        /* Unanswered: decided below. */
      }
      if (answer === true) return true;
      const binding = this.binding(held);
      // `false` is the extension's "there was none", believed when the page shows none either.
      if (binding === "gone" || (binding === "unset" && answer === false)) return true;
      const left = deadline - Date.now();
      if (left <= 0) return false;
      if (binding === "held") {
        try {
          const wait = Math.min(QUICK_MS, left);
          if (!chooseSession(await this.grants(held.win, held.api, undefined, wait))) return true;
        } catch {
          /* The page still shows the binding and nothing says otherwise. */
        }
      }
      if (attempt > 0 || Date.now() >= deadline) return false;
    }
  }

  /**
   * Ends this origin's binding (I6); the extension's own account stays signed in. A session
   * that is already lost, or a binding that now belongs to another profile, is left alone.
   *
   * The suite's account is removed whatever the extension answers, so a disconnect that fails
   * would leave a binding that signs the next person in without a consent window. Sign-out is
   * kept honest in the smallest way that does not need the extension to cooperate:
   * 1. A marker is added under EXTENSION_SIGNED_OUT_KEY at once and this returns, so neither
   *    the redirect nor a following sign-in waits for the extension. While the key is set,
   *    `restore` restores nothing and `connect` skips the already-approved path: signing in
   *    again takes a new approval in the extension's consent window, which clears the key.
   * 2. `disconnect` is always sent while the stub is there, then checked against the page and
   *    `listGrants` and tried once more (`disconnected`, at most SIGN_OUT_MS in all).
   * 3. This sign-out's marker is removed only when the binding is known to be gone; another
   *    tab's marker is never touched. Otherwise `later` carries a notice that says the
   *    extension still has access and names the side panel's "Revoke". Nothing claims a
   *    disconnect that did not happen.
   */
  async signOut(account: SuiteAccount): Promise<SignOutResult> {
    const held = this.held;
    if (!held || held.account.id !== account.id) return;
    // Stop watching first: the extension's own broadcast must not report this as a loss.
    this.detach(held);
    held.token.live = false;
    const marker = this.markSignedOut();
    this.signedOutAs = marker;
    // Accepted: a page closed before this settles never shows the notice (the key stays set,
    // so the next visit still restores nothing and asks for a new approval).
    const later = this.disconnected(held, marker).then((gone) => {
      if (gone) {
        // A late answer changes the key only while this sign-out still stands.
        if (this.stands(marker)) this.clearSignedOut(marker);
        return undefined;
      }
      // A new approval meanwhile made the binding wanted again: nothing left to say, also
      // when a later sign-out (another tab's) has set the key since.
      return this.marked(marker) ? EXTENSION_STILL_CONNECTED_NOTICE : undefined;
    });
    return { later };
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

  /** An ID names one replaced account; without it every session of this backend is gone. */
  onExpired(cb: (accountId?: string) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}
