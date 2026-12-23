// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
/**
 * The Permissions History binding: answered requests from the owner's access records, and
 * revoking an approval that is still active. Reads and writes use Home's own pod session, as the
 * Permissions page and the Requests inbox do.
 */

import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useHomeSession } from "../components/home-app";
import {
  type ActiveHistoryEntry,
  assertTrustedRecords,
  checkRevokedFolders,
  type FolderCheck,
  type HistoryEntry,
  HistoryUntrustedError,
  type RevokeOutcome,
  readAccessHistory,
  revokeHistoryGrant,
} from "../lib/permissions/history";
import { sessionOwnerOnly } from "./owner-only";
import { createPeopleNameResolver } from "./permissions";

export { sessionOwnerOnly };

export interface HistoryBinding {
  /** `untrusted`: the records folder isn't proven private, so its contents aren't shown. */
  status: "loading" | "ready" | "error" | "untrusted";
  entries: readonly HistoryEntry[];
  /** The last read failed, so `entries` may be out of date. */
  stale: boolean;
  /** Recipients' own profile names by WebID, filled in as they resolve. Self-asserted. */
  names: Readonly<Record<string, string>>;
  refresh(): Promise<void>;
  /** Check a revoked folder approval for leftover copies of its grants. */
  check(entry: HistoryEntry, signal: AbortSignal): Promise<FolderCheck>;
  /** Revoke one active approval and refresh the history whatever the outcome. */
  revoke(entry: ActiveHistoryEntry): Promise<RevokeOutcome>;
}

export function useAccessHistory(): HistoryBinding {
  const session = useHomeSession();
  const [state, setState] = useState<{
    session: typeof session;
    status: HistoryBinding["status"];
    entries: readonly HistoryEntry[];
    stale: boolean;
  }>();
  const people = useRef(createPeopleNameResolver(session));
  const [names, setNames] = useState<Record<string, string>>({});
  // Only the newest read may set state: an older one that lands late is dropped.
  const latest = useRef(0);
  const load = useCallback(async (): Promise<boolean> => {
    const turn = ++latest.current;
    try {
      const entries = await readAccessHistory(session.fetch, session.storageUrl, {
        ownerOnly: sessionOwnerOnly(session),
      });
      if (turn !== latest.current) return true;
      setState({ session, status: "ready", entries, stale: false });
      // Profiles are public reads of other people's pods: demo data has none to read. A record
      // chooses the address, so only public HTTPS ones are ever requested.
      if (session.mode !== "demo")
        for (const id of new Set(entries.flatMap((entry) => entry.recipient ?? [])))
          if (isPublicHttpsUrl(id))
            void people.current(id).then((name) => {
              if (name)
                setNames((known) => (known[id] === name ? known : { ...known, [id]: name }));
            });
      return true;
    } catch (error) {
      if (turn !== latest.current) return false;
      if (error instanceof HistoryUntrustedError)
        setState({ session, status: "untrusted", entries: [], stale: false });
      // Any other failed refresh keeps the history already shown, marked as possibly out of date.
      else
        setState((current) =>
          current?.session === session && current.status === "ready"
            ? { ...current, stale: true }
            : { session, status: "error", entries: [], stale: false },
        );
      return false;
    }
  }, [session]);
  const refresh = useCallback(async () => {
    await load();
  }, [load]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const revoke = useCallback(
    async (entry: ActiveHistoryEntry) => {
      let outcome: RevokeOutcome | undefined;
      try {
        await assertTrustedRecords(entry, session.storageUrl, sessionOwnerOnly(session));
        outcome = await revokeHistoryGrant(entry, {
          fetch: session.fetch,
          webId: session.webId,
          storage: session.storageUrl,
        });
        return outcome;
      } finally {
        const read = await load();
        // The access is gone even when the list couldn't be read again: don't keep offering it.
        if (outcome && !read)
          setState((current) =>
            current?.session === session
              ? {
                  ...current,
                  entries: current.entries.map((shown) =>
                    shown.receipt === entry.receipt
                      ? { ...shown, status: "revoked" as const }
                      : shown,
                  ),
                }
              : current,
          );
      }
    },
    [session, load],
  );
  // Another account's history is never shown while this one's loads.
  const current = state?.session === session ? state : undefined;
  return {
    status: current?.status ?? "loading",
    entries: current?.entries ?? [],
    stale: current?.stale ?? false,
    names,
    refresh,
    check: (entry, signal) =>
      checkRevokedFolders(entry, {
        storage: session.storageUrl,
        webId: session.webId,
        fetch: session.fetch,
        ownerOnly: sessionOwnerOnly(session),
        signal,
      }),
    revoke,
  };
}
