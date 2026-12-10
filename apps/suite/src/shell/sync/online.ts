// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The SyncSnapshot behind the shell's OfflinePill and SyncSheet (02-suite-shell §10): the
 * connection state (see offline-provider) plus the active account's outbox.
 */
import type { SyncSnapshot } from "@jeswr/suite-ui/sync";
import { useMemo } from "react";
import { useConnectionState, useDeferredDiscard, useOutbox } from "./offline-provider";

export function useSyncSnapshot(): SyncSnapshot {
  const state = useConnectionState();
  const { snapshot } = useOutbox();
  // Records waiting out their discard Undo window are not counted or listed anywhere.
  const { hidden } = useDeferredDiscard();
  return useMemo(() => {
    const unreadable = snapshot.unreadable?.filter((record) => !hidden.has(record.id));
    return {
      online: state === "online",
      reconnecting: state === "reconnecting",
      pending: snapshot.pending,
      conflicts: snapshot.conflicts,
      ...(unreadable?.length ? { unreadable } : {}),
      ...(snapshot.lastSyncedAt ? { lastSyncedAt: snapshot.lastSyncedAt } : {}),
    };
  }, [state, snapshot, hidden]);
}
