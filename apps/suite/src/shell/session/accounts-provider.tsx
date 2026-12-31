// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";

import type { FetchForOptions, GrantResourceOptions } from "@jeswr/pod-auth";
import { useT } from "@jeswr/suite-i18n/react";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  countLocalUnsentChat,
  countUnsentChat,
  discardUnsentChat,
} from "@/apps/chat/state/discard-unsent";
import { onPollMarkersChecked } from "@/apps/chat/state/local-state";
import { canonicalStorage } from "@/apps/chat/state/outbox";
import { discardQueuedContactChangesFor } from "@/apps/contacts/state/offline-cache";
import { purgeDrivePins } from "@/apps/drive/state/pins";
import { discardQueuedCapturesFor } from "@/apps/notes/lib/offline/keys";
import { forgetOthersWorkbooks } from "@/apps/sheets/lib/collaboration/device-copies";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { clearReminderTray, retireReminderSurfaces } from "@/apps/tasks/state/reminder-surfaces";
import { ownerOf, revokeDrafts } from "@/feedback/draft";
import { privateSettingsFetch } from "@/lib/private-settings";
import {
  type CopiesResult,
  discardCopies,
  settleCopies,
  type UnsavedCopies,
} from "@/lib/session/device-databases";
import {
  allowDeviceWrites,
  discardUnsavedKeys,
  purgeDeviceKeys,
} from "@/lib/session/device-storage";
import { purgeNativePodCache } from "@/lib/session/native-pod-cache";
import { closeOpenCopies, hasOpenCopies } from "@/lib/session/open-copies";
import { clearAccountPreferences } from "../lib/account-storage";
import {
  ACCOUNTS_KEY,
  type AccountDisplay,
  type AccountsAction,
  type AccountsState,
  accountsReducer,
  applyAccountDisplay,
  emptyAccounts,
  mergeAccounts,
  parseAccounts,
  serializeAccounts,
} from "../lib/accounts-store";
import { suiteEnv } from "../lib/env";
import { clearRecentItems } from "../lib/recent-items-storage";
import { clearRecentSearches } from "../lib/search-results";
import {
  countKeptChanges,
  keptChangesPhrase,
  keptCopies,
  keptIsSingular,
} from "../lib/settings-offline";
import { AccountsContext } from "./accounts-context";
import { DemoBackend, demoAccount } from "./demo-backend";
import { ExtensionBackend } from "./extension-backend";
import { beforeSignOut } from "./sign-out-cleanup";
import {
  afterSignOut,
  holdSignOut,
  markSignedOut,
  parseSignedOut,
  SIGNED_OUT_KEY,
  signedOutAccounts,
} from "./signed-out";
import { SolidBackend } from "./solid-backend";
import {
  type NativeUnlockControl,
  type SessionBackend,
  type SessionResourceGrant,
  type SessionStatus,
  SignInError,
  type SignInHint,
  type SignInOptions,
  type SignOutNotice,
  type SignOutResult,
  type StorageChoice,
  type SuiteAccount,
} from "./types";

/** Rendered by the toaster, which sits inside the language provider this provider is above. */
function CatalogNotice({ message }: { message: NonNullable<SignOutNotice["message"]> }) {
  return useT()(message);
}

/** Notices that stay until the person closes them, whoever is signed in by then. */
const lasting = new Set<string | number>();
/** Take away what the apps raised for an account that has left: it can name what it keeps. */
function dismissWorkToasts(): void {
  for (const { id } of toast.getToasts()) if (!lasting.has(id)) toast.dismiss(id);
}

function showNotice({ notice, message, persistent }: SignOutNotice): void {
  const text = message ? <CatalogNotice message={message} /> : notice;
  // An instruction is never timed out (WCAG 2.2.1): it stays until the person closes it.
  if (persistent)
    lasting.add(
      toast(text, { duration: Number.POSITIVE_INFINITY, closeButton: true, dismissible: true }),
    );
  else toast(text);
}

/** The device-only work a sign-out notice covers. */
interface Waiting {
  /** Accounts, one per WebID, whose notes, drafts, documents and queued changes wait. */
  owners: readonly PodOwner[];
  /** Edits are per pod, even if a different pod of this person remains signed in. */
  pods: readonly PodOwner[];
  /**
   * Accounts (WebID and storage) whose unsent Chat messages wait, with how many. Chat's drafts
   * and legacy queue copies are kept per WebID only: `includeLocal` marks the one entry per WebID
   * that covers them, and none while another account of that WebID is signed in (review F1).
   */
  chat: readonly { account: PodOwner; count: number; includeLocal: boolean; local: number }[];
}
type PodOwner = Pick<SuiteAccount, "webId" | "storageUrl">;
/** Chat and the edits queue each keep their own data per WebID and storage root. */
const samePod = (a: PodOwner, b: PodOwner) =>
  a.webId === b.webId && canonicalStorage(a.storageUrl) === canonicalStorage(b.storageUrl);

/**
 * Work that has not reached the pod (`device-storage.ts` lists it) stays on this device for its
 * account only (no other account lists it) and is there when that account signs in again.
 * It can hold personal details (contact names, emails,
 * phones, private messages), so signing out says so and offers to discard them: they are never
 * kept, or deleted, without the person knowing (review M2). Returns the notice's id, or
 * undefined when nothing waits.
 */
function noticeQueuedNotes(
  { owners, pods, chat }: Waiting,
  copies: CopiesResult,
  onDevice: () => readonly PodOwner[],
  onDismiss: (id: string | number) => void,
): string | number | undefined {
  const kept = {
    ...countKeptChanges(owners.map(({ webId }) => webId)),
    ...keptCopies(copies),
    chat: chat.reduce((sum, { count }) => sum + count, 0),
  };
  const phrase = keptChangesPhrase(kept);
  if (!phrase) return undefined;
  const one = keptIsSingular(kept);
  // Notes and Contacts changes are saved; Chat messages are sent again, or drafts restored.
  // Anything else waits in its app until the person opens it.
  const { notes, noteChanges, contacts, chat: messages, ...waiting } = kept;
  const outcome = Object.values(waiting).some(Boolean)
    ? "will be there"
    : !messages
      ? "will be saved"
      : notes + noteChanges + contacts > 0
        ? "will be saved, or be back in Chat,"
        : "will be back in Chat";
  const id = toast(
    `${phrase} ${one ? "is" : "are"} still waiting on this device. ${
      one ? "It" : "They"
    } ${outcome} when you sign in again.`,
    {
      duration: Number.POSITIVE_INFINITY,
      closeButton: true,
      dismissible: true,
      action: {
        label: "Discard",
        onClick: () => {
          // Someone who signed in again meanwhile has this work open: it is no longer waiting.
          const signedIn = onDevice();
          const back = ({ webId }: PodOwner) => signedIn.some((item) => item.webId === webId);
          const left = owners.filter((account) => !back(account));
          const departed = pods.filter(
            (account) => !signedIn.some((item) => samePod(item, account)),
          );
          const unsent = chat.filter(
            ({ account }) => !signedIn.some((item) => samePod(item, account)),
          );
          // Do not let a late poll check reopen a notice whose Discard was used.
          if (unsent.length) onDismiss(id);
          if (left.length < owners.length || departed.length < pods.length)
            toast(
              left.length + departed.length
                ? "Changes of an account that signed in again were kept."
                : "You signed in again, so nothing was discarded.",
            );
          for (const { webId } of left) {
            discardQueuedCapturesFor(webId);
            discardQueuedContactChangesFor(webId);
            discardUnsavedKeys(webId);
          }
          if ((left.length || departed.length) && Object.keys(keptCopies(copies)).length)
            void discardCopies(
              left,
              undefined,
              (account, perPod) =>
                !onDevice().some((item) =>
                  perPod ? samePod(item, account) : item.webId === account.webId,
                ),
              departed,
            )
              .catch(() => false)
              .then((gone) => {
                if (!gone)
                  toast("Some changes couldn't be discarded. They may still be on this device.");
              });
          for (const { account, includeLocal } of unsent)
            void discardUnsentChat(account, undefined, includeLocal && !back(account));
        },
      },
      onDismiss: () => onDismiss(id),
    },
  );
  lasting.add(id);
  return id;
}

