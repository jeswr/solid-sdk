// AUTHORED-BY Claude Opus 5.6
"use client";
/** The lists that other people shared: those they told the person about, and those kept by hand. */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { useMemo } from "react";
import { useSharerNames } from "@/apps/drive/state/sharers";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";
import { useSharedItems } from "@/lib/shared/use-shared-items";
import { sharedListPod } from "../lib/shared/address";
import { useSharing } from "./sharing-context";

export interface ReceivedList {
  readonly url: string;
  readonly name: string;
  /** Who shared it, only when the list is in that person's own pod: anyone can send a message. */
  readonly by?: string | undefined;
  /** The person keeps it themselves; the others are here because they were told about them. */
  readonly kept: boolean;
}
const plausible = (url: string, by: string | undefined) => {
  if (!by || !URL.canParse(by)) return undefined;
  const pod = sharedListPod(url);
  return (pod && isWithinPodScope(pod, by)) || (isDemoAddress(url) && isDemoAddress(by))
    ? by
    : undefined;
};

export function useSharedLists(session: PodSession) {
  const { items, remove, restore } = useSharedItems(session);
  const { sharing } = useSharing();
  const opened = sharing?.opened;
  const lists = useMemo(() => {
    const found = new Map<string, ReceivedList>();
    for (const { url, name, sharedBy } of items)
      if (sharedListPod(url) && !isWithinPodScope(session.storageUrl, url))
        found.set(url, { url, name, by: plausible(url, sharedBy), kept: false });
    // The name that the list itself had is better than the one in a message about it.
    for (const { url, name, by } of opened ?? [])
      if (sharedListPod(url))
        found.set(url, {
          url,
          name,
          by: found.get(url)?.by ?? plausible(url, by),
          kept: true,
        });
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [items, opened, session.storageUrl]);
  const names = useSharerNames(
    session,
    lists.flatMap(({ by }) => by ?? []),
  );
  return { lists, names, hide: remove, unhide: restore };
}
