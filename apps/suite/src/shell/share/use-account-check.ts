// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingProfile } from "@jeswr/suite-ui";
import { useContext, useEffect, useRef, useState } from "react";
import { type AccountLookup, lookUpAccount } from "@/lib/profile/display-name";
import { SessionContext } from "@/lib/session/shell-pod-session";
import type { PodSession } from "@/lib/session/types";

/**
 * The public profile behind each account about to be given access, read once per account while
 * the dialog is open. An account picked from the viewer's contacts still shows its name, but one
 * that can't be found is only reported when `known` doesn't list it.
 */
export function useAccountCheck(webIds: readonly string[], known: ReadonlySet<string>) {
  const context = useContext(SessionContext);
  const session = context.status === "ready" ? context.session : undefined;
  const [found, setFound] = useState<{
    session: PodSession | undefined;
    results: ReadonlyMap<string, AccountLookup>;
  }>({ session, results: new Map() });
  const started = useRef<{ session: PodSession | undefined; ids: Set<string> }>({
    session,
    ids: new Set(),
  });
  const key = JSON.stringify(webIds);
  useEffect(() => {
    if (started.current.session !== session) started.current = { session, ids: new Set() };
    const { ids } = started.current;
    const selected = new Set(JSON.parse(key) as string[]);
    // Taking an account out and entering it again checks it again.
    for (const id of ids) if (!selected.has(id)) ids.delete(id);
    if (!session) return;
    for (const id of selected) {
      if (ids.has(id)) continue;
      ids.add(id);
      const keep = (result: AccountLookup | undefined) =>
        setFound((before) => {
          const results = new Map(before.session === session ? before.results : []);
          if (result) results.set(id, result);
          else results.delete(id);
          return { session, results };
        });
      keep(undefined);
      void lookUpAccount(session, id).then(keep);
    }
  }, [session, key]);
  const result = (webId: string) =>
    found.session === session ? found.results.get(webId) : undefined;
  return {
    /** The name and progress shown on a chosen account. */
    profile(webId: string): SharingProfile {
      const name = result(webId)?.name;
      return {
        loading: !!session && webIds.includes(webId) && !result(webId),
        ...(name ? { displayName: name } : {}),
      };
    },
    /** Some chosen account is still being looked up. Without a session nothing can be. */
    checking: !!session && webIds.some((webId) => !known.has(webId) && !result(webId)),
    /** Accounts whose address led to no profile describing them. */
    missing: webIds.filter((webId) => !known.has(webId) && result(webId)?.found === false),
  };
}
