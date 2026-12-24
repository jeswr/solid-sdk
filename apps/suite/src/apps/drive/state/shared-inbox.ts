// AUTHORED-BY Claude Opus 5.5
"use client";
// DRV-12: the share notifications in the user's inbox, for Drive's Shared with me view.
import {
  readSharedInbox,
  type SharedInboxFailure,
  type SharedItem,
  sharedItemsFromInbox,
} from "@jeswr/suite-sdk/shared";
import { useEffect, useState } from "react";
import { groupReloads } from "@/lib/pod-reloads";
import type { PodSession } from "@/lib/session/pod-session";

export interface SharedInbox {
  /** Undefined until the first read settles. */
  readonly items?: readonly SharedItem[];
  readonly failure?: SharedInboxFailure;
}

/** The least time between two reads that changes in the pod ask for. */
const INBOX_GAP_MS = 1_000;

/** Reads the inbox once per session and again on each session change notification. */
export function useSharedInbox(session: PodSession): SharedInbox {
  const [state, setState] = useState<{ session: PodSession } & SharedInbox>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    void version;
    const controller = new AbortController();
    // Credentials only reach the user's storage; a WebID elsewhere is read credential-free.
    const publicFetch = session.mode === "demo" ? undefined : session.publicFetch;
    readSharedInbox({
      webId: session.webId,
      storageUrl: session.storageUrl,
      fetch: session.fetch,
      ...(publicFetch ? { publicFetch } : {}),
      signal: controller.signal,
    })
      .then(
        (result): SharedInbox =>
          result.status === "ok"
            ? {
                items: sharedItemsFromInbox(result.notifications, {
                  storageUrl: session.storageUrl,
                }),
              }
            : result.status === "failed"
              ? { items: [], failure: result.reason }
              : { items: [] },
        (): SharedInbox => ({ items: [], failure: "network" }),
      )
      .then((next) => {
        if (!controller.signal.aborted) setState({ session, ...next });
      });
    return () => controller.abort();
  }, [session, version]);
  useEffect(() => {
    // The inbox may be anywhere, so any change counts, but a burst is read once or twice.
    const reloads = groupReloads(async () => setVersion((value) => value + 1), INBOX_GAP_MS);
    const unsubscribe = session.subscribe(reloads.request);
    return () => {
      unsubscribe();
      reloads.stop();
    };
  }, [session]);
  if (state?.session !== session) return {};
  const { session: _owner, ...inbox } = state;
  return inbox;
}
