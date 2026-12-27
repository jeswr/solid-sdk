// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  entryEntity,
  fromStored,
  JournalPrivacyError,
  type JournalStore,
} from "@jeswr/solid-journal";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { accessDenied, createBin, NO_ACCESS, podTime } from "@/lib/bin";
import { lendFirstLoad } from "@/lib/lend-first-load";
import { reloadOnChange } from "@/lib/pod-reloads";
import { ownerOnlyContainers } from "@/lib/private-container";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { ACCOUNTS_KEY, parseAccounts } from "@/shell/lib/accounts-store";
import { ensureSample } from "../demo/sample";
import { openJournalData } from "../lib/data/store";
import { createJournalDrafts, draftPhotos, type JournalDrafts } from "../lib/drafts";
import { createPhotoCache } from "../lib/photo-cache";
import { reservePhotos } from "../lib/photo-references";
import { BinStore } from "./bin-store";
import { JournalController } from "./journal-controller";

interface JournalContextValue {
  controller: JournalController;
  store: JournalStore;
  drafts: JournalDrafts;
  /** Recently deleted entries. */
  bin: BinStore;
  /** A photo, kept at hand once it has been read. */
  photo: (url: string) => Promise<Blob>;
}
/** The accounts this browser lists; undefined when it can't say. */
function listedAccounts() {
  try {
    const accounts = localStorage.getItem(ACCOUNTS_KEY);
    return accounts === null ? undefined : parseAccounts(accounts).accounts;
  } catch {
    // Blocked storage holds no drafts either.
    return undefined;
  }
}
/** Whether this person is still signed in: the other tab that signed them out removed them. */
const listed = ({ webId }: PodSession) =>
  listedAccounts()?.some((account) => account.webId === webId) ?? true;
/** Whether this person is signed in to that storage here too, where its drafts are offered. */
const inUse = (webId: string, storageUrl: string) =>
  listedAccounts()?.some(
    (account) => account.webId === webId && account.storageUrl === storageUrl,
  ) ?? false;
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
    let releaseDrafts: (() => void) | undefined;
    void (async () => {
      const journal = await openJournalData(session);
      opening = journal;
      await journal.initialize({ opening: true });
      if (!live) return;
      const bin = new BinStore({
        store: journal,
        open: async () => {
          const { storage } = await openPodClient(session);
          return {
            storage,
            bin: createBin({
              storage,
              folder: journal.container,
              now: () => podTime(session.fetch, journal.container),
              onCleanupDenied: () => {
                if (live)
                  toast.error(
                    `${NO_ACCESS} Your entry is back. We couldn't remove the copy from Recently deleted.`,
                  );
              },
              secure: ownerOnlyContainers(session, "journal").require,
              parse: (url, dataset) => {
                const data = entryEntity.parse(url, dataset);
                return data && { ...fromStored(data), url, etag: null };
              },
            }),
          };
        },
        inUse: () => {
          if (drafts.hasUnstored()) return undefined;
          const waiting = controller.photosWaiting();
          const drafted = draftPhotos(() => localStorage);
          return waiting && drafted && new Set([...waiting, ...drafted]);
        },
        restored: () => controller.reload(),
      });
      const controller: JournalController = new JournalController(
        journal,
        (error) =>
          toast.error(
            accessDenied(error)
              ? NO_ACCESS
              : "Couldn't save your journal. Your words are kept here for retry.",
          ),
        bin,
        () =>
          toast.warning(
            "Your pod has no bin. The entry was deleted for good. Any photos were kept.",
          ),
      );
      removals = controller;
      const drafts = createJournalDrafts(
        () => localStorage,
        session,
        () => session.active?.() !== false,
        () => listed(session),
        (storageUrl) => inUse(session.webId, storageUrl),
        () => reservePhotos(journal.container),
      );
      releaseDrafts = drafts.dispose;
      const photo = createPhotoCache((url) => journal.photo(url));
      setValue({ controller, store: journal, drafts, bin, photo });
      // Registering only helps other apps find the journal, so it never holds up the entries.
      void journal.register().then(
        () => {
          // Show the warning registration may have left on the store.
          if (live && journal.registrationWarning)
            setValue({ controller, store: journal, drafts, bin, photo });
        },
        () => {
          if (live) warnRegistrationFailed("Journal entries");
        },
      );
      await controller.load(async (options) => {
        const entries = await journal.list(options);
        if (session.mode !== "demo" || entries.length) return entries;
        const { store, take } = lendFirstLoad(journal, "list");
        await ensureSample(session, store);
        return take();
      });
      if (!live) return;
      stop = reloadOnChange(
        session,
        // One that waited its turn may find a save under way.
        async () => !controller.getSnapshot().saving && controller.reload(),
        (url) =>
          (url === session.storageUrl || url.startsWith(journal.container)) &&
          // Recently deleted entries are not part of the journal.
          !url.startsWith(`${journal.container}.trash/`) &&
          !controller.getSnapshot().saving,
      );
    })().catch((cause) => {
      if (live) {
        setError(true);
        if (cause instanceof JournalPrivacyError) setPrivacyMessage(cause.message);
        if (accessDenied(cause)) setPrivacyMessage(NO_ACCESS);
        if (cause instanceof JournalPrivacyError && cause.canMakePrivate && opening)
          setRepair(opening);
      }
    });
    return () => {
      live = false;
      stop?.();
      removals?.dispose();
      releaseDrafts?.();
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
                if (accessDenied(cause)) setPrivacyMessage(NO_ACCESS);
                toast.error(
                  accessDenied(cause)
                    ? NO_ACCESS
                    : "Couldn't make your journal private. Reconnect and try again.",
                );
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
export function useDeleted() {
  const { bin } = useJournal();
  return useSyncExternalStore(bin.subscribe, bin.getSnapshot, bin.getSnapshot);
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
