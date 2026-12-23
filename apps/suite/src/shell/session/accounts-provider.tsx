// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";

import type { FetchForOptions } from "@jeswr/pod-auth";
import { useT } from "@jeswr/suite-i18n/react";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { clearCalendarCachesFor } from "@/apps/calendar/state/offline-cache";
import {
  countLocalUnsentChat,
  countUnsentChat,
  discardUnsentChat,
} from "@/apps/chat/state/discard-unsent";
import { canonicalStorage } from "@/apps/chat/state/outbox";
import {
  clearContactsCachesFor,
  discardQueuedContactChangesFor,
} from "@/apps/contacts/state/offline-cache";
import { purgeDrivePins } from "@/apps/drive/state/pins";
import { clearNotesCachesFor, discardQueuedCapturesFor } from "@/apps/notes/lib/offline/keys";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { clearReminderTray, retireReminderSurfaces } from "@/apps/tasks/state/reminder-surfaces";
import { ownerOf, revokeDrafts } from "@/feedback/draft";
import { purgeAccountDrafts } from "@/lib/session/app-draft-cleanup";
import { purgeNativePodCache } from "@/lib/session/native-pod-cache";
import { clearAccountPreferences } from "../lib/account-storage";
import {
  ACCOUNTS_KEY,
  type AccountDisplay,
  type AccountsAction,
  type AccountsState,
  accountsReducer,
  applyAccountDisplay,
  emptyAccounts,
  markSignOut,
  parseAccounts,
  pendingSignOuts,
  serializeAccounts,
} from "../lib/accounts-store";
import { suiteEnv } from "../lib/env";
import { clearRecentItems } from "../lib/recent-items";
import { clearRecentSearches } from "../lib/search-results";
import { countKeptChanges, keptChangesPhrase, keptIsSingular } from "../lib/settings-offline";
import { AccountsContext } from "./accounts-context";
import { DemoBackend, demoAccount } from "./demo-backend";
import { ExtensionBackend } from "./extension-backend";
import { beforeSignOut } from "./sign-out-cleanup";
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

function showNotice({ notice, message, persistent }: SignOutNotice): void {
  const text = message ? <CatalogNotice message={message} /> : notice;
  // An instruction is never timed out (WCAG 2.2.1): it stays until the person closes it.
  if (persistent)
    toast(text, { duration: Number.POSITIVE_INFINITY, closeButton: true, dismissible: true });
  else toast(text);
}

/** The device-only work a sign-out notice covers. */
interface Waiting {
  /** WebIDs whose notes and Contacts changes wait. */
  webIds: readonly string[];
  /**
   * Accounts (WebID and storage) whose unsent Chat messages wait, with how many. Chat's drafts
   * and legacy queue copies are kept per WebID only: `includeLocal` marks the one entry per WebID
   * that covers them, and none while another account of that WebID is signed in (review F1).
   */
  chat: readonly { account: ChatAccount; count: number; includeLocal: boolean }[];
}
type ChatAccount = Pick<SuiteAccount, "webId" | "storageUrl">;
/** Chat keeps one queue per WebID and storage root. */
const sameChat = (a: ChatAccount, b: ChatAccount) =>
  a.webId === b.webId && canonicalStorage(a.storageUrl) === canonicalStorage(b.storageUrl);

/**
 * Notes made or changed offline, Contacts changes made offline, and Chat messages never sent
 * stay on this device for their account only (no other account lists them) and are saved or
 * sent when that account signs in again. They hold personal details (contact names, emails,
 * phones, private messages), so signing out says so and offers to discard them: they are never
 * kept, or deleted, without the person knowing (review M2). Returns the notice's id, or
 * undefined when nothing waits.
 */
