// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
/**
 * The shell's offline layer (02-suite-shell §10): connection state for the OfflinePill, the
 * active account's outbox, the once-per-account offline hint and the recent-items index.
 *
 * Connection state lives in one monitor per page (it survives the shell remounting between
 * routes). Components outside `OfflineProvider` (dev fixtures, tests) fall back to
 * `navigator.onLine`.
 */
import { toast, toastDurations } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { clearOfflineCopies } from "@/lib/session/device-storage";
import {
  type Connectivity,
  createConnectivity,
  probeReachable,
  probeTarget,
} from "../lib/connectivity";
import { pageDocumentTitle } from "../lib/document-title";
import {
  type ConflictChoice,
  createLocalOutbox,
  EMPTY_OUTBOX,
  type Outbox,
  type OutboxSnapshot,
  outboxKey,
} from "../lib/outbox";
import {
  isRecordablePath,
  parseRecentItems,
  recentHref,
  recordRecentItem,
} from "../lib/recent-items";
import { clearRecentItems, recentItemsKey, recentItemsRevision } from "../lib/recent-items-storage";
import { appForPath } from "../lib/registry";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { useAllPreferences } from "../settings/preferences";
import { ConnectionContext, useConnectionState } from "./connection-state";
import { useCombinedOutbox } from "./edit-context";
import { offlineHint } from "./offline-words";
import { useOutboxSession } from "./outbox-session";
import { rememberPage } from "./service-worker";

export { useConnectionState } from "./connection-state";

const timers = {
  setTimeout: (callback: () => void, ms: number) => window.setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => window.clearTimeout(handle as number),
  now: () => Date.now(),
};
let monitor: Connectivity | null = null;
let probeAccount: Pick<SuiteAccount, "kind" | "storageUrl"> | null = null;

function connectivity(): Connectivity {
  if (monitor) return monitor;
  const created = createConnectivity({
    online: navigator.onLine,
    probe: () =>
      probeReachable(fetch.bind(window), probeTarget(probeAccount, location.origin), timers),
    timers,
  });
  addEventListener("online", () => created.online());
  addEventListener("offline", () => created.offline());
  monitor = created;
  return created;
}
const subscribeShell = (onChange: () => void) => connectivity().subscribe(onChange);
const shellState = () => connectivity().getState();
const shellConnection = { subscribe: subscribeShell, getSnapshot: shellState };
// A remembered sign-in can read saved copies, but cannot authorize a write yet.
const checkingConnection = {
  subscribe: subscribeShell,
  getSnapshot: (): "offline" | "reconnecting" =>
    shellState() === "offline" ? "offline" : "reconnecting",
};

/** Test override. Authenticated sessions use the WebID-scoped SDK adapter. */
export type OutboxFactory = (accountId: string) => Outbox;
const outboxes = new Map<string, Outbox>();
export const localOutboxFactory: OutboxFactory = (accountId) => {
  const existing = outboxes.get(accountId);
  if (existing) return existing;
  let storage: Storage | null = null;
  try {
    storage = localStorage;
  } catch {
    /* Memory only. */
  }
  const created = createLocalOutbox({
    storage,
    key: outboxKey(accountId),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  });
  outboxes.set(accountId, created);
  return created;
};
export const OutboxFactoryContext = createContext<OutboxFactory | null>(null);

interface OfflineContextValue {
  outbox: Outbox | null;
  discards: DeferredDiscard;
}
const OfflineContext = createContext<OfflineContextValue | null>(null);

interface NamedPage {
  pathname: string;
  title: string;
}
type NamePage = (update: (current: NamedPage | null) => NamedPage | null) => void;
const PageTitleContext = createContext<NamePage>(() => {});

/**
 * Names the current page in the recent-items index. Next applies the root metadata title after
 * a client page sets `document.title`, so shell pages pass their title here instead.
 */
export function useRecentTitle(title: string | undefined) {
  const name = useContext(PageTitleContext);
  const pathname = usePathname();
  useEffect(() => {
    if (!title) return;
    const page = { pathname, title };
    name(() => page);
    return () => name((current) => (current === page ? null : current));
  }, [name, pathname, title]);
}

