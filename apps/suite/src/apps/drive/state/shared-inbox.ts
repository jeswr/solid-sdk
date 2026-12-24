// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
// DRV-12: the share notifications in the user's inbox, for Drive's Shared with me view.
import {
  type SharedInboxFailure,
  type SharedItem,
  sharedItemsFromInbox,
} from "@jeswr/suite-sdk/shared";
import { useMemo, useSyncExternalStore } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { sharedInboxStore } from "@/lib/shared/inbox-store";

export interface SharedInbox {
  /** Undefined until the first read settles. */
  readonly items?: readonly SharedItem[];
  readonly failure?: SharedInboxFailure;
}

/** The one read of the inbox that the suite's Shared with me page uses, blocked people left out. */
export function useSharedInbox(session: PodSession): SharedInbox {
  const store = sharedInboxStore(session);
  const read = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return useMemo(() => {
    if (!read) return {};
    if (read.status === "ok")
      return {
        items: sharedItemsFromInbox(read.notifications, { storageUrl: session.storageUrl }),
      };
    return { items: [], ...(read.status === "failed" ? { failure: read.reason } : {}) };
  }, [read, session.storageUrl]);
}