const copiesLeft = () =>
  process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
    ? "Some saved copies are still on this device. Reopen Solid Suite, then choose Clear saved copies in Settings under Offline."
    : "Some saved copies are still on this device. Close other Solid Suite tabs, then use Settings, Offline, Clear saved copies.";
/** Copies that sign-out meant to delete and could not. */
function noticeCopiesLeft({ failed, unlisted }: CopiesResult): void {
  if (failed) toast(copiesLeft());
  else if (unlisted)
    toast(
      process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
        ? "Solid Suite couldn't check which documents are saved on this device. Some copies may still be here."
        : "This browser can't list saved documents. To remove any copies from this device, clear this site's data in the browser's settings.",
    );
}

/** The sign-out notice runs after sign-out returns, so its failures are reported here (review L1). */
function reportNoticeFailure(error: unknown): void {
  console.warn("Couldn't check for unsent changes after sign-out:", error);
}

function finishSignOut(
  results: PromiseSettledResult<SignOutResult>[],
  failures: unknown[] = [],
): void {
  // Sign-out-all can return the same notice for several accounts; show each message once.
  const notices = new Map<string, SignOutNotice>();
  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const value = result.value;
    if ("notice" in value) notices.set(value.notice, value);
    // A backend still checking adds its notice when it knows; sign-out does not wait for it.
    else
      void value.later.then((notice) => {
        if (notice) showNotice(notice);
      });
  }
  for (const notice of notices.values()) showNotice(notice);
  for (const result of results) if (result.status === "rejected") failures.push(result.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Sign-out cleanup failed");
}

/** How long sign-out waits for cleanup that needs the live session, such as push removal. */
export const SIGN_OUT_CLEANUP_BOUND_MS = 10_000;
async function boundedCleanup(cleanup: Promise<void> | undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("Some sign-out cleanup did not finish in time")),
      SIGN_OUT_CLEANUP_BOUND_MS,
    );
  });
  try {
    await Promise.race([cleanup, bound]);
  } finally {
    clearTimeout(timer);
  }
}

/** End the session. Its record stays while that fails, so that the next start tries again. */
async function endSession(
  backend: SessionBackend | undefined,
  account: SuiteAccount,
): Promise<SignOutResult> {
  const result = await backend?.signOut(account);
  markSignedOut([account], false);
  return result;
}

/** How long start-up waits for a session check before it opens what is saved on this device. */
export const RESTORE_BOUND_MS = 10_000;
/** How often accounts whose session could not be checked are tried again. */
export const RECHECK_MS = 60_000;

/**
 * No app request is sent, with or without credentials, for an account whose session has not been
 * checked. To the apps that is a request that never reached the pod, so they show saved copies
 * and keep changes waiting, as when offline; the cause is worded as fetch words it for those
 * that tell a lost connection from other errors.
 */
const notChecked = () =>
  new TypeError("Your sign-in hasn't been checked yet. Please try again when you're connected.", {
    cause: new TypeError("Failed to fetch"),
  });

/** Resolves with `fallback` when `work` fails or takes longer than `ms`. */
async function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return await Promise.race([work.catch(() => fallback), bound]).finally(() => clearTimeout(timer));
}
/** The longest sign-out waits for a backend to say which sign-ins it has stored. */
const REMEMBERED_BOUND_MS = 3000;
/** The longest sign-out waits for documents to close and their copies to be deleted. */
const COPIES_BOUND_MS = 8000;
/**
 * Two tabs that sign in at the same moment can each store a list without the other's account.
 * For this long after a sign-in, an account missing from the stored list is put back.
 */
const SIGN_IN_RACE_MS = 5000;

function storedAccounts(): AccountsState | undefined {
  try {
    const value = localStorage.getItem(ACCOUNTS_KEY);
    return value === null ? undefined : parseAccounts(value);
  } catch {
    return undefined;
  }
}

/** One account per WebID. */
const onePerWebId = <T extends PodOwner>(accounts: readonly T[]): T[] =>
  accounts.filter(({ webId }, index) => accounts.findIndex((a) => a.webId === webId) === index);

/** The longest an account switch waits for its before-switch handlers. */
export const BEFORE_SWITCH_BOUND_MS = 3000;
/** Resolving to `false` reports work that could not finish under the account being left. */
type SwitchHandler = (from: SuiteAccount) => unknown;
interface SwitchRegistration {
  run: SwitchHandler;
  unfinished?: (() => unknown) | undefined;
}
const switchHandlers = new Set<SwitchRegistration>();

/**
 * Work that must finish under the current account before an in-place switch, such as a delete
 * confirmed inside its Undo window. `switchTo` waits for every handler, at most
 * `BEFORE_SWITCH_BOUND_MS`, then switches. `unfinished` runs after the switch for a handler
 * that was still running at the bound or resolved to `false`, so the person is told that the
 * work may not have finished instead of losing it silently. When it returns a toast's ID, that
 * toast stays until the person closes it.
 */
export function onBeforeSwitch(handler: SwitchHandler, unfinished?: () => unknown): () => void {
  const registration = { run: handler, unfinished };
  switchHandlers.add(registration);
  return () => {
    switchHandlers.delete(registration);
  };
}

/** Resolves with the notices of the handlers that did not finish. */
function beforeSwitch(from: SuiteAccount | undefined): Promise<(() => unknown)[]> | undefined {
  if (!from || !switchHandlers.size) return undefined;
  const open = new Set<SwitchRegistration>();
  const handlers = [...switchHandlers].map(async (registration) => {
    open.add(registration);
    if ((await registration.run(from)) !== false) open.delete(registration);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, BEFORE_SWITCH_BOUND_MS);
  });
  return Promise.race([Promise.allSettled(handlers), bound])
    .finally(() => clearTimeout(timer))
    .then(() => [...open].flatMap(({ unfinished }) => (unfinished ? [unfinished] : [])));
}

/** A sign-in's question: which of these storages should the suite use? */
export interface StorageRequest extends StorageChoice {
  /** The person's answer; nothing cancels the sign-in. */
  answer(storage?: string): void;
}

export interface AccountsContextValue {
  status: SessionStatus;
  active: SuiteAccount | null;
  accounts: SuiteAccount[];
  /** Read the selected account even if its session is unavailable or React has not committed. */
  getActiveAccount?(): SuiteAccount | undefined;
  /** Check the live account by shell ID or by WebID and storage, even before React commits. */
  isActiveAccount(
    account: string | Pick<SuiteAccount, "webId" | "storageUrl">,
    sessionVersion?: number,
  ): boolean;
  isSignedInAccount?(id: string): boolean;
  /** Whether this account only waits to be unlocked on this device; its session has not ended. */
  isLockedAccount?(id: string): boolean;
  /** Account-bound fetch; optional only for older preview adapters. */
  fetchFor?(account: SuiteAccount, options?: FetchForOptions): typeof fetch;
  /** Live transition counter, including switches that React batches into one render. */
  sessionVersion?: number;
  signIn(hint: SignInHint, options?: SignInOptions): Promise<SuiteAccount>;
  signInDemo(): Promise<SuiteAccount>;
  /** Sign in through a specific backend (e.g. "extension"); rejects when none is registered. */
  signInWith(
    kind: SuiteAccount["kind"],
    hint: SignInHint,
    options?: SignInOptions,
  ): Promise<SuiteAccount>;
  /** Backend kinds available in this deployment. */
  backendKinds: readonly SuiteAccount["kind"][];
  add(hint: SignInHint, options?: SignInOptions): Promise<SuiteAccount>;
  switchTo(id: string): void;
  signOut(id?: string): Promise<void>;
  signOutAll(): Promise<void>;
  reauth(): Promise<SuiteAccount>;
  fetch: typeof fetch;
  /** Present when the active account can open resources shared from other storages. */
  grantResource?(url: string, options?: GrantResourceOptions): Promise<SessionResourceGrant>;
  /**
   * Present while the active account's session could not be checked (offline at start-up, or its
   * sign-in provider does not answer). `status` is "ready" so saved copies and waiting changes
   * stay usable, but nothing is sent with that sign-in until a check succeeds.
   */
  unverified?: { checking: boolean; retry(): Promise<void> };
  /** A sign-out is still finishing in this tab. Until it has, nobody can sign in here. */
  signingOut?: boolean;
  /** The native unlock preference (sst-e090); absent when no backend keeps one. */
  nativeUnlock?: NativeUnlockControl;
  /** Set while a sign-in waits for the person to pick one of their WebID's storages. */
  storageRequest?: StorageRequest;
  /** Show a name or photo the person just saved to their profile (sst-6d96). Display only. */
  updateAccountDisplay?(id: string, display: AccountDisplay): void;
}

