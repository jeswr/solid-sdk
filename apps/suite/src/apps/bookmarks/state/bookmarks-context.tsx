// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { type BookmarkData, parseBookmark } from "@jeswr/solid-bookmark";
import { BookmarkPrivacyError, createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { accessDenied, type Bin, createBin, NO_ACCESS, podTime } from "@/lib/bin";
import { changeTouches, foldersOf, groupReloads } from "@/lib/pod-reloads";
import { ownerOnlyContainers, PrivateContainerError } from "@/lib/private-container";
import { UNSAVED_BOOKMARK } from "@/lib/session/app-draft-cleanup";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";
import { signedOutAccounts } from "@/shell/session/signed-out";
import { ensureSample } from "../demo/sample";
import { createLibraryStore, type LibraryStore, type Unsaved } from "./library-store";

const Context = createContext<LibraryStore | null>(null);
const BinContext = createContext<Bin<BookmarkData> | null>(null);
const COPY_REFUSED = "bookmarks.copy-refused";
const DISCOVERY_TIMEOUT_MS = 30_000;
/** The same bound as the bookmark package's own reads. */
const BOOKMARK_MAX_BYTES = 1_048_576;
function failureReason(error: unknown): string {
  if (accessDenied(error)) return `${NO_ACCESS} Check your permissions before trying again.`;
  if (error instanceof BookmarkPrivacyError || error instanceof PrivateContainerError)
    return error.message;
  if (error instanceof StorageError) {
    switch (error.code) {
      case "unauthenticated":
        return "Your pod requires you to sign in again before saving bookmarks.";
      case "rate-limited":
        return "Your pod is receiving too many requests. Wait before retrying.";
      case "precondition-failed":
        return "This changed somewhere else first, so your change wasn't saved. The latest version is shown.";
    }
  }
  return "Couldn't save your change. Try again.";
}
function saveFailureMessage(error: unknown, { left, total }: Unsaved): string {
  const reason = failureReason(error);
  // The rest did change: "nothing happened" would be wrong, and doing it again finishes the job.
  return total > 1 ? `${reason} ${left} of ${total} bookmarks were left as they were.` : reason;
}
export function BookmarksProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  /** Shown when the storage can't be opened. */
  fallback: (retry: () => void, denied: boolean) => ReactNode;
}) {
  const [store, setStore] = useState<LibraryStore | null>(null);
  const [bin, setBin] = useState<Bin<BookmarkData> | null>(null);
  const [error, setError] = useState<boolean | "forbidden">(false);
  const [attempt, setAttempt] = useState(0);
  const accounts = useRef<AccountsContextValue | null>(null);
  accounts.current = useOptionalAccounts();
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries storage discovery.
  useEffect(() => {
    let live = true;
    const opening = accounts.current;
    /** Whether this account is still the one chosen, even while its session has expired: that is
     * when saves fail. The session's own `active` ends with the app, so ask the shell. */
    const current = () => {
      if (!opening?.active) return true;
      const account = opening.getActiveAccount?.();
      return (
        account?.webId === session.webId &&
        account.storageUrl === session.storageUrl &&
        // Signing out can take a while, with the messages of this account already closed.
        !signedOutAccounts().some(({ id }) => id === account.id)
      );
    };
    const active = () => session.active?.() !== false && current();
    const controller = new AbortController();
    let opened: LibraryStore | undefined;
    let off: (() => void) | undefined;
    // Cleanup clears this timer, so it only fires while the effect is live.
    const timeout = setTimeout(() => {
      controller.abort();
      setError(true);
    }, DISCOVERY_TIMEOUT_MS);
    setStore(null);
    setBin(null);
    setError(false);
    void Promise.resolve()
      .then(async () => {
        controller.signal.throwIfAborted();
        const { storage } = await openPodClient(session, { signal: controller.signal });
        clearTimeout(timeout);
        if (!live || controller.signal.aborted) return;
        const repository = createBookmarkRepository({
          storage,
          fetch: session.fetch,
          profile: session.webId,
          collectionStorage: {
            getItem: (key) => window.localStorage.getItem(key),
            setItem: (key, value) => window.localStorage.setItem(key, value),
          },
          ...(session.mode === "demo"
            ? {
                verifyOwnerOnly: (url: string) =>
                  verifyPrivateDemoAccess(session, url, session.webId),
              }
            : {}),
        });
        await ensureSample(session, repository);
        if (!live) return;
        const folder = new URL("bookmarks/", session.storageUrl).href;
        const deleted = createBin<BookmarkData>({
          storage,
          folder,
          now: () => podTime(session.fetch, folder),
          onCleanupDenied: () => {
            if (active())
              toast.error(
                `${NO_ACCESS} Your bookmark is back. We couldn't remove the copy from Recently deleted.`,
              );
          },
          secure: ownerOnlyContainers(session, "bookmarks").require,
          parse: parseBookmark,
        });
        opened = createLibraryStore(
          repository,
          (error, unsaved) => {
            const message = saveFailureMessage(error, unsaved);
            if (!unsaved.closed) {
              if (active()) toast.error(message);
              return;
            }
            // The person moved to another app. After a switch of account it is not theirs to see.
            if (!current()) return;
            const { text } = unsaved.closed;
            // Signing out takes it away (`AppDraftCleanup`).
            const id = `${UNSAVED_BOOKMARK}${session.webId}:${crypto.randomUUID()}`;
            const copy = async (typed: string) => {
              try {
                if (current()) await navigator.clipboard.writeText(typed);
                toast.dismiss(id);
                toast.dismiss(COPY_REFUSED);
              } catch {
                // One message however often it is refused.
                toast.error(
                  "Couldn't copy. Allow this site to use the clipboard, then try again.",
                  { id: COPY_REFUSED },
                );
              }
            };
            toast.error(`Bookmarks: ${message}`, {
              id,
              duration: Number.POSITIVE_INFINITY,
              ...(text && {
                description: "What you typed wasn't saved.",
                action: {
                  label: "Copy it",
                  onClick: (event) => {
                    // This message is the only copy, so it stays until the text is copied.
                    event.preventDefault();
                    void copy(text);
                  },
                },
              }),
            });
          },
          async (url) => {
            try {
              const { dataset, etag } = await storage.readRdf(url, {
                maxBytes: BOOKMARK_MAX_BYTES,
                revalidate: true,
              });
              const data = parseBookmark(url, dataset);
              return data && { url, etag, data };
            } catch (error) {
              if (error instanceof StorageError && error.code === "not-found") return undefined;
              throw error;
            }
          },
          deleted,
          (count) => {
            if (!active()) return;
            toast(
              `Your pod can't keep deleted bookmarks, so ${count === 1 ? "this one was" : `${count.toLocaleString("en-GB")} were`} deleted for good.`,
            );
          },
        );
        setBin(deleted);
        setStore(opened);
        void opened.load();
        const library = opened;
        const reloads = groupReloads(() => library.reload());
        const stop = session.subscribe((url) => {
          const { items, saving } = library.getSnapshot();
          // Every write announces itself: working out the folders of thousands of bookmarks each
          // time took a third of the time of a change to all of them.
          // What is in the bin is not in the library.
          if (saving || url.startsWith(`${folder}.trash/`)) return;
          const folders = foldersOf(
            session.storageUrl,
            ["bookmarks/"],
            items.map(({ id }) => id),
          );
          if (changeTouches(url, folders)) reloads.request();
        });
        off = () => {
          stop();
          reloads.stop();
        };
      })
      .catch((cause) => {
        clearTimeout(timeout);
        if (live) setError(accessDenied(cause) ? "forbidden" : true);
      });
    return () => {
      live = false;
      clearTimeout(timeout);
      controller.abort();
      off?.();
      opened?.dispose();
    };
  }, [session, attempt]);
  if (error) return fallback(() => setAttempt((value) => value + 1), error === "forbidden");
  return (
    <Context value={store}>
      <BinContext value={bin}>{children}</BinContext>
    </Context>
  );
}
/** Recently deleted bookmarks; null until the pod is open. */
export function useBookmarkBin() {
  return useContext(BinContext);
}
export function useBookmarks() {
  return useContext(Context);
}
const initial = {
  items: [],
  skipped: [],
  registration: "pending" as const,
  status: "loading" as const,
  error: null,
  saving: 0,
  importRemaining: 0,
  progress: null,
};
const noSubscribe = () => () => {};
export function useBookmarkSnapshot() {
  const store = useBookmarks();
  return useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getSnapshot ?? (() => initial),
    () => initial,
  );
}