function noticeQueuedNotes(
  { webIds, chat }: Waiting,
  onDismiss: (id: string | number) => void,
): string | number | undefined {
  const kept = {
    ...countKeptChanges(webIds),
    chat: chat.reduce((sum, { count }) => sum + count, 0),
  };
  const phrase = keptChangesPhrase(kept);
  if (!phrase) return undefined;
  const one = keptIsSingular(kept);
  // Notes and Contacts changes are saved; Chat messages are sent again, or drafts restored.
  const saved = kept.notes + kept.noteChanges + kept.contacts > 0;
  const outcome = !kept.chat
    ? "will be saved"
    : saved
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
          for (const webId of webIds) {
            discardQueuedCapturesFor(webId);
            discardQueuedContactChangesFor(webId);
          }
          for (const { account, includeLocal } of chat)
            void discardUnsentChat(account, undefined, includeLocal);
        },
      },
      onDismiss: () => onDismiss(id),
    },
  );
  return id;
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

/**
 * End an account's session, remembering until it has ended that it must (see `pendingSignOuts`).
 * A failure stays remembered, so the next start tries again instead of signing the person in.
 * A grant the person declined to unlock is the exception: `lockedSignOut` tells them that it
 * stays on the device and to sign out again.
 */
async function endSession(
  backend: SessionBackend | undefined,
  account: SuiteAccount,
): Promise<SignOutResult> {
  const result = await backend?.signOut(account);
  markSignOut(account, false);
  return result;
}

/** Drafts and searches that a sign-out removes, and one the page closed on may have left. */
function purgeSignedOut(account: SuiteAccount): void {
  try {
    clearRecentSearches(localStorage, account.id);
    purgeAccountDrafts(localStorage, account);
    revokeDrafts(localStorage, ownerOf(account.id));
  } catch {
    /* Browser storage may be blocked. */
  }
}

/** The longest an account switch waits for its before-switch handlers. */
export const BEFORE_SWITCH_BOUND_MS = 3000;
/** Resolving to `false` reports work that could not finish under the account being left. */
type SwitchHandler = (from: SuiteAccount) => unknown;
interface SwitchRegistration {
  run: SwitchHandler;
  unfinished?: (() => void) | undefined;
}
const switchHandlers = new Set<SwitchRegistration>();

/**
 * Work that must finish under the current account before an in-place switch, such as a delete
 * confirmed inside its Undo window. `switchTo` waits for every handler, at most
 * `BEFORE_SWITCH_BOUND_MS`, then switches. `unfinished` runs after the switch for a handler
 * that was still running at the bound or resolved to `false`, so the person is told that the
 * work may not have finished instead of losing it silently.
 */
export function onBeforeSwitch(handler: SwitchHandler, unfinished?: () => void): () => void {
  const registration = { run: handler, unfinished };
  switchHandlers.add(registration);
  return () => {
    switchHandlers.delete(registration);
  };
}

