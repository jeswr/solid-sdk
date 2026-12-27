// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
// AUTHORED-BY Claude Fable 5.2
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { oneAtATime } from "@/lib/one-at-a-time";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { watchLive } from "@/lib/session/watch-live";
import { useSuiteEnvironment } from "@/shell/environment";
import { takeDestination } from "../../drive/state/document-destination";
import { currentDraftId } from "../editor/drafts";
import { DocumentPersistence } from "../editor/persistence";
import { startPollMerge } from "../lib/editor/poll-merge";

/**
 * What the page shows of the document besides its text. Every letter typed is reported twice
 * (changed, then kept on this device), and drawing the whole page each time made typing lag.
 */
function shown(runtime: DocumentPersistence): readonly unknown[] {
  const { state, localState, online, trashed } = runtime;
  return [
    state,
    // On its way to the pod already says that it is being saved.
    state === "saving" && localState === "saving" && online && !trashed ? "saved" : localState,
    online,
    trashed,
    runtime.refused,
    runtime.refused && runtime.hasUnsentChanges,
    runtime.writableAgain,
    runtime.title,
    runtime.lastSaved,
    runtime.stored,
    runtime.readOnly,
    runtime.conflict,
    runtime.accessConflict,
    runtime.recoveredCopy,
    runtime.switchingLog,
    runtime.doc,
    runtime.notifyAgents,
    runtime.collaboration?.mode,
    runtime.collaboration?.provider,
  ];
}
export function useDocument(session: PodSession, resource: string | undefined) {
  const router = useRouter();
  const { SUITE_TEST_CAPS: caps } = useSuiteEnvironment();
  const draft = useSearchParams().get("draft");
  const current = useRef<DocumentPersistence | null>(null);
  const [runtime, setRuntime] = useState<DocumentPersistence | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [recovery, setRecovery] = useState<{
    session: PodSession;
    resource: string | undefined;
    draft: string | null;
    /** Repair the document from its last saved text; otherwise it is only opened afresh. */
    repair: boolean;
  } | null>(null);
  const consumedRecovery = useRef<typeof recovery>(null);
  const [, render] = useState(0);
  useEffect(() => {
    const request = recovery !== consumedRecovery.current ? recovery : null;
    consumedRecovery.current = recovery;
    const recovering =
      request?.session === session && request.resource === resource && request.draft === draft;
    if (
      current.current?.session === session &&
      current.current.stored?.url === resource &&
      resource &&
      !recovering
    )
      return;
    if (
      !resource &&
      draft &&
      current.current?.session === session &&
      current.current.draftId === draft &&
      !recovering
    )
      return;
    const next = new DocumentPersistence(session, resource ? undefined : currentDraftId(), caps);
    const previous = current.current;
    current.current = next;
    if (previous) {
      if (previous.session !== session || recovering) void previous.destroy();
      else previous.release();
    }
    setRuntime(null);
    setError(null);
    let drawn: readonly unknown[] = [];
    next.notify = () => {
      if (current.current !== next) return;
      const now = shown(next);
      if (now.length === drawn.length && now.every((value, index) => value === drawn[index]))
        return;
      drawn = now;
      render((n) => n + 1);
    };
    if (!resource)
      next.onFirstSave = (url, title) => {
        const folder = takeDestination(session, next.draftId);
        if (!folder) return;
        const place = () => {
          void import("../../drive/state/place-new").then(
            ({ placeNewDocument }) => placeNewDocument(session, folder, url, title),
            () => {
              toast.error("Your document is saved. Couldn't open Drive to add it to the folder.", {
                action: { label: "Try again", onClick: place },
              });
            },
          );
        };
        place();
      };
    next.onCreated = (url) => {
      if (current.current === next) router.replace(`/docs/d/${encodeRef(url)}`);
    };
    const repair = recovering && request.repair;
    void next.open(resource, repair).then(
      () => {
        if (current.current === next) {
          next.online = next.online && navigator.onLine;
          setRuntime(next);
        }
      },
      (cause: unknown) => {
        if (current.current === next) setError(cause);
      },
    );
  }, [session, resource, router, recovery, draft, caps]);
  // Other people's changes, as they are saved, where the document can't be edited live. A reader
  // follows the document itself, which is written a moment after its writer pauses.
  const stored = runtime?.session === session ? runtime.stored?.url : undefined;
  const readOnly = !!runtime?.readOnly;
  const log = runtime?.collaboration?.store.container;
  const topic = readOnly ? stored : log;
  useEffect(() => {
    if (!topic || !runtime || session.mode === "demo") return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const told = new Set<string>();
    const follow = oneAtATime(() => {
      if (ended || !runtime.online) return;
      if (readOnly) return runtime.reconnect();
      if (runtime.collaboration?.shouldPoll) return runtime.follow();
    });
    const stop = watchLive(session, topic, (url) => {
      told.add(url);
      // One save tells of itself more than once: the folder, and what was added to it.
      timer ??= setTimeout(() => {
        timer = undefined;
        const added = [...told].filter((url) => url !== topic);
        told.clear();
        // Each letter typed here is added to the log too, and is nothing new to this page.
        if (added.length && added.every((url) => runtime.wrote(url))) return;
        void follow();
      }, 50);
    });
    return () => {
      ended = true;
      clearTimeout(timer);
      stop();
    };
  }, [topic, readOnly, runtime, session]);
  useEffect(() => {
    const flush = () => {
      void current.current?.flush();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // Starting a flush cannot make an uncommitted edit safe to close.
      if (current.current?.hasUnsavedChanges) {
        event.preventDefault();
        event.returnValue = "";
      }
      flush();
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const offline = () => {
      if (current.current) {
        current.current.online = false;
        current.current.notify();
      }
    };
    const online = () => {
      void current.current?.reconnect();
    };
    addEventListener("pagehide", flush);
    addEventListener("beforeunload", beforeUnload);
    addEventListener("offline", offline);
    addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    // Poll-based merge (DOC-06 §6.1): one run at a time, only while visible and online.
    const stopPolling = startPollMerge(() => current.current?.reconnect(), {
      visible: () => document.visibilityState === "visible",
      online: () =>
        !!current.current?.online &&
        navigator.onLine !== false &&
        (current.current.collaboration?.shouldPoll ?? true),
      tick: () => current.current?.notify(),
      onVisible: (listener) => {
        const changed = () => {
          if (document.visibilityState === "visible") listener();
        };
        document.addEventListener("visibilitychange", changed);
        return () => document.removeEventListener("visibilitychange", changed);
      },
    });
    return () => {
      removeEventListener("pagehide", flush);
      removeEventListener("beforeunload", beforeUnload);
      removeEventListener("offline", offline);
      removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visibility);
      stopPolling();
      const last = current.current;
      current.current = null;
      last?.release();
    };
  }, []);
  return {
    runtime: runtime?.session === session ? runtime : null,
    error,
    recover: () => {
      setRecovery({ session, resource, draft, repair: true });
    },
    reopen: () => {
      setRecovery({ session, resource, draft, repair: false });
    },
  };
}