const noSubscribe = () => () => {};
const emptySnapshot = () => EMPTY_OUTBOX;

export interface OutboxBinding {
  snapshot: OutboxSnapshot;
  enqueue(change: { label: string; where: string }): string | null;
  retry(id: string): Promise<void>;
  retryAll(): Promise<void>;
  resolve(conflictId: string, choice: ConflictChoice): Promise<void>;
}
/** The active account's outbox; empty and inert outside the shell or while signed out. */
export function useOutbox(): OutboxBinding {
  const outbox = useContext(OfflineContext)?.outbox ?? null;
  const [subscribe, getSnapshot] = useMemo(
    () =>
      outbox
        ? [(onChange: () => void) => outbox.subscribe(onChange), () => outbox.getSnapshot()]
        : [noSubscribe, emptySnapshot],
    [outbox],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, emptySnapshot);
  return {
    snapshot,
    enqueue: (change) => outbox?.enqueue(change) ?? null,
    retry: async (id) => outbox?.retry(id),
    retryAll: async () => outbox?.retryAll(),
    resolve: async (id, choice) => outbox?.resolve(id, choice),
  };
}

export interface DeferredDiscard {
  /** Unreadable records of the active outbox waiting out their Undo window. */
  hidden: ReadonlySet<string>;
  /** Hide one unreadable record and delete it from this outbox once the Undo window closes. */
  schedule(id: string, conflict: boolean): void;
}
const NONE: ReadonlySet<string> = new Set();
const INERT: DeferredDiscard = { hidden: NONE, schedule: () => {} };
/** The active outbox's pending discards; inert outside the shell. */
export function useDeferredDiscard(): DeferredDiscard {
  return useContext(OfflineContext)?.discards ?? INERT;
}

interface Hidden {
  outbox: Outbox | null;
  ids: ReadonlySet<string>;
}
const NO_HIDDEN: Hidden = { outbox: null, ids: NONE };
/**
 * Discarding an unreadable record cannot be reversed once it reaches the outbox, so the record is
 * hidden and deleted only after the Undo window. The provider owns this rather than a sheet, so
 * every sheet and the status chip agree, and closing a sheet does not stop the delete. Each
 * discard is bound to the outbox it was chosen in: switching account or leaving the suite inside
 * the window cancels it and withdraws its toast, failing towards keeping data.
 */
