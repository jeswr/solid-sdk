// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * 06-tasks §6 `liveUpdates`: watch the open project and every own shared project, reloading the
 * changed task lists in place. Off when `SUITE_TEST_CAPS.liveUpdates` is false (the background
 * poll then carries collaborators' edits) and for the demo pod, whose own change feed already
 * reaches `session.subscribe`.
 */
import { useEffect, useMemo } from "react";
import { useSuiteEnvironment } from "@/shell/environment";
import { liveKey, liveProjects, watchLiveProjects } from "../lib/share/live";
import { useTasks } from "./tasks-context";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function useLiveUpdates(open: string | undefined) {
  const tasks = useTasks();
  const caps = useSuiteEnvironment().SUITE_TEST_CAPS;
  const session = tasks.groupSession;
  const enabled = caps.liveUpdates !== false && session !== undefined && session.mode !== "demo";
  const projects = useMemo(
    () =>
      enabled && session
        ? liveProjects(tasks.projects, tasks.tasks, {
            storageUrl: session.storageUrl,
            webId: session.webId,
            open,
          })
        : [],
    [enabled, session, tasks.projects, tasks.tasks, open],
  );
  const key = liveKey(projects);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The key captures every watched topic; a new project array with the same topics keeps the subscriptions.
  useEffect(() => {
    if (!session || !projects.length) return;
    return watchLiveProjects({
      projects,
      storageUrl: session.storageUrl,
      fetch: session.fetch,
      // Development pods on loopback HTTP; production storage is always HTTPS.
      allowInsecureLoopback:
        process.env.NODE_ENV !== "production" && LOOPBACK.has(new URL(session.storageUrl).hostname),
      onChange: (urls) => {
        if (session.active?.() !== false) void tasks.cache.invalidate(urls);
      },
    });
  }, [key, session, tasks.cache]);
}
