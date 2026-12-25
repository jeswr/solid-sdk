// AUTHORED-BY Claude Opus 5.6
import { isNetworkUnavailable, networkUnavailable } from "./outbox";
import type { CalendarAccount, EventWrite } from "./repository";

/** How long a deleted event stays in Trash. */
export const TRASH_DAYS = 30;
/** How often a page that stays open looks for events that have been in Trash too long. */
const SWEEP_MS = 24 * 60 * 60 * 1000;

export interface Deletion {
  undo: (() => Promise<void>) | undefined;
  /** Whether a copy is in Trash; undefined while the deletion waits, or when none is due. */
  kept: boolean | undefined;
}
type Delete = Extract<EventWrite, { kind: "delete" }>;
// Trash itself is only brought in once something is deleted.
const store = () => import("./trash-store");

/**
 * Keeps what is deleted. The copy is made as the deletion is sent, not when it is asked for, so a
 * deletion that waited for a connection is kept as well. The event goes only after its copy is
 * in place, or once the pod has shown that it can't keep one privately.
 */
export function createTrash(
  /** Rejects with `networkUnavailable` when the pod can't be reached. */
  account: CalendarAccount,
  /** A deletion nobody waits for any more was sent, and its event isn't in Trash. */
  notKept: () => void,
) {
  /** Deletions under way on this page, and what became of their copies. */
  const asked = new Map<string, boolean | undefined>();
  /** The copies made from this page, also for a deletion that was sent later or not at all. */
  const copies = new Set<string>();
  let swept = Number.NEGATIVE_INFINITY;
  function sweep() {
    if (Date.now() - swept < SWEEP_MS) return;
    swept = Date.now();
    void store()
      .then(({ loadTrash }) => loadTrash(account))
      .catch(() => {
        swept = Number.NEGATIVE_INFINITY;
      });
  }
  return {
    /** Runs `remove` with an address for the copy, and says what came of both. */
    async deleting(remove: (keep: string) => Promise<Deletion["undo"]>): Promise<Deletion> {
      const keep = trashAddress(account.storageUrl);
      asked.set(keep, undefined);
      try {
        const undo = await remove(keep);
        const kept = asked.get(keep);
        return {
          kept,
          undo:
            undo &&
            (async () => {
              await undo();
              // The event is back: a copy that stays by mistake is found out when it is restored.
              if (copies.has(keep))
                await store()
                  .then(({ dropCopy }) => dropCopy(account, keep))
                  .catch(() => undefined);
            }),
        };
      } finally {
        asked.delete(keep);
      }
    },
    /** Sends a deletion, with a copy to Trash before it when it asks for one. */
    async removing<T>({ url, keep }: Delete, send: () => Promise<T>): Promise<T> {
      if (!keep) return send();
      const kept = await store()
        .then(({ keepCopy }) => keepCopy(account, url, keep))
        .then(
          () => {
            copies.add(keep);
            return true;
          },
          (error: unknown) => {
            // Without a connection the deletion waits, and its copy with it.
            if (!navigator.onLine || isNetworkUnavailable(error)) throw networkUnavailable();
            return false;
          },
        );
      let result: T;
      try {
        result = await send();
      } catch (error) {
        if (kept && !isNetworkUnavailable(error))
          await store()
            .then(({ dropUnused }) => dropUnused(account, url, keep))
            .catch(() => undefined);
        throw error;
      }
      if (asked.has(keep)) asked.set(keep, kept);
      else if (!kept) notKept();
      if (kept) sweep();
      return result;
    },
  };
}
export type Trash = ReturnType<typeof createTrash>;

/** Beside the calendars, in a folder that no calendar reads its events from. */
export const trashFolder = (storageUrl: string) => new URL("calendar/.trash/", storageUrl).href;
const trashAddress = (storageUrl: string) =>
  new URL(`${crypto.randomUUID()}.ttl`, trashFolder(storageUrl)).href;