function useDeferredDiscards(outbox: Outbox | null): DeferredDiscard {
  const [state, setState] = useState(NO_HIDDEN);
  const pending = useRef(new Map<string, { timer: number; toastId: string | number }>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new outbox cancels the old one's discards.
  useEffect(() => {
    const scheduled = pending.current;
    return () => {
      for (const { timer, toastId } of scheduled.values()) {
        window.clearTimeout(timer);
        toast.dismiss(toastId);
      }
      scheduled.clear();
      setState(NO_HIDDEN);
    };
  }, [outbox]);
  const hidden = state.outbox === outbox ? state.ids : NONE;
  // A hidden record cannot be asked for again, so each ID has at most one timer.
  const schedule = useCallback(
    (id: string, conflict: boolean) => {
      if (!outbox) return;
      const target = outbox;
      const show = (visible: boolean) =>
        setState((current) => {
          if (current.outbox !== target)
            return visible ? current : { outbox: target, ids: new Set([id]) };
          const ids = new Set(current.ids);
          if (visible) ids.delete(id);
          else ids.add(id);
          return { outbox: target, ids };
        });
      show(false);
      let toastId: string | number = "";
      const timer = window.setTimeout(() => {
        pending.current.delete(id);
        toast.dismiss(toastId);
        void Promise.resolve()
          .then(() => target.discardUnreadable?.(id))
          .catch(() => toast.error("Couldn't discard this record. It is still on this device."))
          .finally(() => show(true));
      }, toastDurations.undo);
      toastId = toast(conflict ? "Unreadable conflict discarded" : "Unreadable change discarded", {
        action: {
          label: "Undo",
          onClick: () => {
            window.clearTimeout(timer);
            pending.current.delete(id);
            show(true);
          },
        },
      });
      pending.current.set(id, { timer, toastId });
    },
    [outbox],
  );
  return useMemo(() => ({ hidden, schedule }), [hidden, schedule]);
}

/** This tab's last suite page, and a page it opened under another account (never recorded). */
interface LastSeen {
  accountId: string;
  pathname: string;
  inherited: string | null;
}
const LAST_SEEN_KEY = "suite.recent.last-seen.v2";
const FRESH: LastSeen = { accountId: "", pathname: "", inherited: null };
function readLastSeen(): LastSeen {
  try {
    const value = JSON.parse(sessionStorage.getItem(LAST_SEEN_KEY) ?? "null") as Partial<LastSeen>;
    if (
      value &&
      typeof value.accountId === "string" &&
      typeof value.pathname === "string" &&
      (value.inherited === null || typeof value.inherited === "string")
    )
      return { accountId: value.accountId, pathname: value.pathname, inherited: value.inherited };
  } catch {
    /* Unavailable or malformed: start fresh. */
  }
  return FRESH;
}
function writeLastSeen(value: LastSeen) {
  try {
    sessionStorage.setItem(LAST_SEEN_KEY, JSON.stringify(value));
  } catch {
    /* Session storage may be unavailable. */
  }
}

function OfflineEffects({ pageTitle, outbox }: { pageTitle?: string; outbox: Outbox | null }) {
  const { active, status, isActiveAccount } = useAccounts();
  const { preferences, update, ready } = useAllPreferences();
  const state = useConnectionState();
  const session = useOutboxSession();
  const pathname = usePathname();
  const hinted = useRef("");
  // The page each account was last seen on, and a page opened under another account.
  const lastSeen = useRef<LastSeen | null>(null);
  const accountId = active?.id ?? "";
  const { webId, storageUrl } = active ?? {};
  useEffect(() => {
    probeAccount = active ? { kind: active.kind, storageUrl: active.storageUrl } : null;
  }, [active]);
  // Send what is waiting once the storage answers again.
  useEffect(() => {
    if (state === "online" && (!session || session.storage))
      void outbox?.reconnected().catch(() => {
        // Durable failures remain visible in the sheet; session cancellation is expected.
      });
  }, [state, outbox, session]);
  useEffect(() => {
    if (!outbox || !accountId) return;
    const storage = (event: StorageEvent) => {
      if (event.key === outboxKey(accountId) || event.key === null) outbox.reload();
    };
    addEventListener("storage", storage);
    return () => removeEventListener("storage", storage);
  }, [outbox, accountId]);
  const hint = useRef<string | number | undefined>(undefined);
  // What the hint says stops being true with the connection back.
  useEffect(() => {
    if (state !== "online" || hint.current === undefined) return;
    toast.dismiss(hint.current);
    hint.current = undefined;
  }, [state]);
  // The first time each account goes offline, explain what still works.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `update` is a fresh closure each render.
  useEffect(() => {
    if (state !== "offline" || !ready || !accountId || preferences.offlineHintSeen) return;
    if (hinted.current === accountId) return;
    hinted.current = accountId;
    const app = appForPath(pathname);
    // Keep the note editor and the invitation's reply button clear on a phone.
    hint.current = toast(offlineHint(app), {
      duration: 8000,
      ...(app?.slug === "recipes" || app?.slug === "events" ? { position: "top-center" } : {}),
    });
    update("offlineHintSeen", true);
  }, [state, ready, accountId, preferences.offlineHintSeen]);
  // Titles and paths only: the index behind /offline.
  useEffect(() => {
    if (status !== "ready" || !accountId || !ready) return;
    // After an account switch or sign-out the open page belongs to the previous account:
    // never copy it (or its title, which can name a document) into the new account's list.
    // Sign-in lives outside the suite layout, so this tab's last page survives in session storage:
    // "Add another account" and sign-out return the new account to the previous one's page.
    lastSeen.current ??= readLastSeen();
    const previous = lastSeen.current;
    // Kept until the user navigates, so a reload on that page still skips it.
    const inherited =
      previous.accountId && previous.accountId !== accountId && previous.pathname === pathname
        ? pathname
        : previous.inherited === pathname
          ? pathname
          : null;
    lastSeen.current = { accountId, pathname, inherited };
    writeLastSeen(lastSeen.current);
    if (!preferences.offline) {
      try {
        clearRecentItems(localStorage, accountId);
        // The apps' own copies too, also of those that aren't open.
        if (webId && storageUrl) clearOfflineCopies({ webId, storageUrl });
      } catch {
        /* The index is a convenience; storage may be unavailable. */
      }
      return;
    }
    if (inherited === pathname || !isRecordablePath(pathname)) return;
    // Next may apply a route's title after its pathname changes, including streamed metadata.
    const revision = recentItemsRevision();
    const key = recentItemsKey(accountId);
    let recorded: { title: string; href: string } | undefined;
    const record = () => {
      // Account changes invalidate writes synchronously, before React cleans up this effect.
      if (revision !== recentItemsRevision() || !isActiveAccount(accountId)) return;
      const title = pageDocumentTitle() ?? pageTitle ?? document.title;
      // Slides and some other apps show one item or another on one path.
      const href = recentHref(pathname, window.location.search);
      if (title === recorded?.title && href === recorded.href) return;
      recorded = { title, href };
      try {
        const next = recordRecentItem(
          parseRecentItems(localStorage.getItem(key)),
          { title, href },
          new Date(),
        );
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* The index is a convenience; storage may be unavailable. */
      }
    };
    const timer = window.setTimeout(record, 0);
    const observer = new MutationObserver(record);
    // A page can also name itself once its content loads.
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    rememberPage(pathname);
    const stop = () => {
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("storage", cleared);
    };
    // A deletion in another tab ends this visit just as a clear here does.
    function cleared(event: StorageEvent) {
      if (event.newValue === null && (event.key === null || event.key === key)) stop();
    }
    window.addEventListener("storage", cleared);
    return stop;
  }, [
    status,
    webId,
    storageUrl,
    accountId,
    ready,
    preferences.offline,
    pageTitle,
    pathname,
    isActiveAccount,
  ]);
  return null;
}

function ConnectionAnnouncement() {
  const state = useConnectionState();
  const initial = useRef(state);
  const changed = useRef(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (state !== initial.current) changed.current = true;
    if (!changed.current && state === "online") return;
    const timer = window.setTimeout(() => {
      setMessage(
        state === "offline"
          ? "You're offline"
          : state === "reconnecting"
            ? "Reconnecting…"
            : "Back online",
      );
    }, 500);
    return () => window.clearTimeout(timer);
  }, [state]);
  return (
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </span>
  );
}

