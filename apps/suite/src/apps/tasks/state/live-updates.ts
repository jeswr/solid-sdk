// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * 06-tasks §6 `liveUpdates`: watch the open project and every own shared project, reloading the
 * changed task lists in place. On whenever the server says it can push changes, unless
 * `SUITE_TEST_CAPS.liveUpdates` is `false`, and never for the demo pod, whose own change feed
 * already reaches `session.subscribe`. A push names a new or deleted task but not an edit inside
 * one, and says nothing about other people's pods, so an open shared project is also read again
 * every few seconds: one listing, and only the tasks it says have changed.
 * Watches are kept per project, so a project whose topics change restarts alone.
 */
import { createPodClient } from "@jeswr/storage-client";
import { deriveSuiteCaps } from "@jeswr/suite-sdk/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { createLiveWatcher, type LiveWatcher, liveKey, liveProjects } from "../lib/share/live";
import { useTasks } from "./tasks-context";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** How soon somebody else's edit shows in the project that is open. */
export const OPEN_POLL_MS = 8_000;
const OPEN_POLL_MAX_MS = 2 * 60_000;

/** Whether this session's server offers change notifications; false until it has said so. */
function usePush(session: PodSession | undefined, allowed: boolean): boolean {
  const [offered, setOffered] = useState<PodSession>();
  useEffect(() => {
    if (!allowed || !session || session.mode === "demo") return;
    let live = true;
    const discover = () =>
      void createPodClient({ storage: session.storageUrl, fetch: session.fetch }).then(
        ({ features }) => {
          if (live && deriveSuiteCaps(features).liveUpdates) setOffered(session);
        },
        // The background poll goes on without it; the next connection asks again.
        () => {},
      );
    discover();
    addEventListener("online", discover);
    return () => {
      live = false;
      removeEventListener("online", discover);
    };
  }, [session, allowed]);
  return offered !== undefined && offered === session;
}

/** Read the open shared project again while the page is looked at, less often after a failure. */
function useOpenPoll(open: string | undefined) {
  const { cache, groupSession: session } = useTasks();
  useEffect(() => {
    if (!open || !session || session.mode === "demo") return;
    let delay = OPEN_POLL_MS;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      clearTimeout(timer);
      if (!document.hidden && navigator.onLine && session.active?.() !== false) {
        const ok = await cache.pollOpen(open).catch(() => false);
        delay = ok ? OPEN_POLL_MS : Math.min(delay * 2, OPEN_POLL_MAX_MS);
      }
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(poll, delay);
    };
    // Coming back to the tab shows what happened meanwhile at once.
    const back = () => {
      if (!document.hidden) void poll();
    };
    timer = setTimeout(poll, delay);
    document.addEventListener("visibilitychange", back);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [open, cache, session]);
}

export function useLiveUpdates(open: string | undefined) {
  const tasks = useTasks();
  const caps = useSuiteEnvironment().SUITE_TEST_CAPS;
  const session = tasks.groupSession;
  const enabled = usePush(session, caps.liveUpdates !== false);
  useOpenPoll(open);
  const projects = useMemo(
    () =>
      enabled && session
        ? liveProjects(tasks.projects, {
            storageUrl: session.storageUrl,
            webId: session.webId,
            open,
          })
        : [],
    [enabled, session, tasks.projects, open],
  );
  const key = liveKey(projects);
  const latest = useRef(tasks.projects);
  latest.current = tasks.projects;
  const watcher = useRef<LiveWatcher | undefined>(undefined);
  // One watcher per account session; it outlives renders and is replaced on account switch.
  useEffect(() => {
    if (!enabled || !session) return;
    const active = () => session.active?.() !== false;
    const live = createLiveWatcher({
      storageUrl: session.storageUrl,
      fetch: session.fetch,
      // Development pods on loopback HTTP; production storage is always HTTPS.
      allowInsecureLoopback:
        process.env.NODE_ENV !== "production" && LOOPBACK.has(new URL(session.storageUrl).hostname),
      onChange: (urls) => {
        if (active()) void tasks.cache.invalidate(urls);
      },
      onReconcile: (url) => {
        const project = latest.current.find((item) => item.url === url);
        if (project && active()) void tasks.cache.loadTasks(project, true);
      },
    });
    watcher.current = live;
    return () => {
      watcher.current = undefined;
      live.stop();
    };
  }, [enabled, session, tasks.cache]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The key captures every watched topic; a new project array with the same topics keeps the subscriptions.
  useEffect(() => {
    watcher.current?.update(projects);
  }, [key, enabled, session, tasks.cache]);
}