/** Resolves with the notices of the handlers that did not finish. */
function beforeSwitch(from: SuiteAccount | undefined): Promise<(() => void)[]> | undefined {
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
  grantResource?(url: string): Promise<SessionResourceGrant>;
  /** The native unlock preference (sst-e090); absent when no backend keeps one. */
  nativeUnlock?: NativeUnlockControl;
  /** Set while a sign-in waits for the person to pick one of their WebID's storages. */
  storageRequest?: StorageRequest;
  /** Show a name or photo the person just saved to their profile (sst-6d96). Display only. */
  updateAccountDisplay?(id: string, display: AccountDisplay): void;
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
  const retiring = useRef(new Set<string>());
  const generation = useRef(0);
  const switching = useRef(0);
  const signInAttempt = useRef(0);
  /** The sign-in attempts a backend has not answered yet. */
  const signInAttempts = useRef(new Set<number>());
  const signingIn = useRef(new Map<SessionBackend, number>());
  const sessionVersion = useRef(0);
  const removeAccount = useRef<(id: string) => Promise<void>>(async () => {});
  /** Open sign-out notices, by toast id, with the accounts whose waiting work they cover. */
  const notesNotices = useRef(new Map<string | number, Waiting>());
  /**
   * Tell the person what the departed accounts left waiting on this device. Chat's queue is
   * counted first (IndexedDB); an account that signed in again meanwhile is left out.
   */
  const noticeNotes = useCallback(
    async (webIds: readonly string[], chatAccounts: readonly ChatAccount[] = []) => {
      const queued = await Promise.all(
        chatAccounts.map(async (account) => ({
          account,
          count: await countUnsentChat(account, undefined, false),
        })),
      );
      const listed = current.current.accounts;
      // The WebID-wide drafts count once, and only when no listed account still uses them.
      const localCounted = new Set(listed.map((item) => item.webId));
      const counted = queued.map(({ account, count }) => {
        const includeLocal = !localCounted.has(account.webId);
        localCounted.add(account.webId);
        const local = includeLocal ? countLocalUnsentChat(account.webId) : 0;
        return { account, count: count + local, includeLocal };
      });
      const waiting: Waiting = {
        webIds: webIds.filter((webId) => !listed.some((item) => item.webId === webId)),
        chat: counted.filter(
          ({ account, count }) => count > 0 && !listed.some((item) => sameChat(item, account)),
        ),
      };
      const id = noticeQueuedNotes(waiting, (closed) => notesNotices.current.delete(closed));
      if (id !== undefined) notesNotices.current.set(id, waiting);
    },
    [],
  );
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
  const publish = useCallback(
    (value: AccountsState) => {
      const previous = current.current;
      if (
        previous.activeId !== value.activeId ||
        previous.accounts.find((account) => account.id === previous.activeId) !==
          value.accounts.find((account) => account.id === value.activeId)
      )
        ++sessionVersion.current;
      current.current = value;
      setState(value);
      try {
        localStorage.setItem(ACCOUNTS_KEY, serializeAccounts(value));
      } catch {
        /* Memory-only when browser storage is blocked. */
      }
      changeStatus(
        !value.activeId ? "signed-out" : sessions.current.has(value.activeId) ? "ready" : "expired",
      );
      if (previous.activeId && previous.activeId !== value.activeId) {
        const departed = previous.accounts.find((account) => account.id === previous.activeId);
        if (departed)
          void purgeNativePodCache(departed.webId).catch(() => {
            // Sign-out awaits and reports purge failures; switches are synchronous.
          });
      }
    },
    [changeStatus],
  );
  const dispatch = (action: AccountsAction) => publish(accountsReducer(current.current, action));

  useEffect(() => {
    let cancelled = false;
    const revision = ++generation.current;
    let remembered = emptyAccounts;
    try {
      remembered = parseAccounts(localStorage.getItem(ACCOUNTS_KEY));
    } catch {
      /* No remembered session. */
    }
    if (!suiteEnv().NEXT_PUBLIC_SUITE_DEMO) {
      for (const account of remembered.accounts)
        if (account.kind === "demo")
          remembered = accountsReducer(remembered, { type: "remove", id: account.id });
    }
    // Finish sign-outs that the page closed on before anything restores their grants.
    const leaving = pendingSignOuts();
    const finished = leaving.length
      ? Promise.allSettled(
          leaving.map((account) =>
            endSession(
              backends.find((backend) => backend.kind === account.kind),
              account,
            ),
          ),
        ).then((results) => {
          try {
            finishSignOut(results);
          } catch (error) {
            console.warn("Couldn't finish signing out:", error);
          }
        })
      : undefined;
    const restoring = () =>
      Promise.all(
        backends.map(async (backend) => {
          if (backend.kind === "demo" && !suiteEnv().NEXT_PUBLIC_SUITE_DEMO) return null;
          try {
            const accounts = backend.restoreAll
              ? await backend.restoreAll()
              : [await backend.restore()].filter((account) => account !== null);
            return { backend, accounts };
          } catch {
            // A backend that could not answer keeps its remembered accounts (as expired).
            return { backend, accounts: [] as SuiteAccount[], failed: true };
          }
        }),
      );
    void (finished ? finished.then(restoring) : restoring()).then((restored) => {
      if (cancelled || revision !== generation.current) return;
      let next = remembered;
      for (const { id } of leaving) next = accountsReducer(next, { type: "remove", id });
      // Read again: an account that ended, then signed in from another tab, is wanted here.
      const failing = pendingSignOuts().filter(({ id }) => leaving.some((item) => item.id === id));
      for (const result of restored) {
        if (!result) continue;
        for (const account of result.accounts) {
          // Its sign-out failed again: it stays signed out here, and the next start retries.
          if (failing.some(({ id }) => id === account.id)) {
            result.backend.discard?.(account);
            continue;
          }
          // Two backends must never claim one account; the first restore keeps it.
          if (sessions.current.has(account.id)) continue;
          sessions.current.set(account.id, result.backend);
          next = accountsReducer(next, { type: "remember", account });
        }
      }
      // A remembered account of a `whenExpired: "remove"` backend has no session to renew.
      const left = leaving.filter(({ id }) => !sessions.current.has(id));
      for (const account of left) purgeSignedOut(account);
      const forgotten: SuiteAccount[] = [...left];
      for (const backend of backends) {
        if (backend.whenExpired !== "remove") continue;
        if (restored.some((result) => result?.backend === backend && "failed" in result)) continue;
        for (const account of next.accounts) {
          if (account.kind !== backend.kind || sessions.current.has(account.id)) continue;
          forgotten.push(account);
          next = accountsReducer(next, { type: "remove", id: account.id });
        }
      }
      // Demo sessions never expire. Keep an inactive remembered demo usable when switching accounts.
      const demo = backends.find((backend) => backend.kind === "demo");
      if (
        demo &&
        suiteEnv().NEXT_PUBLIC_SUITE_DEMO &&
        next.accounts.some((account) => account.id === demoAccount.id && account.kind === "demo")
      )
        sessions.current.set(demoAccount.id, demo);
      // restore() may complete in any order; the remembered active pointer wins.
      if (remembered.activeId)
        next = accountsReducer(next, { type: "switch", id: remembered.activeId });
      publish(next);
      const forgottenWebIds = new Set<string>();
      const forgottenChat: SuiteAccount[] = [];
      for (const account of forgotten) {
        try {
          clearRecentItems(localStorage, account.id);
          clearAccountPreferences(localStorage, account);
        } catch {
          /* Browser storage may be blocked. */
        }
        // The tray's reminder items name this account's tasks (review F7).
        void clearReminderTray(account.id);
        // Unsent Chat text is kept, and counted in the notice, unless an account on the same
        // WebID and storage still sends it (review M2, L1).
        if (
          !current.current.accounts.some((item) => sameChat(item, account)) &&
          !forgottenChat.some((item) => sameChat(item, account))
        )
          forgottenChat.push(account);
        if (!current.current.accounts.some((item) => sameChat(item, account)))
          void purgeDrivePins(account).catch(reportNoticeFailure);
        // These caches are keyed by WebID: another account of the same person still uses them.
        if (current.current.accounts.some((item) => item.webId === account.webId)) continue;
        void clearTasksCachesFor(account.webId);
        clearContactsCachesFor(account.webId);
        clearCalendarCachesFor(account.webId);
        clearNotesCachesFor(account.webId);
        forgottenWebIds.add(account.webId);
        void purgeNativePodCache(account.webId).catch(() => {});
      }
      void noticeNotes([...forgottenWebIds], forgottenChat).catch(reportNoticeFailure);
    });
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
        const ended = [...sessions.current]
          .filter(
            ([id, owner]) => owner === backend && (accountId === undefined || id === accountId),
          )
          .map(([id]) => id);
        for (const id of ended) sessions.current.delete(id);
        const activeId = current.current.activeId;
        if (activeId !== null && ended.includes(activeId)) {
          // Handles keyed to the old session (isActiveAccount(…, version)) end with it.
          ++sessionVersion.current;
          changeStatus("expired");
        }
      }),
    );
    return () => {
      cancelled = true;
      ++generation.current;
      for (const stop of unsubscribe) stop();
    };
  }, [backends, changeStatus, publish, noticeNotes]);

  // When an account signs in again, its waiting notes will be sent: its sign-out notice must no
  // longer offer to discard them (review D6). Other accounts' waiting notes keep a notice.
  useEffect(() => {
    for (const [id, { webIds, chat }] of [...notesNotices.current]) {
      const back =
        webIds.some((webId) => state.accounts.some((item) => item.webId === webId)) ||
        chat.some(({ account }) => state.accounts.some((item) => sameChat(item, account)));
      if (!back) continue;
      notesNotices.current.delete(id);
      toast.dismiss(id);
      void noticeNotes(
        webIds,
        chat.map(({ account }) => account),
      ).catch(reportNoticeFailure);
    }
  }, [state.accounts, noticeNotes]);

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
    if (retiring.current.size > 0) throw new SignInError("in-progress");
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
    markSignOut(account, false);
    sessions.current.set(account.id, backend);
    dispatch({ type: "remember", account });
    return account;
  };
  const signIn = (hint: SignInHint, options?: SignInOptions) => signInWith("solid", hint, options);
  const signInDemo = () => signInWith("demo", { webId: demoAccount.webId });
  const signOut = async (id = current.current.activeId ?? "") => {
    ++generation.current;
    const account = current.current.accounts.find((item) => item.id === id);
    if (!account) return;
    const liveBackend = sessions.current.get(id);
    const backend = liveBackend ?? backends.find((item) => item.kind === account.kind);
    retiring.current.add(id);
    // Only a Solid sign-in is stored here; the extension keeps and ends its own connection.
    if (account.kind === "solid") markSignOut(account, true);
    const failures: unknown[] = [];
    try {
      const cleanup = beforeSignOut(account, liveBackend);
      if (cleanup) await cleanup;
    } catch (error) {
      failures.push(error);
    }
    sessions.current.delete(id);
    try {
      clearRecentItems(localStorage, id);
      clearRecentSearches(localStorage, id);
      clearAccountPreferences(localStorage, account);
    } catch {
      /* Browser storage may be blocked. */
    }
    // Keep pending outbox items: signing out must not discard unsent changes.
    dispatch({ type: "remove", id });
    // These caches are keyed by WebID: another account of the same person still uses them.
    const shared = current.current.accounts.some((item) => item.webId === account.webId);
    const tasksCleanup = shared ? undefined : clearTasksCachesFor(account.webId);
    if (!shared) {
      clearContactsCachesFor(account.webId);
      clearCalendarCachesFor(account.webId);
      clearNotesCachesFor(account.webId);
    }
    // Unsent Chat text is kept for this WebID and storage and counted in the notice, which
    // offers Discard; no other account sends it unless one shares both (review M2, L1).
    const chatShared = current.current.accounts.some((item) => sameChat(item, account));
    // The notice waits on IndexedDB; sign-out never waits on the notice.
    void noticeNotes(shared ? [] : [account.webId], chatShared ? [] : [account]).catch(
      reportNoticeFailure,
    );
    try {
      const results = await Promise.allSettled([
        tasksCleanup,
        // The tray's reminder items name this account's tasks (review F7).
        clearReminderTray(id),
        shared ? undefined : purgeNativePodCache(account.webId),
        chatShared ? undefined : purgeDrivePins(account),
        endSession(backend, account),
      ]);
      finishSignOut(results, failures);
    } finally {
      retiring.current.delete(id);
    }
  };
  removeAccount.current = signOut;
  const signOutAll = async () => {
    ++generation.current;
    const previous = current.current.accounts.map((account) => {
      const liveBackend = sessions.current.get(account.id);
      return {
        account,
        liveBackend,
        backend: liveBackend ?? backends.find((b) => b.kind === account.kind),
      };
    });
    for (const { account } of previous) {
      retiring.current.add(account.id);
      if (account.kind === "solid") markSignOut(account, true);
    }
    const cleanups = previous
      .map(({ account, liveBackend }) => beforeSignOut(account, liveBackend))
      .filter((value) => value !== undefined);
    const cleanupResults = cleanups.length ? await Promise.allSettled(cleanups) : [];
    sessions.current.clear();
    try {
      clearRecentItems(localStorage);
      clearRecentSearches(localStorage);
      clearAccountPreferences(localStorage);
    } catch {
      /* Browser storage may be blocked. */
    }
    dispatch({ type: "clear" });
    const tasksCleanups = previous.map(({ account }) => clearTasksCachesFor(account.webId));
    for (const { account } of previous) {
      clearContactsCachesFor(account.webId);
      clearCalendarCachesFor(account.webId);
    }
    const webIds = [...new Set(previous.map(({ account }) => account.webId))];
    for (const webId of webIds) clearNotesCachesFor(webId);
    const chatAccounts = previous
      .map(({ account }) => account)
      .filter((account, index, all) => all.findIndex((item) => sameChat(item, account)) === index);
    // The notice waits on IndexedDB; sign-out never waits on the notice.
    void noticeNotes(webIds, chatAccounts).catch(reportNoticeFailure);
    try {
      const results = await Promise.allSettled([
        ...previous.flatMap(({ account, backend }, index) => [
          tasksCleanups[index],
          clearReminderTray(account.id),
          purgeNativePodCache(account.webId),
          purgeDrivePins(account),
          endSession(backend, account),
        ]),
      ]);
      finishSignOut([...cleanupResults, ...results]);
    } finally {
      retiring.current.clear();
    }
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
      !account ||
      !backend ||
      currentStatus.current !== "ready" ||
      retiring.current.has(account.id)
    )
      throw new Error("Sign in to continue");
    return backend.fetchFor(account)(input, init);
  };
  const activeBackend = active ? sessions.current.get(active.id) : undefined;
  const grantResource = activeBackend?.grantResource
    ? async (url: string) => {
        const account = current.current.accounts.find((a) => a.id === current.current.activeId);
        const backend = account && sessions.current.get(account.id);
        if (!account || !backend?.grantResource || currentStatus.current !== "ready")
          throw new Error("Sign in to continue");
        return backend.grantResource(account, url);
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
        fetchFor: (account, options) => {
          const backend = sessions.current.get(account.id);
          if (!backend || retiring.current.has(account.id)) throw new Error("Sign in to continue");
          return backend.fetchFor(account, options);
        },
        sessionVersion: sessionVersion.current,
        signIn,
        signInDemo,
        signInWith,
        backendKinds: backends.map((backend) => backend.kind),
        ...(nativeUnlock ? { nativeUnlock } : {}),
        ...(storageRequest ? { storageRequest } : {}),
        add: signIn,
        // Not a generation change: a sign-in still in progress completes and is recorded.
        switchTo: (id) => {
          const request = ++switching.current;
          const switchNow = (unfinished: (() => void)[] = []) => {
            // A later switch request supersedes this one.
            if (request !== switching.current) return;
            // An Undo, View or error toast raised for one account must not stay on screen, or
            // be actionable, under the next (sst-78ot). Sign-out notices are raised after a
            // sign-out switches accounts, so only this in-place switch clears them.
            if (id !== current.current.activeId) toast.dismiss();
            dispatch({ type: "switch", id });
            // Raised after the dismissal above, so the person sees it under the new account.
            for (const notify of unfinished) notify();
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
          current.current = value;
          setState(value);
          try {
            localStorage.setItem(ACCOUNTS_KEY, serializeAccounts(value));
          } catch {
            /* Memory-only when browser storage is blocked. */
          }
        },
      }}
    >
      {children}
    </AccountsContext.Provider>
  );
}

export { useAccounts } from "./accounts-context";
