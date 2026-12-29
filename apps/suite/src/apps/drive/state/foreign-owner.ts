// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { cleanName } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { resolveItemOwner } from "../lib/client/ownership";
import { foreignSecondaryFetch } from "../lib/preview/foreign";

/** The most addresses asked to find out whose item this is. */
const OWNER_READS = 12;

/**
 * The name another person's pod gives its owner, if any, once their item is open. Only that pod is
 * asked, without the reader's account, and it can claim any name it likes: show its host as well.
 */
export function useForeignOwner(
  session: PodSession | undefined,
  url: string,
  ask: boolean,
): string | undefined {
  const [owner, setOwner] = useState<{ url: string; label: string }>();
  useEffect(() => {
    if (!ask || !session) return;
    let live = true;
    let reads = 0;
    const read = foreignSecondaryFetch(session, url);
    void resolveItemOwner(url, {
      storageUrl: session.storageUrl,
      webId: session.webId,
      fetch: async (input, init) => {
        if (++reads > OWNER_READS) throw new Error("Too many addresses");
        return read(input, init);
      },
    }).then(
      (found) => {
        // Plain, bounded text: a name must not hide or reorder the host shown after it.
        const label = found && cleanName(found.label);
        if (live && label) setOwner({ url, label });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [url, session, ask]);
  return owner?.url === url && owner.label !== new URL(url).host ? owner.label : undefined;
}