/** An account's own transport. Whatever its apps save, the pod's `settings/` folder stays private. */
function fetchOf(
  backend: SessionBackend,
  account: SuiteAccount,
  options?: FetchForOptions,
): typeof fetch {
  const send = options ? backend.fetchFor(account, options) : backend.fetchFor(account);
  return account.kind === "demo" ? send : privateSettingsFetch(account, send, backend);
}

/** The first backend that keeps a native unlock preference, as Settings' control. */
function nativeUnlockOf(backends: readonly SessionBackend[]): NativeUnlockControl | undefined {
  const backend = backends.find((each) => each.nativeUnlock && each.setNativeUnlock);
  return (
    backend && {
      get: async () => await backend.nativeUnlock?.(),
      set: async (enabled) => {
        await backend.setNativeUnlock?.(enabled);
      },
    }
  );
}

/** A set that says when it changes. */
class WatchedSet extends Set<string> {
  readonly #changed: () => void;
  constructor(changed: () => void) {
    super();
    this.#changed = changed;
  }
  override add(id: string): this {
    super.add(id);
    this.#changed();
    return this;
  }
  override delete(id: string): boolean {
    const had = super.delete(id);
    this.#changed();
    return had;
  }
  override clear(): void {
    super.clear();
    this.#changed();
  }
}

