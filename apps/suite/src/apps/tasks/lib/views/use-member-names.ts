// AUTHORED-BY Claude Opus 5.6
"use client";
import { useContext, useEffect, useState } from "react";
import { resolveDisplayName, shortWebId } from "@/lib/profile/display-name";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { SessionContext } from "@/lib/session/shell-pod-session";
import { memberName } from "./member-name";

/** People's names from their profiles, or a short label for a WebID whose profile has none. */
export function useMemberNames(webIds: (string | undefined)[]) {
  const displayName = useDisplayNames(webIds);
  return (webId: string) => {
    const name = displayName(webId);
    return name === shortWebId(webId) ? memberName(webId) : name;
  };
}

/**
 * Whether these people's names have been read. A profile that can't be read counts too: it gives
 * up after a few seconds and the person keeps the short label.
 */
export function useMemberNamesRead(webIds: readonly string[]): boolean {
  const context = useContext(SessionContext);
  const session = context.status === "ready" ? context.session : undefined;
  const key = JSON.stringify(webIds);
  const [read, setRead] = useState<string>();
  useEffect(() => {
    let live = true;
    if (session)
      void Promise.all(
        (JSON.parse(key) as string[]).map((webId) => resolveDisplayName(session, webId)),
      ).then(() => {
        if (live) setRead(key);
      });
    return () => {
      live = false;
    };
  }, [session, key]);
  return !session || read === key;
}
