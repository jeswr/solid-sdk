// AUTHORED-BY Codex GPT-6
"use client";
import type { Outbox as DurableOutbox, OutboxItem } from "@jeswr/suite-sdk/offline";
import { createContext, useContext, useMemo } from "react";
import type { TasksOffline } from "@/apps/tasks/state/offline";
import type { ConflictChoice, Outbox, OutboxSnapshot } from "../lib/outbox";
import type { SuiteAccount } from "../session/types";

export interface EditVersions {
  mine: string;
  theirs: string | undefined;
  etag: string | null | undefined;
  canCopy: boolean;
  /** A move's last step would delete the original, not save new words. */
  move?: boolean;
  /** A second, authenticated check confirmed that the old address no longer exists. */
  missing?: boolean;
}

export interface EditSession {
  account: SuiteAccount;
  outbox: DurableOutbox;
  adapter: Outbox;
  signal: AbortSignal;
  review(id: string): Promise<EditVersions>;
  choose(id: string, choice: ConflictChoice, reviewed: EditVersions): Promise<void>;
  /** Share the mounted task store's conditional-write receipts with background replay. */
  followTasks(store: TasksOffline): () => void;
}
export const EditContext = createContext<EditSession | null | undefined>(undefined);
export const useEditSession = () => useContext(EditContext);
export const stalledEdit = (item: OutboxItem) => item.status === "failed" || !!item.blocked;

const PREFIX = "edit:";
export const editConflictId = (id: string) =>
  id.startsWith(PREFIX) ? id.slice(PREFIX.length) : id;
const identify = <T extends { id: string }>(row: T) => ({ ...row, id: PREFIX + row.id });

/** Present both queues through one sheet. An action always goes to the queue it came from. */
export function combineOutboxes(base: Outbox, edits: Outbox): Outbox {
  let previous: OutboxSnapshot | undefined;
  let changed: OutboxSnapshot | undefined;
  let combined: OutboxSnapshot;
  const destination = (id: string): [Outbox, string] =>
    id.startsWith(PREFIX) ? [edits, id.slice(PREFIX.length)] : [base, id];
  return {
    getSnapshot() {
      const a = base.getSnapshot();
      const b = edits.getSnapshot();
      if (previous !== a || changed !== b) {
        previous = a;
        changed = b;
        const lastSyncedAt =
          b.lastSyncedAt && (!a.lastSyncedAt || b.lastSyncedAt > a.lastSyncedAt)
            ? b.lastSyncedAt
            : a.lastSyncedAt;
        combined = {
          pending: [...a.pending, ...b.pending.map(identify)].sort(
            (x, y) => x.queuedAt.getTime() - y.queuedAt.getTime(),
          ),
          conflicts: [...a.conflicts, ...b.conflicts.map(identify)],
          unreadable: [...(a.unreadable ?? []), ...(b.unreadable ?? []).map(identify)],
          ...(lastSyncedAt ? { lastSyncedAt } : {}),
        };
      }
      return combined;
    },
    subscribe(listener) {
      const first = base.subscribe(listener);
      const second = edits.subscribe(listener);
      return () => {
        first();
        second();
      };
    },
    enqueue: (item) => base.enqueue(item),
    retry(id) {
      const [queue, key] = destination(id);
      return queue.retry(key);
    },
    async retryAll() {
      await Promise.all([base.retryAll(), edits.retryAll()]);
    },
    resolve(id, choice) {
      const [queue, key] = destination(id);
      return queue.resolve(key, choice);
    },
    async discardUnreadable(id) {
      const [queue, key] = destination(id);
      await queue.discardUnreadable?.(key);
    },
    async reconnected() {
      await Promise.all([base.reconnected(), edits.reconnected()]);
    },
    reload() {
      base.reload();
      edits.reload();
    },
  };
}

export function useCombinedOutbox(base: Outbox | null) {
  const edits = useEditSession()?.adapter;
  return useMemo(
    () => (edits && base ? combineOutboxes(base, edits) : (edits ?? base)),
    [base, edits],
  );
}
