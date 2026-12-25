// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
import { useEffect, useRef, useState } from "react";
import { wacView } from "@/lib/wac-view";
import type { PermissionsSnapshot } from "../lib/permissions";
import { loadPermissions } from "../lib/permissions/walk";
import type { HomeSession } from "./use-domain-items";

/** `partial` means a large pod wasn't checked to the end, so the counts are minimums. */
export type HomeAccess = (PermissionsSnapshot["summary"] & { partial?: true }) | "failed";

export function useHomeAccess(session: HomeSession, version: number) {
  const [access, setAccess] = useState<HomeAccess>();
  const checked = useRef<string>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revalidate after Home refreshes
  useEffect(() => {
    const controller = new AbortController();
    if (!navigator.onLine) {
      setAccess("failed");
      return () => controller.abort();
    }
    // Keep the last answer on screen while the same account is checked again.
    const account = JSON.stringify([session.webId, session.storageUrl]);
    if (checked.current !== account) setAccess(undefined);
    checked.current = account;
    loadPermissions({
      fetch: wacView(session.fetch, session.storageUrl),
      storage: session.storageUrl,
      webId: session.webId,
      signal: controller.signal,
      records: "skip",
      // Docs stores its CRDT updates below the fourth container level.
      maxDepth: 8,
    }).then(
      (snapshot) => {
        if (!controller.signal.aborted)
          setAccess(
            snapshot.failures.length
              ? "failed"
              : { ...snapshot.summary, ...(snapshot.truncated ? { partial: true } : {}) },
          );
      },
      () => {
        if (!controller.signal.aborted) setAccess("failed");
      },
    );
    return () => controller.abort();
  }, [session, version]);
  return access;
}