export function AccountsProvider({
  children,
  backends: supplied,
}: {
  children: ReactNode;
  backends?: readonly SessionBackend[];
}) {
  const [backends] = useState<readonly SessionBackend[]>(
    () => supplied ?? [new DemoBackend(), new SolidBackend(), new ExtensionBackend()],
  );
  const [nativeUnlock] = useState(() => nativeUnlockOf(backends));
  const [state, setState] = useState<AccountsState>(emptyAccounts);
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [storageRequest, setStorageRequest] = useState<StorageRequest>();
  const current = useRef(state);
  const currentStatus = useRef(status);
  const sessions = useRef(new Map<string, SessionBackend>());
  /** Listed accounts whose session is neither live nor known to have ended, by the backend that
   * can still check it. Never a source of credentials. */
  const unchecked = useRef(new Map<string, SessionBackend>());
  const recheck = useRef<() => Promise<void>>(async () => {});
  const [checking, setChecking] = useState(false);
  /** The sets below hold accounts; a sign-in would end with them, so its buttons wait. */
  const [signingOut, setSigningOut] = useState(false);
  const signOutChanged = useRef(() =>
    setSigningOut(retiring.current.size + ending.current.size > 0),
  );
  const retiring = useRef(new WatchedSet(() => signOutChanged.current()));
  /** Accounts signing out here, from the moment that begins: their documents close first, with
   * the session still live. */
  const ending = useRef(new WatchedSet(() => signOutChanged.current()));
  /** Sign-outs in progress, by account: asking again joins the one that runs. */
  const leavingNow = useRef(new Map<string, Promise<void>>());
  const generation = useRef(0);
  const switching = useRef(0);
  const signInAttempt = useRef(0);
  /** The sign-in attempts a backend has not answered yet. */
  const signInAttempts = useRef(new Set<number>());
  const signingIn = useRef(new Map<SessionBackend, number>());
  const sessionVersion = useRef(0);
  /** Accounts this tab has seen in the stored list; one that has left it signed out elsewhere. */
  const persisted = useRef(new Set<string>());
  /** When each account last signed in from this tab. */
  const signedInAt = useRef(new Map<string, number>());
  /** While the first restore runs: what was signed out meanwhile, which it must not bring back. */
  const restoring = useRef<{ ended: Set<string>; all: boolean }>(undefined);
  const removeAccount = useRef<(id: string) => Promise<void>>(async () => {});
  /** Open sign-out notices, by toast id, with the accounts whose waiting work they cover. */
  const notesNotices = useRef(new Map<string | number, Waiting>());
  /**
   * Tell the person what the departed accounts left waiting on this device. Chat's queue is
   * counted first (IndexedDB); an account that signed in again meanwhile is left out.
   * `settled` counts their documents once sign-out has dealt with the copies.
   */
  /** Everyone signed in on this device: this tab's accounts and those other tabs added. */
  const onDevice = useCallback(
    () => mergeAccounts(current.current, storedAccounts() ?? emptyAccounts).accounts,
    [],
  );
  const noticeNotes = useCallback(
    async (
      departed: readonly PodOwner[],
      podAccounts: readonly PodOwner[] = [],
      settled?: Promise<CopiesResult>,
    ) => {
      const copies = await (settled ??
        settleCopies(departed, { remove: false, pods: podAccounts }));
      if (settled) noticeCopiesLeft(copies);
      const queued = await Promise.all(
        podAccounts.map(async (account) => ({
          account,
          count: await countUnsentChat(account, undefined, false),
        })),
      );
      const listed = onDevice();
      // The WebID-wide drafts count once, and only when no listed account still uses them.
      const localCounted = new Set(listed.map((item) => item.webId));
      const counted = queued.map(({ account, count }) => {
        const includeLocal = !localCounted.has(account.webId);
        localCounted.add(account.webId);
        const local = includeLocal ? countLocalUnsentChat(account.webId) : 0;
        return { account, count: count + local, includeLocal, local };
      });
      const waiting: Waiting = {
        owners: departed.filter(({ webId }) => !listed.some((item) => item.webId === webId)),
        pods: podAccounts.filter((account) => !listed.some((item) => samePod(item, account))),
        chat: counted.filter(
          ({ account, count }) => count > 0 && !listed.some((item) => samePod(item, account)),
        ),
      };
      const id = noticeQueuedNotes(waiting, copies, onDevice, (closed) =>
        notesNotices.current.delete(closed),
      );
      if (id !== undefined) notesNotices.current.set(id, waiting);
    },
    [onDevice],
  );
  // A tab may have closed while waiting to save a poll. Refresh only an open notice
  // whose count changed, preserving other accounts and other kinds of unsaved work.
  useEffect(
    () =>
      onPollMarkersChecked((webId, count) => {
        for (const [id, { owners, pods, chat }] of notesNotices.current) {
          const old = chat.find((entry) => entry.includeLocal && entry.account.webId === webId);
          if (!old || old.local === count) continue;
          notesNotices.current.delete(id);
          toast.dismiss(id);
          void noticeNotes(owners, pods).catch(reportNoticeFailure);
        }
      }),
    [noticeNotes],
  );
  // When an account signs in again, here or in another tab, its waiting notes will be sent: its
  // sign-out notice must no longer offer to discard them (review D6). Other accounts' waiting
  // notes keep a notice.
  const retireNotices = useCallback(() => {
    if (!notesNotices.current.size) return;
    const signedIn = onDevice();
    for (const [id, { owners, pods }] of [...notesNotices.current]) {
      const back =
        owners.some(({ webId }) => signedIn.some((item) => item.webId === webId)) ||
        pods.some((account) => signedIn.some((item) => samePod(item, account)));
      if (!back) continue;
      notesNotices.current.delete(id);
      toast.dismiss(id);
      void noticeNotes(
        owners.filter(({ webId }) => !signedIn.some((item) => item.webId === webId)),
        pods.filter((account) => !signedIn.some((item) => samePod(item, account))),
      ).catch(reportNoticeFailure);
    }
  }, [noticeNotes, onDevice]);
  const getActiveAccount = useCallback(() => {
    const { activeId, accounts } = current.current;
    return accounts.find((account) => account.id === activeId);
  }, []);
  const isActiveAccount = useCallback(
    (account: string | Pick<SuiteAccount, "webId" | "storageUrl">, expected?: number) => {
      const { activeId } = current.current;
      if (
        !activeId ||
        currentStatus.current !== "ready" ||
        retiring.current.has(activeId) ||
        (expected !== undefined && expected !== sessionVersion.current)
      )
        return false;
      if (typeof account === "string") return activeId === account;
      const active = getActiveAccount();
      return active?.webId === account.webId && active.storageUrl === account.storageUrl;
    },
    [getActiveAccount],
  );
  const changeStatus = useCallback((value: SessionStatus) => {
    currentStatus.current = value;
    setStatus(value);
    // Reminders on screen belong to the account that was active: close them when it changes or
    // its session ends, whether or not Tasks is open (review F6).
    retireReminderSurfaces();
  }, []);
  const persist = useCallback((value: AccountsState, removed: readonly string[] = []) => {
    // The stored list may still name an account that another tab is signing out.
    const leaving = signedOutAccounts()
      .map(({ id }) => id)
      .filter((id) => !value.accounts.some((account) => account.id === id));
    try {
      localStorage.setItem(
        ACCOUNTS_KEY,
        serializeAccounts(
          mergeAccounts(value, storedAccounts() ?? emptyAccounts, [...removed, ...leaving]),
        ),
      );
      persisted.current = new Set(value.accounts.map(({ id }) => id));
    } catch {
      /* Memory-only when browser storage is blocked. */
    }
  }, []);
  /** Of these accounts, the ones that signed out in another tab. */
  const endedElsewhere = useCallback((accounts: readonly SuiteAccount[]) => {
    const stored = storedAccounts();
    if (!stored) return [];
    const leaving = signedOutAccounts();
    return accounts.filter(
      ({ id }) =>
        persisted.current.has(id) &&
        !retiring.current.has(id) &&
        !ending.current.has(id) &&
        !stored.accounts.some((item) => item.id === id) &&
        (Date.now() - (signedInAt.current.get(id) ?? 0) > SIGN_IN_RACE_MS ||
          leaving.some((item) => item.id === id)),
    );
  }, []);
  /**
   * Remove what an account that is off the list leaves in browser storage and caches. What is
   * keyed by WebID stays while another account of the same person is signed in.
   */
  const cleanDevice = useCallback(
    (account: SuiteAccount): (Promise<unknown> | undefined)[] => {
      const listed = onDevice();
      const shared = listed.some((item) => item.webId === account.webId);
      purgeDeviceKeys(account, listed);
      try {
        clearAccountPreferences(localStorage, account);
        revokeDrafts(localStorage, ownerOf(account.id));
      } catch {
        /* Browser storage may be blocked. */
      }
      return [
        shared ? undefined : clearTasksCachesFor(account.webId),
        // The tray's reminder items name this account's tasks (review F7).
        clearReminderTray(account.id),
        shared ? undefined : purgeNativePodCache(account.webId),
        listed.some((item) => samePod(item, account)) ? undefined : purgeDrivePins(account),
      ];
    },
    [onDevice],
  );
  /**
   * Close the documents these accounts have open, then delete the copies with nothing unsaved
   * and count the others. `everyone` also deletes the saved copies of accounts not named here.
   */
  const settleDocuments = useCallback(
    (
      accounts: readonly SuiteAccount[],
      everyone = false,
      closing?: Promise<void>,
    ): Promise<CopiesResult> => {
      let unsaved: UnsavedCopies = { documents: 0, spreadsheets: 0, queued: 0 };
      const work = async () => {
        await (closing ?? Promise.all(accounts.map(({ webId }) => closeOpenCopies(webId))));
        const back = ({ webId }: PodOwner) => onDevice().some((item) => item.webId === webId);
        const owners = onePerWebId(accounts).filter((account) => !back(account));
        const returned = (account: PodOwner) => onDevice().some((item) => samePod(item, account));
        const pods = accounts.filter((account) => !returned(account));
        const result = await settleCopies(owners, {
          remove: true,
          pods,
          wanted: () => owners.some(back) || pods.some(returned),
          counted: (found) => {
            unsaved = found;
          },
        });
        if (
          everyone &&
          (await settleCopies(undefined, { remove: true, wanted: () => onDevice().length > 0 }))
            .failed
        )
          result.failed = true;
        // The list of other people's spreadsheets keeps those that still hold unsent edits.
        await Promise.all(
          owners
            .filter((account) => !back(account))
            .map((account) => forgetOthersWorkbooks(account).catch(() => {})),
        );
        // A page still open when it was cleaned may have written since.
        for (const account of accounts)
          if (!onDevice().some(({ id }) => id === account.id)) purgeDeviceKeys(account, onDevice());
        return result;
      };
      // Deleting can take longer than sign-out waits; what is unsaved is known before it.
      return within<CopiesResult | undefined>(work(), COPIES_BOUND_MS, undefined).then(
        (result) => result ?? { ...unsaved, failed: true },
      );
    },
    [onDevice],
  );
  /**
   * List and store the accounts without any session change. `elsewhere`: another tab is changing
   * the stored list, so it is left alone. What this tab reads of it can still be the list from
   * before that change, and storing it again would bring back the account that signed out.
   */
  const store = useCallback(
    (value: AccountsState, removed?: readonly string[], elsewhere = false) => {
      current.current = value;
      setState(value);
      if (!elsewhere) return persist(value, removed);
      for (const id of persisted.current)
        if (!value.accounts.some((account) => account.id === id)) persisted.current.delete(id);
    },
    [persist],
  );
  /** Let go of the session of an account that another tab signed out. */
  const release = useCallback(
    (account: SuiteAccount) => {
      const { id, kind } = account;
      const owner = sessions.current.get(id) ?? backends.find((backend) => backend.kind === kind);
      sessions.current.delete(id);
      unchecked.current.delete(id);
      owner?.signedOutElsewhere?.(account);
    },
    [backends],
  );
  /** Tell the person, and clean this device, after accounts left because of another tab. */
  const leftElsewhere = useCallback(
    (gone: readonly SuiteAccount[]) => {
      for (const account of gone) {
        toast(
          process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
            ? `${account.name} was signed out.`
            : `${account.name} was signed out in another tab.`,
        );
        // The other tab counts what is unsaved and offers to discard it, but it cannot see edits
        // in a document that is open here.
        const open = hasOpenCopies(account.webId);
        // Close the copies that belong to this session now. By the time the
        // signing-out tab releases its lock a new session may be using others.
        const closing = closeOpenCopies(account.webId);
        void afterSignOut(account, async () => {
          // Signed in again meanwhile: what this device keeps is in use.
          if (onDevice().some(({ id }) => id === account.id)) return;
          void Promise.allSettled(cleanDevice(account));
          const documents = settleDocuments([account], false, closing);
          if (open) await noticeNotes([account], [], documents);
        }).catch(reportNoticeFailure);
      }
    },
    [cleanDevice, noticeNotes, onDevice, settleDocuments],
  );
  /**
   * Show and store `value`. An account that signed out in another tab leaves this one too, and
   * is never written back.
   */
  const publish = useCallback(
    (wanted: AccountsState, removed: readonly string[] = [], elsewhere = false) => {
      const gone = endedElsewhere(wanted.accounts);
      let value = wanted;
      for (const account of gone) {
        release(account);
        value = accountsReducer(value, { type: "remove", id: account.id });
      }
      const previous = current.current;
      if (
        previous.activeId !== value.activeId ||
        previous.accounts.find((account) => account.id === previous.activeId) !==
          value.accounts.find((account) => account.id === value.activeId)
      )
        ++sessionVersion.current;
      // An in-place switch clears them itself, before its own notices.
      if (previous.activeId && !value.accounts.some((account) => account.id === previous.activeId))
        dismissWorkToasts();
      store(value, removed, elsewhere);
      for (const account of value.accounts)
        if (!retiring.current.has(account.id)) allowDeviceWrites(account);
      changeStatus(
        !value.activeId
          ? "signed-out"
          : sessions.current.has(value.activeId) || unchecked.current.has(value.activeId)
            ? "ready"
            : "expired",
      );
      if (previous.activeId && previous.activeId !== value.activeId) {
        const departed = previous.accounts.find((account) => account.id === previous.activeId);
        if (departed)
          void purgeNativePodCache(departed.webId).catch(() => {
            // Sign-out awaits and reports purge failures; switches are synchronous.
          });
      }
      if (gone.length) leftElsewhere(gone);
    },
    [changeStatus, endedElsewhere, leftElsewhere, release, store],
  );
  const dispatch = (action: AccountsAction, removed?: readonly string[]) =>
    publish(accountsReducer(current.current, action), removed);

  useEffect(() => {
    let cancelled = false;
    const revision = ++generation.current;
    const meanwhile = { ended: new Set<string>(), all: false };
    restoring.current = meanwhile;
    let remembered = storedAccounts() ?? emptyAccounts;
    const atStart = remembered.accounts;
    persisted.current = new Set(atStart.map(({ id }) => id));
    if (!suiteEnv().NEXT_PUBLIC_SUITE_DEMO) {
      for (const account of remembered.accounts)
        if (account.kind === "demo")
          remembered = accountsReducer(remembered, { type: "remove", id: account.id });
    }
    /** Signed out in another tab, or in one that closed before it finished: never listed here. */
    let signedOut = signedOutAccounts();
    /** Those that another tab signed out while this one was open. */
    const elsewhere = new Set<string>();
    /** Sign-outs this tab found as it opened that have since finished, here or in another tab, with
     * the last check begun by then. */
    const finished = new Map<string, number>();
    let checks = 0;
    const without = (value: AccountsState, gone: readonly SuiteAccount[]) =>
      gone.reduce((state, { id }) => accountsReducer(state, { type: "remove", id }), value);
    remembered = without(remembered, signedOut);
    /** Clear what this device keeps for accounts that are no longer listed. */
    const forget = (forgotten: readonly SuiteAccount[]) => {
      if (!forgotten.length) return;
      const forgottenChat: SuiteAccount[] = [];
      for (const account of forgotten) {
        // Unsent Chat text is kept, and counted in the notice, unless an account on the same
        // WebID and storage still sends it (review M2, L1).
        if (
          !current.current.accounts.some((item) => samePod(item, account)) &&
          !forgottenChat.some((item) => samePod(item, account))
        )
          forgottenChat.push(account);
        void Promise.allSettled(cleanDevice(account)).then((results) => {
          for (const result of results)
            if (result.status === "rejected") reportNoticeFailure(result.reason);
        });
      }
      void noticeNotes(
        onePerWebId(forgotten).filter(
          ({ webId }) => !current.current.accounts.some((item) => item.webId === webId),
        ),
        forgottenChat,
        settleDocuments(forgotten),
      ).catch(reportNoticeFailure);
    };
    /** List a restored account in the place it already had, without choosing it. */
    const relist = (value: AccountsState, account: SuiteAccount): AccountsState =>
      value.accounts.some((item) => item.id === account.id)
        ? {
            ...value,
            accounts: value.accounts.map((item) => (item.id === account.id ? account : item)),
          }
        : {
            ...accountsReducer(value, { type: "remember", account }),
            activeId: value.activeId ?? account.id,
          };
    /** Unlist accounts; when the active one goes, one that is signed in takes its place. */
    const unlist = (value: AccountsState, gone: readonly SuiteAccount[]) => {
      const next = without(value, gone);
      const live = next.accounts.find(({ id }) => sessions.current.has(id));
      return live && next.activeId !== value.activeId ? { ...next, activeId: live.id } : next;
    };
    let opened = false;
    let recheckTimer: ReturnType<typeof setTimeout> | undefined;
    /** Accounts restored before the shell opened. */
    let landed: SuiteAccount[] = [];
    /** Lets go of a session restored for an account whose earlier sign-out is being finished. */
    const barred = new Map<string, () => void>();
    /** Accounts whose grant a provider refused before the shell opened. */
    const refused = new Set<string>();
    /** The restore each backend is working on, and how its latest one ended. */
    const rounds = new Map<SessionBackend, Promise<void>>();
    const settled = new Map<SessionBackend, { failed: boolean }>();
    /** Whether a later check could still find this account's session. */
    const canCheck = (backend: SessionBackend, account: SuiteAccount) =>
      (!settled.has(backend) && !refused.has(account.id)) || backend.unverified?.(account) === true;
    /** A backend that could still find it: more than one can serve accounts of the same kind. */
    const checkerOf = (account: SuiteAccount) =>
      backends.find((backend) => backend.kind === account.kind && canCheck(backend, account));
    const unrenewable = (backend: SessionBackend) =>
      backend.whenExpired === "remove" && !settled.get(backend)?.failed;
    const recheckLater = () => {
      clearTimeout(recheckTimer);
      if (unchecked.current.size) recheckTimer = setTimeout(recheckNow, RECHECK_MS);
    };
    /** Leave "loading" with what is known; accounts still being checked are unverified. */
    const open = () => {
      if (opened || cancelled) return;
      opened = true;
      clearTimeout(giveUp);
      restoring.current = undefined;
      let next = meanwhile.all ? emptyAccounts : remembered;
      for (const id of meanwhile.ended) next = accountsReducer(next, { type: "remove", id });
      for (const account of landed)
        if (sessions.current.has(account.id)) next = relist(next, account);
      // Demo sessions never expire. Keep an inactive remembered demo usable when switching accounts.
      const demo = backends.find((backend) => backend.kind === "demo");
      if (
        demo &&
        suiteEnv().NEXT_PUBLIC_SUITE_DEMO &&
        next.accounts.some((account) => account.id === demoAccount.id && account.kind === "demo")
      )
        sessions.current.set(demoAccount.id, demo);
      // A remembered account of a `whenExpired: "remove"` backend has no session to renew.
      const forgotten: SuiteAccount[] = [];
      for (const account of next.accounts) {
        if (sessions.current.has(account.id)) continue;
        const checker = checkerOf(account);
        const backend = checker ?? backends.find((item) => item.kind === account.kind);
        if (!backend) continue;
        if (checker) unchecked.current.set(account.id, checker);
        else if (unrenewable(backend)) forgotten.push(account);
      }
      // restore() may complete in any order; the remembered active pointer wins.
      if (remembered.activeId && !meanwhile.all)
        next = accountsReducer(next, { type: "switch", id: remembered.activeId });
      next = unlist(next, forgotten);
      // Someone who signed in before the restore finished stays on the account they chose.
      const signedIn = current.current;
      for (const account of signedIn.accounts)
        next = accountsReducer(next, { type: "remember", account });
      if (signedIn.activeId)
        next = accountsReducer(next, { type: "switch", id: signedIn.activeId });
      const unlisted = [...atStart, ...signedOut].filter(
        ({ id }) => !next.accounts.some((account) => account.id === id),
      );
      publish(
        next,
        unlisted.map(({ id }) => id),
      );
      forget([
        ...signedOut.filter(({ id }) => unlisted.some((account) => account.id === id)),
        ...forgotten,
      ]);
      recheckLater();
    };
    /** Take one live account from a backend, at start-up or whenever its check succeeds. */
    const land = (backend: SessionBackend, account: SuiteAccount, check: number) => {
      const { id } = account;
      // Two backends must never claim one account; the first restore keeps it.
      if (cancelled || sessions.current.has(id)) return;
      if (signedOut.some((item) => item.id === id)) {
        // Still being signed out: only if that fails is there a session left to let go of.
        if (retiring.current.has(id)) {
          barred.set(id, () => backend.discard?.(account));
          return;
        }
        // Once that sign-out is over, what a later check finds is a newer sign-in, made in another
        // tab. Letting go of it would end it there too.
        const over = elsewhere.has(id) || check > (finished.get(id) ?? checks);
        if (!over || signedOutAccounts().some((item) => item.id === id)) {
          backend.discard?.(account);
          return;
        }
        elsewhere.delete(id);
        signedOut = signedOut.filter((item) => item.id !== id);
      }
      if (retiring.current.has(id)) return;
      if (!opened) {
        // Signed out here before this restore finished.
        if (meanwhile.all || meanwhile.ended.has(id)) {
          backend.discard?.(account);
          return;
        }
        sessions.current.set(id, backend);
        landed.push(account);
        if (id === remembered.activeId) open();
        return;
      }
      const { accounts, activeId } = current.current;
      const listed = accounts.find((item) => item.id === id);
      // Signed out, or ended, while it was being checked: that stands.
      if (listed ? !unchecked.current.has(id) : revision !== generation.current) return;
      unchecked.current.delete(id);
      sessions.current.set(id, backend);
      if (
        listed?.kind === account.kind &&
        listed.webId === account.webId &&
        listed.issuer === account.issuer &&
        listed.storageUrl === account.storageUrl
      )
        // The same session as far as the open apps can tell: what is being typed stays.
        store({
          ...applyAccountDisplay(current.current, id, {
            ...(account.name !== account.webId && { name: account.name }),
            ...(account.photoUrl && { photoUrl: account.photoUrl }),
          }),
        });
      else publish(relist(current.current, account));
      if (id !== activeId) return;
      // The pod is reachable again for this account: what waits for that sends and reloads now.
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("focus"));
    };
    /** After the shell opened: end the accounts whose check found that no session is left. */
    const settle = (backend: SessionBackend) => {
      const ended = current.current.accounts.filter((account) => {
        const { id } = account;
        if (unchecked.current.get(id) !== backend || retiring.current.has(id)) return false;
        const checker = checkerOf(account);
        if (checker) unchecked.current.set(id, checker);
        return !checker;
      });
      for (const { id } of ended) unchecked.current.delete(id);
      if (ended.length && unrenewable(backend)) {
        publish(
          unlist(current.current, ended),
          ended.map(({ id }) => id),
        );
        forget(ended);
      } else if (ended.some(({ id }) => id === current.current.activeId)) {
        ++sessionVersion.current;
        changeStatus("expired");
      }
      recheckLater();
    };
    /** One restore at a time per backend; each account counts as soon as it is live. */
    const restore = (backend: SessionBackend, again = false) => {
      const running = rounds.get(backend);
      if (running) return running;
      const check = ++checks;
      const round = (async () => {
        let failed = false;
        if (backend.kind !== "demo" || suiteEnv().NEXT_PUBLIC_SUITE_DEMO)
          try {
            const take = (account: SuiteAccount) => land(backend, account, check);
            const accounts = backend.restoreAll
              ? await backend.restoreAll(take, { again })
              : [await backend.restore()].filter((account) => account !== null);
            for (const account of accounts) take(account);
          } catch (error) {
            // A backend that could not answer keeps its remembered accounts.
            failed = true;
            console.warn("Couldn't check remembered accounts:", error);
          }
        rounds.delete(backend);
        settled.set(backend, { failed });
        if (opened && !cancelled) settle(backend);
      })();
      rounds.set(backend, round);
      return round;
    };
    recheck.current = async () => {
      const waiting = new Set(unchecked.current.values());
      await Promise.all(
        [...waiting].map(async (backend) => {
          // A check that began before the connection came back may still fail: try once more.
          await rounds.get(backend);
          if (!cancelled && [...unchecked.current.values()].includes(backend))
            await restore(backend, true);
        }),
      );
    };
    const recheckNow = () => {
      if (navigator.onLine) void recheck.current();
      else recheckLater();
    };
    /** Another tab signed accounts out: they go here at once, whether or not they were checked. */
    const onSignedOut = ({ key, newValue }: StorageEvent) => {
      if (key !== SIGNED_OUT_KEY) return;
      const named = parseSignedOut(newValue);
      // No longer recorded: another tab finished that sign-out, or signed the account in again. The
      // first such event counts; a later one must not cover the checks begun in between.
      for (const { id } of signedOut)
        if (!finished.has(id) && !named.some((account) => account.id === id))
          finished.set(id, checks);
      const listed = opened ? current.current.accounts : [...landed, ...remembered.accounts];
      const gone = listed.filter(
        ({ id }, index) =>
          named.some((account) => account.id === id) &&
          !retiring.current.has(id) &&
          !ending.current.has(id) &&
          listed.findIndex((account) => account.id === id) === index,
      );
      if (!gone.length) return;
      for (const account of gone) {
        release(account);
        elsewhere.add(account.id);
      }
      signedOut = [...signedOut, ...gone];
      if (opened) {
        // The stored list is for the tab that signs out: by now it may hold a newer sign-in.
        publish(unlist(current.current, gone), [], true);
        leftElsewhere(gone);
      } else {
        remembered = without(remembered, gone);
        landed = landed.filter((account) => !gone.some(({ id }) => id === account.id));
      }
    };
    window.addEventListener("storage", onSignedOut);
    window.addEventListener("online", recheckNow);
    window.addEventListener("focus", recheckNow);
    // Finish what a closed tab, or a failure, left of a sign-out. Until then its account cannot
    // sign in again here, because this would end the new session too.
    for (const account of signedOut) {
      retiring.current.add(account.id);
      void Promise.allSettled([
        afterSignOut(account, async () => {
          // The tab that was signing it out has finished, or it signed in again.
          if (!signedOutAccounts().some(({ id }) => id === account.id)) return;
          return await endSession(
            backends.find(({ kind }) => kind === account.kind),
            account,
          );
        }),
      ]).then((results) => {
        retiring.current.delete(account.id);
        try {
          finishSignOut(results);
          finished.set(account.id, checks);
        } catch (error) {
          console.warn("Couldn't finish an earlier sign-out:", error);
          // It stays signed out here, and the next start tries again.
          barred.get(account.id)?.();
        }
      });
    }
    const giveUp = setTimeout(open, RESTORE_BOUND_MS);
    void Promise.all(backends.map((backend) => restore(backend))).then(open);
    const unsubscribe = backends.map((backend) =>
      backend.onExpired((accountId) => {
        if (backend.whenExpired === "remove") {
          // Sign-out runs the usual cleanup; the backend has already let go of the session.
          // A backend that names the lost account still holds its other sessions.
          for (const [id, owner] of [...sessions.current])
            if (owner === backend && (accountId === undefined || id === accountId))
              void removeAccount.current(id).catch(() => {});
          return;
        }
        // An ID ends that one account's session; without one, every session of this backend.
        // An account named here can also be one that was still being checked: that has its answer.
        const ended = [...sessions.current, ...(accountId === undefined ? [] : unchecked.current)]
          .filter(
            ([id, owner]) => owner === backend && (accountId === undefined || id === accountId),
          )
          .map(([id]) => id);
        if (!opened && accountId !== undefined) refused.add(accountId);
        for (const id of ended) {
          sessions.current.delete(id);
          unchecked.current.delete(id);
        }
        const activeId = current.current.activeId;
        if (activeId !== null && ended.includes(activeId)) {
          // Handles keyed to the old session (isActiveAccount(…, version)) end with it.
          ++sessionVersion.current;
          changeStatus("expired");
        }
      }),
    );
    // Another tab changed the list, or this page was asleep while one may have.
    const follow = () => {
      if (!opened) return;
      const { accounts } = current.current;
      if (endedElsewhere(accounts).length) publish(current.current);
      else {
        const stored = storedAccounts();
        // Two tabs signed in at once and the other wrote last: put this one's account back.
        if (
          stored &&
          accounts.some(
            ({ id }) =>
              persisted.current.has(id) &&
              !retiring.current.has(id) &&
              !ending.current.has(id) &&
              !stored.accounts.some((item) => item.id === id),
          )
        )
          persist(current.current);
      }
    };
    const onStorage = ({ key }: StorageEvent) => {
      if (key !== ACCOUNTS_KEY) return;
      follow();
      retireNotices();
    };
    const onPageShow = ({ persisted: slept }: PageTransitionEvent) => {
      if (!slept) return;
      follow();
      retireNotices();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      cancelled = true;
      ++generation.current;
      unchecked.current.clear();
      clearTimeout(giveUp);
      clearTimeout(recheckTimer);
      window.removeEventListener("storage", onSignedOut);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", recheckNow);
      window.removeEventListener("focus", recheckNow);
      for (const stop of unsubscribe) stop();
    };
  }, [
    backends,
    changeStatus,
    cleanDevice,
    endedElsewhere,
    leftElsewhere,
    noticeNotes,
    persist,
    publish,
    release,
    retireNotices,
    settleDocuments,
    store,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the accounts change.
  useEffect(retireNotices, [state.accounts, retireNotices]);

  const chooseStorage = (choice: StorageChoice, signal: AbortSignal) =>
    new Promise<string | undefined>((resolve) => {
      const answer = (storage?: string) => {
        signal.removeEventListener("abort", stop);
        setStorageRequest((open) => (open === request ? undefined : open));
        resolve(storage);
      };
      const stop = () => answer();
      const request: StorageRequest = { ...choice, answer };
      signal.addEventListener("abort", stop, { once: true });
      setStorageRequest(request);
    });
  const signInWith = async (
    kind: SuiteAccount["kind"],
    hint: SignInHint,
    options?: SignInOptions,
  ) => {
    if (retiring.current.size + ending.current.size > 0) throw new SignInError("in-progress");
    const revision = generation.current;
    const attempt = ++signInAttempt.current;
    const backend = backends.find((item) => item.kind === kind);
    if (!backend || (kind === "demo" && !suiteEnv().NEXT_PUBLIC_SUITE_DEMO))
      throw new SignInError("unavailable");
    const pending = signingIn.current;
    pending.set(backend, (pending.get(backend) ?? 0) + 1);
    const attempts = signInAttempts.current;
    attempts.add(attempt);
    let account: SuiteAccount;
    try {
      account = await backend.signIn(hint, { chooseStorage, ...options });
    } finally {
      pending.set(backend, (pending.get(backend) ?? 1) - 1);
      attempts.delete(attempt);
    }
    // A sign-out, a newer sign-in or a remount wins over this one. A newer sign-in wins while
    // it is still waiting (it is what the person did last) or once it has completed (that
    // advanced the generation); one that failed or was cancelled has nothing to win with, so
    // it does not cost the person a sign-in they completed. Switching accounts while the
    // sign-in window is open does not win either: the backend has already committed the
    // session, and the person finished signing in after the switch, so the new account is
    // kept and made active.
    const superseded = [...attempts].some((other) => other > attempt);
    if (revision !== generation.current || superseded) {
      // The backend must not keep a session for an account this provider does not list. A
      // sign-in still pending on the same backend may share that session and decides instead.
      if (!pending.get(backend) && sessions.current.get(account.id) !== backend)
        backend.discard?.(account);
      throw new Error("The account changed while signing in. Please try again.");
    }
    ++generation.current;
    markSignedOut([account], false);
    unchecked.current.delete(account.id);
    signedInAt.current.set(account.id, Date.now());
    sessions.current.set(account.id, backend);
    dispatch({ type: "remember", account });
    return account;
  };
  const signIn = (hint: SignInHint, options?: SignInOptions) => signInWith("solid", hint, options);
  const signInDemo = () => signInWith("demo", { webId: demoAccount.webId });
  /**
   * Close the documents these accounts have open while their sessions still save, so that no
   * more than needed is left unsaved on the device. Resolves within `closeOpenCopies`'s bound.
   */
  const closeDocuments = async (accounts: readonly SuiteAccount[]) => {
    await Promise.all(onePerWebId(accounts).map(({ webId }) => closeOpenCopies(webId)));
    // A sign-in that started meanwhile gives way, as one from before does.
    ++generation.current;
  };
  const signOut = (id = current.current.activeId ?? ""): Promise<void> => {
    const running = leavingNow.current.get(id);
    if (running) return running;
    ending.current.add(id);
    const release = holdSignOut(current.current.accounts.filter((item) => item.id === id));
    const run = endAccount(id, release).finally(() => {
      release();
      leavingNow.current.delete(id);
      ending.current.delete(id);
    });
    leavingNow.current.set(id, run);
    return run;
  };
  /** `closed` hears when nothing more is sent with the session but its end. */
  const endAccount = async (id: string, closed: () => void) => {
    ++generation.current;
    const listedAccount = () => current.current.accounts.find((item) => item.id === id);
    const leaving = listedAccount();
    // Recorded before anything is waited for: a page closed meanwhile signs out at its next start.
    // Only a Solid sign-in is stored here; the extension keeps and ends its own connection.
    if (leaving?.kind === "solid") markSignedOut([leaving], true);
    const recorded = () => signedOutAccounts().some((item) => item.id === id);
    const wasRecorded = recorded();
    if (leaving && hasOpenCopies(leaving.webId)) await closeDocuments([leaving]);
    const account = listedAccount();
    if (!account) return;
    const liveBackend = sessions.current.get(id);
    const backend = liveBackend ?? backends.find((item) => item.kind === account.kind);
    retiring.current.add(id);
    restoring.current?.ended.add(id);
    const failures: unknown[] = [];
    try {
      const cleanup = beforeSignOut(account, liveBackend);
      if (cleanup) await boundedCleanup(cleanup);
    } catch (error) {
      failures.push(error);
    }
    sessions.current.delete(id);
    unchecked.current.delete(id);
    if (wasRecorded && !recorded()) {
      // Signed in again in another tab while this one waited: that sign-in stands, and only this
      // tab lets go.
      backend?.signedOutElsewhere?.(account);
      retiring.current.delete(id);
      dispatch({ type: "remove", id });
      return;
    }
    // Keep pending outbox items: signing out must not discard unsent changes.
    dispatch({ type: "remove", id }, [id]);
    closed();
    const cleaned = cleanDevice(account);
    const listed = current.current.accounts;
    const documents = settleDocuments([account]);
    // Unsent Chat text is kept for this WebID and storage and counted in the notice, which
    // offers Discard; no other account sends it unless one shares both (review M2, L1).
    // The notice waits on IndexedDB; sign-out never waits on the notice.
    void noticeNotes(
      listed.some((item) => item.webId === account.webId) ? [] : [account],
      listed.some((item) => samePod(item, account)) ? [] : [account],
      documents,
    ).catch(reportNoticeFailure);
    try {
      const results = await Promise.allSettled([...cleaned, endSession(backend, account)]);
      await documents;
      finishSignOut(results as PromiseSettledResult<SignOutResult>[], failures);
    } finally {
      retiring.current.delete(id);
    }
  };
  removeAccount.current = signOut;
  /** This tab's accounts, those other tabs added, and any whose sign-in is stored unlisted. */
  const everyAccount = async (listed: readonly SuiteAccount[]): Promise<SuiteAccount[]> => {
    const stored = await Promise.all(
      backends.map((backend) =>
        within(
          (async () => (await backend.storedAccounts?.()) ?? [])(),
          REMEMBERED_BOUND_MS,
          [] as SuiteAccount[],
        ),
      ),
    );
    const found = new Map([...onDevice(), ...listed].map((account) => [account.id, account]));
    for (const account of stored.flat()) if (!found.has(account.id)) found.set(account.id, account);
    return [...found.values()];
  };
  const signOutAll = async () => {
    ++generation.current;
    if (restoring.current) restoring.current.all = true;
    // Recorded before anything is waited for, as for one account.
    const listed = onDevice();
    for (const { id } of listed) ending.current.add(id);
    const release = holdSignOut(listed);
    markSignedOut(
      listed.filter(({ kind }) => kind === "solid"),
      true,
    );
    try {
      await endEveryAccount(listed, release);
    } finally {
      release();
      retiring.current.clear();
      for (const { id } of listed) ending.current.delete(id);
    }
  };
  const endEveryAccount = async (listed: readonly SuiteAccount[], closed: () => void) => {
    if (current.current.accounts.some(({ webId }) => hasOpenCopies(webId)))
      await closeDocuments(current.current.accounts);
    for (const { id } of current.current.accounts) retiring.current.add(id);
    const previous = (await everyAccount(listed)).map((account) => {
      const liveBackend = sessions.current.get(account.id);
      return {
        account,
        liveBackend,
        backend: liveBackend ?? backends.find((b) => b.kind === account.kind),
      };
    });
    for (const { account } of previous) retiring.current.add(account.id);
    markSignedOut(
      previous.map(({ account }) => account).filter(({ kind }) => kind === "solid"),
      true,
    );
    const cleanups = previous
      .map(({ account, liveBackend }) => beforeSignOut(account, liveBackend))
      .filter((value) => value !== undefined)
      .map(boundedCleanup);
    const cleanupResults = cleanups.length ? await Promise.allSettled(cleanups) : [];
    sessions.current.clear();
    unchecked.current.clear();
    const accounts = previous.map(({ account }) => account);
    dispatch(
      { type: "clear" },
      accounts.map(({ id }) => id),
    );
    closed();
    const cleaned = accounts.flatMap(cleanDevice);
    // Saved data of accounts that left this device earlier goes too.
    purgeDeviceKeys();
    try {
      // Lists that earlier builds kept for the whole device, too.
      clearRecentItems(localStorage);
      clearRecentSearches(localStorage);
      clearAccountPreferences(localStorage);
    } catch {
      /* Browser storage may be blocked. */
    }
    const documents = settleDocuments(accounts, true);
    // The notice waits on IndexedDB; sign-out never waits on the notice.
    void noticeNotes(
      onePerWebId(accounts),
      accounts.filter(
        (account, index) => accounts.findIndex((item) => samePod(item, account)) === index,
      ),
      documents,
    ).catch(reportNoticeFailure);
    const results = await Promise.allSettled([
      ...cleaned,
      ...previous.map(({ account, backend }) => endSession(backend, account)),
    ]);
    await documents;
    finishSignOut([...cleanupResults, ...results] as PromiseSettledResult<SignOutResult>[]);
  };
  const active = state.accounts.find((a) => a.id === state.activeId) ?? null;
  const reauth = () => {
    const account = current.current.accounts.find((a) => a.id === current.current.activeId);
    if (!account) return Promise.reject(new SignInError("unavailable"));
    // Reauthenticate exactly this account: a provider hint could land in another account.
    return signInWith(account.kind, { webId: account.webId });
  };
  const authenticatedFetch: typeof fetch = async (input, init) => {
    const account = current.current.accounts.find((a) => a.id === current.current.activeId);
    const backend = account && sessions.current.get(account.id);
    if (
      account &&
      !backend &&
      unchecked.current.has(account.id) &&
      !retiring.current.has(account.id)
    )
      throw notChecked();
    if (
      !account ||
      !backend ||
      currentStatus.current !== "ready" ||
      retiring.current.has(account.id)
    )
      throw new Error("Sign in to continue");
    return fetchOf(backend, account)(input, init);
  };
  /** For an unchecked account: refuses to send, then holds the first session that is verified. */
  const fetchWhenChecked = (account: SuiteAccount, options?: FetchForOptions): typeof fetch => {
    let bound: typeof fetch | undefined;
    return async (input, init) => {
      const backend = sessions.current.get(account.id);
      if (!backend && unchecked.current.has(account.id) && !retiring.current.has(account.id))
        throw notChecked();
      if (!backend || retiring.current.has(account.id)) throw new Error("Sign in to continue");
      bound ??= fetchOf(backend, account, options);
      return await bound(input, init);
    };
  };
  const retry = async () => {
    setChecking(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, RESTORE_BOUND_MS);
    });
    try {
      await Promise.race([recheck.current(), bound]);
    } finally {
      clearTimeout(timer);
      setChecking(false);
    }
  };
  const activeBackend = active
    ? (sessions.current.get(active.id) ?? unchecked.current.get(active.id))
    : undefined;
  const grantResource = activeBackend?.grantResource
    ? async (url: string, options?: GrantResourceOptions) => {
        const account = current.current.accounts.find((a) => a.id === current.current.activeId);
        const backend = account && sessions.current.get(account.id);
        if (account && !backend && unchecked.current.has(account.id)) throw notChecked();
        if (!account || !backend?.grantResource || currentStatus.current !== "ready")
          throw new Error("Sign in to continue");
        return options
          ? backend.grantResource(account, url, options)
          : backend.grantResource(account, url);
      }
    : undefined;
  return (
    <AccountsContext.Provider
      value={{
        status,
        active,
        accounts: state.accounts,
        getActiveAccount,
        isActiveAccount,
        isSignedInAccount: (id) => sessions.current.has(id) && !retiring.current.has(id),
        isLockedAccount: (id) =>
          state.accounts.some(
            (account) =>
              account.id === id &&
              backends.some((item) => item.kind === account.kind && item.locked?.(account)),
          ),
        fetchFor: (account, options) => {
          const backend = sessions.current.get(account.id);
          if (!backend && unchecked.current.has(account.id) && !retiring.current.has(account.id))
            return fetchWhenChecked(account, options);
          if (!backend || retiring.current.has(account.id)) throw new Error("Sign in to continue");
          return fetchOf(backend, account, options);
        },
        sessionVersion: sessionVersion.current,
        signIn,
        signInDemo,
        signInWith,
        signingOut,
        backendKinds: backends.map((backend) => backend.kind),
        ...(active &&
          status === "ready" &&
          unchecked.current.has(active.id) && { unverified: { checking, retry } }),
        ...(nativeUnlock ? { nativeUnlock } : {}),
        ...(storageRequest ? { storageRequest } : {}),
        add: signIn,
        // Not a generation change: a sign-in still in progress completes and is recorded.
        switchTo: (id) => {
          const request = ++switching.current;
          const switchNow = (unfinished: (() => unknown)[] = []) => {
            // A later switch request supersedes this one.
            if (request !== switching.current) return;
            // An Undo, View or error toast raised for one account must not stay on screen, or
            // be actionable, under the next (sst-78ot). Sign-out notices are raised after a
            // sign-out switches accounts, so only this in-place switch clears them.
            if (id !== current.current.activeId) toast.dismiss();
            dispatch({ type: "switch", id });
            // Raised after the dismissal above, so the person sees it under the new account.
            for (const notify of unfinished) {
              // What could not finish stays on screen, also when that account signs out.
              const id = notify();
              if (typeof id === "string" || typeof id === "number") lasting.add(id);
            }
          };
          // Pending work of the account being left (Tasks' confirmed deletes) commits first.
          const waiting =
            id === current.current.activeId
              ? undefined
              : beforeSwitch(
                  current.current.accounts.find((item) => item.id === current.current.activeId),
                );
          if (waiting) void waiting.then(switchNow);
          else switchNow();
        },
        signOut,
        signOutAll,
        reauth,
        fetch: authenticatedFetch,
        ...(grantResource && { grantResource }),
        updateAccountDisplay: (id, display) => {
          const value = applyAccountDisplay(current.current, id, display);
          if (value === current.current) return;
          // Not a session change: no status, version or reminder side effects.
          store(value);
        },
      }}
    >
      {children}
    </AccountsContext.Provider>
  );
}

export { useAccounts } from "./accounts-context";
