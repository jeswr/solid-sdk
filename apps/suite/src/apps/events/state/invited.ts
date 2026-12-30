// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createInboxDiscovery, createInboxReader, projectInbox } from "@jeswr/pod-access/notify";
import type { Invitation } from "@jeswr/solid-events";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import {
  answerOn,
  type Claim,
  claimOf,
  type InvitedRow,
  invitedRows,
  readAnswers,
  readKnown,
  remember,
  setHidden,
} from "../lib/invitations";

const MAX_CLAIMS = 200;

/**
 * Invitations from the inbox and those opened before on this device. `ready` is false until the
 * events themselves have loaded, so a demo's sample invitation is already in the inbox when it is
 * read. Only the person's own inbox is read here; nothing is asked of any sender.
 */
export function useInvited(session: PodSession, ready: boolean, now: Date) {
  const { reader, discover } = useMemo(() => {
    const options = { fetch: session.fetch, webId: session.webId };
    return {
      reader: createInboxReader({ ...options, remember: true }),
      discover: createInboxDiscovery(options),
    };
  }, [session]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [known, setKnown] = useState(() => readKnown(session.webId));
  // Counts replies, whose receipts are read from this device again when it changes.
  const [replies, setReplies] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly reads again
  useEffect(() => {
    if (!ready) return;
    const lifetime = new AbortController();
    (async () => {
      // The reader treats an unreadable profile as having no inbox. Here that would say there
      // are no invitations when nobody knows; the two share one lookup.
      const { reason } = await discover(session.webId);
      if (reason && reason !== "no-inbox") throw new Error(`Inbox lookup failed: ${reason}`);
      return projectInbox({
        reader,
        webId: session.webId,
        kind: "invitation",
        limit: MAX_CLAIMS,
        signal: lifetime.signal,
        normalise: (notification) => claimOf(notification, session.storageUrl),
      });
    })().then(
      // An aborted reading rejects, so this one is current.
      (found) => {
        setClaims(found);
        setStatus("ready");
      },
      () => {
        if (!lifetime.signal.aborted) setStatus("error");
      },
    );
    return () => lifetime.abort();
  }, [reader, discover, session, ready, attempt]);
  const refresh = useCallback(() => setAttempt((count) => count + 1), []);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new reply changes its receipt
  const rows = useMemo(
    () =>
      invitedRows(
        claims.filter((row) => !row.hosting),
        known,
        (url, day) => answerOn(readAnswers(session.webId, url), day)?.response,
        now,
      ),
    [claims, known, now, session, replies],
  );
  return {
    rows,
    offers: claims.filter(
      (row) => row.hosting && !known.some((saved) => saved.url === row.url && saved.hidden),
    ),
    status,
    refresh,
    opened: useCallback((event: Invitation) => setKnown(remember(session.webId, event)), [session]),
    replied: useCallback(() => setReplies((count) => count + 1), []),
    hide: useCallback(
      (row: Pick<InvitedRow, "url" | "known">, hidden: boolean) =>
        setKnown(setHidden(session.webId, row, hidden)),
      [session],
    ),
  };
}
export type Invited = ReturnType<typeof useInvited>;
