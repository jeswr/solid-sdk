// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { JournalPrivacyError, type JournalStore } from "@jeswr/solid-journal";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { lendFirstLoad } from "@/lib/lend-first-load";
import { reloadOnChange } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { ACCOUNTS_KEY, parseAccounts } from "@/shell/lib/accounts-store";
import { ensureSample } from "../demo/sample";
import { openJournalData } from "../lib/data/store";
import { createJournalDrafts, type JournalDrafts } from "../lib/drafts";
import { JournalController } from "./journal-controller";

interface JournalContextValue {
  controller: JournalController;
  store: JournalStore;
  drafts: JournalDrafts;
}
/** Whether this browser still lists the account: the other tab that signed it out removed it. */
function listed({ webId, storageUrl }: PodSession): boolean {
  try {
    const accounts = localStorage.getItem(ACCOUNTS_KEY);
    return (
      accounts === null ||
      parseAccounts(accounts).accounts.some(
        (account) => account.webId === webId && account.storageUrl === storageUrl,
      )
    );
  } catch {
    // Blocked storage holds no drafts either.
    return true;
  }
}
const Context = createContext<JournalContextValue | null>(null);
export function JournalProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  fallback: (
    error: boolean,
    retry: () => void,
    makePrivate?: () => void,
    message?: string,
  ) => ReactNode;
}) {
  const [value, setValue] = useState<JournalContextValue | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [repair, setRepair] = useState<JournalStore | null>(null);
  const [privacyMessage, setPrivacyMessage] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries setup
  useEffect(() => {
    let live = true;
    setValue(null);
    setError(false);
    setRepair(null);
    setPrivacyMessage(undefined);
    let stop: (() => void) | undefined;
    let opening: JournalStore | undefined;
    let removals: JournalController | undefined;
    void (async () => {
      const journal = await openJournalData(session);
      const { store, take } = lendFirstLoad(journal, "list");
      opening = journal;
      await journal.initialize({ opening: true });
      await ensureSample(session, store);
      if (!live) return;
      const controller = new JournalController(journal, () =>
        toast.error("Couldn't save your journal. Your words are kept here for retry."),
      );
      removals = controller;
      const drafts = createJournalDrafts(
        () => localStorage,
        session,
        () => session.active?.() !== false,
        () => listed(session),
      );
      setValue({ controller, store: journal, drafts });
      // Registering only helps other apps find the journal, so it never holds up the entries.
      void journal.register().then(
        () => {
          // Show the warning registration may have left on the store.
          if (live && journal.registrationWarning) setValue({ controller, store: journal, drafts });
        },
        () => {
          if (live) warnRegistrationFailed("Journal entries");
        },
      );
      // The demo's sample check has just listed the journal; don't list it again. It reports no
      // skipped entries, so a journal it could not list whole is read as usual.
      await controller.load(
        session.mode === "demo"
          ? (options) => take().catch(() => journal.list(options))
          : undefined,
      );
      if (!live) return;
      stop = reloadOnChange(
        session,
        // One that waited its turn may find a save under way.
        async () => !controller.getSnapshot().saving && controller.load(),
        (url) =>
          (url === session.storageUrl || url.startsWith(journal.container)) &&
          !controller.getSnapshot().saving,
      );
    })().catch((cause) => {
      if (live) {
        setError(true);
        if (cause instanceof JournalPrivacyError) setPrivacyMessage(cause.message);
        if (cause instanceof JournalPrivacyError && cause.canMakePrivate && opening)
          setRepair(opening);
      }
    });
    return () => {
      live = false;
      stop?.();
      removals?.dispose();
    };
  }, [session, attempt]);
  return value ? (
    <Context value={value}>{children}</Context>
  ) : (
    fallback(
      error,
      () => setAttempt((n) => n + 1),
      repair
        ? () => {
            setError(false);
            void repair.makePrivate().then(
              () => setAttempt((n) => n + 1),
              (cause) => {
                setError(true);
                if (cause instanceof JournalPrivacyError) setPrivacyMessage(cause.message);
                toast.error("Couldn't make your journal private. Reconnect and try again.");
              },
            );
          }
        : undefined,
      privacyMessage,
    )
  );
}
export function useDrafts() {
  const { drafts } = useJournal();
  return useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot);
}
export function useJournal() {
  useDateRefresh();
  const context = useContext(Context);
  if (!context) throw new Error("Journal provider is required");
  const state = useSyncExternalStore(
    context.controller.subscribe,
    context.controller.getSnapshot,
    context.controller.getSnapshot,
  );
  return { ...context, ...state };
}
