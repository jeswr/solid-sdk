// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";

import type { ConflictRecord, Outbox, OutboxItem } from "@jeswr/solid-offline/outbox";
import { useContext, useMemo, useSyncExternalStore } from "react";
import { ConnectionContext, useConnectionSnapshot } from "./react/context.js";

export type { PageCache, PageCacheOptions } from "@jeswr/solid-offline";
export { cacheProvenance, createPageCache, purgeForWebId } from "@jeswr/solid-offline";

export { mergeRdf } from "@jeswr/solid-offline/merge";
export type {
  ConflictRecord,
  GuardedDelivery,
  GuardPolicy,
  JsonValue,
  Outbox,
  OutboxGuard,
  OutboxItem,
  OutboxOperation,
  QuarantinedRecord,
  QueueingStorageClient,
  QueueingWriteResult,
  QueueOption,
  ReplayDelegate,
  ReplayOptions,
} from "@jeswr/solid-offline/outbox";
// Guarded writes and resolutions require a session-local registerDelegate registration.
// Trusted registerGuardPolicy requirements survive stripped record metadata within the session.
// Snapshots expose guard tags and blocking reasons; assertions stay private to delegates.
// Invalid stored records are listed and discarded through these, never through the snapshots.
export {
  createOutbox,
  discardQuarantined,
  outboxStoreLock,
  quarantinedRecords,
  withOutbox,
} from "@jeswr/solid-offline/outbox";
export type { UseOfflineStatusResult } from "@jeswr/solid-offline/react";
export { useOfflineStatus } from "@jeswr/solid-offline/react";

interface Snapshot {
  pending: OutboxItem[];
  conflicts: ConflictRecord[];
}
const EMPTY: Snapshot = { pending: [], conflicts: [] };
const serverSnapshot = () => EMPTY;

export interface UseOutboxResult extends Snapshot {
  retry: Outbox["retry"];
  retryAll(): Promise<void>;
  /** Resolve a conflict, by its record or ID (A-14). */
  resolve(conflict: ConflictRecord | string, strategy: "mine" | "theirs" | "both"): Promise<void>;
  replay: Outbox["replay"];
}

/**
 * Subscribe to a caller-owned, WebID-scoped outbox. Null is empty and inert. Without an
 * argument, inside a `<SuiteSdkProvider>`, the active account's storage outbox (SDK-APP-08).
 */
export function useOutbox(provided?: Outbox | null): UseOutboxResult {
  const connection = useContext(ConnectionContext)?.connection;
  const own = useConnectionSnapshot(provided === undefined ? connection : null).outbox;
  const outbox = provided === undefined ? own : provided;
  const store = useMemo(() => {
    const read = (): Snapshot =>
      outbox ? { pending: outbox.pending(), conflicts: outbox.conflicts() } : EMPTY;
    let snapshot = read();
    return {
      getSnapshot: () => snapshot,
      subscribe(changed: () => void) {
        if (!outbox) return () => {};
        const refresh = () => {
          snapshot = read();
          changed();
        };
        const change = outbox.on("change", refresh);
        const conflict = outbox.on("conflict", refresh);
        // Cover changes (including hydration) between render and subscription.
        refresh();
        return () => {
          change();
          conflict();
        };
      },
      actions: {
        retry: async (id?: string) => outbox?.retry(id),
        retryAll: async () => outbox?.retry(),
        resolve: async (conflict: ConflictRecord | string, strategy: "mine" | "theirs" | "both") =>
          outbox?.resolve(typeof conflict === "string" ? conflict : conflict.id, strategy),
        replay: async (...args: Parameters<Outbox["replay"]>) => outbox?.replay(...args),
      },
    };
  }, [outbox]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, serverSnapshot);
  return useMemo(() => ({ ...snapshot, ...store.actions }), [snapshot, store]);
}