export function OfflineProvider({
  pageTitle,
  children,
}: {
  /** Recorded with the path in the recent-items index. */
  pageTitle?: string;
  children: ReactNode;
}) {
  const { active, unverified } = useAccounts();
  const factory = useContext(OutboxFactoryContext);
  const session = useOutboxSession();
  const accountId = active?.id;
  const base = useMemo(() => {
    if (!accountId) return null;
    if (factory) return factory(accountId);
    if (active.kind === "demo") return localOutboxFactory(accountId);
    return session?.adapter ?? null;
  }, [factory, accountId, active?.kind, session?.adapter]);
  const outbox = useCombinedOutbox(base);
  const discards = useDeferredDiscards(outbox);
  const value = useMemo(() => ({ outbox, discards }), [outbox, discards]);
  const pathname = usePathname();
  const [named, setNamed] = useState<NamedPage | null>(null);
  // A title named for an earlier path never labels the page now open.
  const title = pageTitle ?? (named?.pathname === pathname ? named.title : undefined);
  return (
    <ConnectionContext.Provider value={unverified ? checkingConnection : shellConnection}>
      <OfflineContext.Provider value={value}>
        <PageTitleContext.Provider value={setNamed}>
          <OfflineEffects {...(title !== undefined ? { pageTitle: title } : {})} outbox={outbox} />
          <ConnectionAnnouncement />
          {children}
        </PageTitleContext.Provider>
      </OfflineContext.Provider>
    </ConnectionContext.Provider>
  );
}
