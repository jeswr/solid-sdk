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
import type { PodSession } from "@/lib/session/pod-session";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { SlideSessionContext } from "../components/slide-picture";
import { seedSlides } from "../demo/sample";
import { connectSlides } from "../lib/data/connect";
import { createDraftStorage, type DraftStorage } from "./draft-storage";
import { SlidesStore } from "./slides-store";

interface Connection {
  store: SlidesStore;
  repository: DeckRepository;
  session: PodSession;
  /** Where this device lists the presentations opened from other people (`shared-decks.ts`). */
  sharedKey: string;
  /** This device's storage. Throws once the account has signed out, so nothing is written back. */
  device: () => Storage;
}
/** Slides is not ready yet, or couldn't be opened. */
export interface SlidesOpening {
  error: boolean;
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
  const [error, setError] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the explicit retry signal.
  useEffect(() => {
    if (!session) return;
    let active = true;
    let signedOut = false;
    let store: SlidesStore | undefined;
    let drafts: DraftStorage | undefined;
    const key = `solid-slides:drafts:${session.mode}:${session.webId}:${session.storageUrl}`;
    const sharedKey = `${key}:shared`;
    const device = () => {
      if (signedOut) throw new Error("Signed out");
      return localStorage;
    };
    const stopListening = onBeforeSignOut(async ({ kind, webId, storageUrl }) => {
      if (kind !== session.mode || webId !== session.webId || storageUrl !== session.storageUrl)
        return;
      signedOut = true;
      try {
        // A save that settled since the shell cleared them may have put them back.
        for (const name of [key, sharedKey]) localStorage.removeItem(name);
      } catch {
        /* Browser storage may be blocked. */
      }
    });
    setError(false);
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
      store = new SlidesStore(
        opened,
        listing.decks,
        // These messages say that edits are kept on this device, which signing out ends.
        (message) => signedOut || toast.error(message),
        (value) => signedOut || local.save(value),
        listing.broken,
      );
      for (const value of saved) store.restore(value);
      // Named like a draft, so signing out clears it from this device too.
      setConnection({ store, repository: opened, session, sharedKey, device });
    })().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
      // The draft lock is held until the last save settles, so a reopened Slides cannot adopt a
      // draft that is still being saved and create its presentation twice.
      // Signing out meanwhile still has to stop that save from leaving a draft behind.
      void Promise.resolve(store?.dispose()).finally(() => {
        drafts?.dispose();
        stopListening();
      });
    };
  }, [session, attempt]);
  useEffect(() => {
    if (!connection) return;
    // Leaving the page may cancel ordinary requests, so teardown sends its own keepalive save.
    const flush = () => {
      void connection.store.flush(true, true);
    };
    // A hidden tab stays alive: its keepalive save queues behind any save in flight.
    const hidden = () => {
      if (document.visibilityState === "hidden") void connection.store.flush(true, false);
    };
    const retry = () => {
      void connection.store.flush();
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (connection.store.getSnapshot().pending) {
        flush();
        event.preventDefault();
      }
    };
    addEventListener("pagehide", flush);
    addEventListener("beforeunload", unload);
    addEventListener("online", retry);
    document.addEventListener("visibilitychange", hidden);
    return () => {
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
