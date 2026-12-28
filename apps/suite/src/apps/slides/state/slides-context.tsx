// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { DeckRepository } from "@jeswr/solid-slides";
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
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { deviceWritesEnded } from "@/lib/session/device-storage";
import { registerOpenCopy } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { tellStillOpen } from "../components/delete-deck";
import { SlideSessionContext } from "../components/slide-picture";
import { seedSlides } from "../demo/sample";
import { turnedAway } from "../lib/access-error";
import { connectSlides } from "../lib/data/connect";
import { deletingToTrash } from "../lib/data/trash";
import { DeckVersions, keepingVersions } from "../lib/data/versions";
import { createDraftStorage, type DraftStorage } from "./draft-storage";
import { SlidesStore } from "./slides-store";

interface Connection {
  store: SlidesStore;
  repository: DeckRepository;
  versions: DeckVersions;
  session: PodSession;
  /** Where this device lists the presentations opened from other people (`lib/other-pods/opened-items.ts`). */
  sharedKey: string;
  /** This device's storage. Throws once the account has signed out, so nothing is written back. */
  device: () => Storage;
}
/** Slides is not ready yet, or couldn't be opened. */
export interface SlidesOpening {
  /** Whether the pod turned the account away, or couldn't be reached. */
  error: "forbidden" | "unreachable" | undefined;
  retry: () => void;
}
export const SlidesContext = createContext<Connection | null>(null);
export function useSlides() {
  const value = useContext(SlidesContext);
  if (!value) throw new Error("Slides needs its provider");
  const snapshot = useSyncExternalStore(
    value.store.subscribe,
    value.store.getSnapshot,
    value.store.getSnapshot,
  );
  return { ...value, ...snapshot };
}
/**
 * Opens the account's presentations. The children stay mounted while that happens (`opening` is
 * set until they can call `useSlides`), so the page around them keeps its header and what was
 * typed there.
 */
export function SlidesProvider({
  session,
  children,
}: {
  session: PodSession | null;
  children: (opening: SlidesOpening | undefined) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [opened, setConnection] = useState<Connection | null>(null);
  const connection = opened?.session === session ? opened : null;
  const [error, setError] = useState<SlidesOpening["error"]>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the explicit retry signal.
  useEffect(() => {
    if (!session) return;
    let active = true;
    let signedOut = false;
    let store: SlidesStore | undefined;
    let drafts: DraftStorage | undefined;
    const account = `${session.mode}:${session.webId}:${session.storageUrl}`;
    const key = `solid-slides:drafts:${account}`;
    const sharedKey = `solid-slides:shared:${account}`;
    const device = () => {
      if (signedOut) throw new Error("Signed out");
      return localStorage;
    };
    const stopListening = onBeforeSignOut(async ({ kind, webId, storageUrl }) => {
      if (kind !== session.mode || webId !== session.webId || storageUrl !== session.storageUrl)
        return;
      signedOut = true;
      try {
        // Opening one since the shell cleared the list may have put it back.
        localStorage.removeItem(sharedKey);
      } catch {
        /* Browser storage may be blocked. */
      }
    });
    setError(undefined);
    void (async () => {
      const opened = await connectSlides(session);
      await opened.initialise({ deferRegistration: true });
      // Type Index registration only helps other apps find presentations; the deck list is
      // usable, and shown, before it finishes.
      void opened.registered.then(() => {
        if (active && opened.registration.state === "failed")
          warnRegistrationFailed("Presentations");
      });
      const { store: repository, take } = lendFirstLoad(opened, "list");
      await seedSlides(session, repository);
      const listing = await take();
      const local = createDraftStorage(key);
      // Pod access remains usable without browser storage.
      const saved = await local.load().catch((): string[] => []);
      if (!active) {
        local.dispose();
        return;
      }
      drafts = local;
      const versions = new DeckVersions(session, opened.container);
      store = new SlidesStore(
        keepingVersions(deletingToTrash(opened, session, tellStillOpen), versions),
        listing.decks,
        (message) => toast.error(message),
        // A save that fails after the person signed out and discarded the drafts must not put
        // one back. After sign-out alone, or a switch, the drafts stay, so this one is kept.
        (value) => {
          if (deviceWritesEnded(session)) return;
          return local.save(value);
        },
        listing.broken,
      );
      if (saved.length) store.restore(saved);
      setConnection({ store, repository: opened, versions, session, sharedKey, device });
    })().catch((failure: unknown) => {
      const refused = turnedAway(failure);
      if (active) setError(refused ? "forbidden" : "unreachable");
    });
    return () => {
      active = false;
      // The draft lock is held until the last save settles, so a reopened Slides cannot adopt a
      // draft that is still being saved and create its presentation twice.
      void Promise.resolve(store?.dispose()).finally(() => {
        drafts?.dispose();
        stopListening();
      });
    };
  }, [session, attempt]);
  useEffect(() => {
    if (!connection) return;
    // Leaving the page may cancel ordinary requests, so teardown sends its own keepalive save.
    let staying: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      connection.versions.leaving = true;
      clearTimeout(staying);
      // The person may decide to stay, or come back to the page as it was.
      staying = setTimeout(() => {
        connection.versions.leaving = false;
      }, 5000);
      void connection.store.flush(true, true);
    };
    // A hidden tab stays alive: its keepalive save queues behind any save in flight.
    const hidden = () => {
      if (document.visibilityState === "hidden") void connection.store.flush(true, false);
    };
    const retry = () => {
      void connection.store.flush(false, false, false);
    };
    const unload = (event: BeforeUnloadEvent) => {
      const { pending, deviceError } = connection.store.getSnapshot();
      if (pending || deviceError) {
        flush();
        event.preventDefault();
      }
    };
    // Signing out saves what it can while the session still lets it.
    const settled = registerOpenCopy(connection.session.webId, () =>
      connection.store.flush(true, false),
    );
    // A route change inside the suite need not unload the page. Only the in-memory
    // copy is at risk when this device has refused to keep a draft.
    const stopWarning = warnBeforeLeaving(() => connection.store.getSnapshot().deviceError, {
      within: "/slides",
    });
    addEventListener("pagehide", flush);
    addEventListener("beforeunload", unload);
    addEventListener("online", retry);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      settled();
      stopWarning();
      removeEventListener("pagehide", flush);
      removeEventListener("beforeunload", unload);
      removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [connection]);
  return (
    <SlidesContext value={connection}>
      <SlideSessionContext value={session}>
        {children(
          connection ? undefined : { error, retry: () => setAttempt((value) => value + 1) },
        )}
      </SlideSessionContext>
    </SlidesContext>
  );
}
