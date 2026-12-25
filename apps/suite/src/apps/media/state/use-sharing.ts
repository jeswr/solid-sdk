// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaList, MediaRecord } from "@jeswr/solid-media-log";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { privateContainerCheck } from "@/lib/private-container";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { removal, sharedFiles } from "../lib/shared/files";
import { type SharingSnapshot, SharingStore } from "./sharing-store";

/** One change is often followed by another. */
const SETTLE_MS = 1000;
const PATIENCE_MS = 30_000;

export interface Sharing {
  shared: SharingSnapshot;
  store: SharingStore;
  /** The person has finished choosing who can open the list. */
  settle: SharingStore["settle"];
}
/** Who can open the person's lists, each kept the same for them while Media is open. */
export function useSharing(
  session: PodSession,
  /** Undefined while the shelf or the lists aren't read in full, or something is being saved. */
  library: { lists: readonly MediaList[]; records: readonly MediaRecord[] } | undefined,
): Sharing {
  const store = useMemo(
    () =>
      new SharingStore({
        storageUrl: session.storageUrl,
        files: async () =>
          sharedFiles(
            (await openPodClient(session)).storage,
            privateContainerCheck(session, "Media"),
            removal(session.fetch, session.storageUrl),
          ),
        async audience(folder) {
          const [{ VerifiedWacSharingAdapter }, { audienceOf }] = await Promise.all([
            import("@/shell/share/verified-wac-adapter"),
            import("@/apps/music/lib/shared/access"),
          ]);
          return audienceOf(
            new VerifiedWacSharingAdapter(session),
            folder,
            session.webId,
            AbortSignal.timeout(PATIENCE_MS),
          );
        },
      }),
    [session],
  );
  const shared = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const latest = useRef(library);
  latest.current = library;
  const follow = useCallback(() => {
    const now = latest.current;
    // What fails is tried again with the next change, or the next look.
    if (now) void store.follow(now.lists, now.records).catch(() => {});
  }, [store]);
  const { lists, records } = library ?? {};
  /** What is still to be passed on. */
  const waiting = useRef<() => void>(undefined);
  useEffect(() => {
    if (!lists || !records) return;
    waiting.current = () => {
      waiting.current = undefined;
      follow();
    };
    const timer = setTimeout(() => waiting.current?.(), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [follow, lists, records]);
  // Media closes: the others shouldn't have to wait for the next visit.
  useEffect(() => () => waiting.current?.(), []);
  return {
    shared,
    store,
    async settle(list) {
      const audience = await store.settle(list);
      follow();
      return audience;
    },
  };
}
