// AUTHORED-BY Claude Opus 5.6
import type { Transaction } from "@jeswr/solid-money";
import { toast } from "@jeswr/suite-ui";
import { PartlyDeletedError, TRANSACTION_REPLACED } from "../lib/data/ledger";
import { type Snapshot, useMoney } from "../state/money-context";

type Rows = (rows: Transaction[]) => Transaction[];

/** Changes the ledger at once, then says what was done and offers Undo. */
export function useUndoable() {
  const { mutate } = useMoney();
  return async <T>({
    message,
    write,
    after,
    undo,
    before,
  }: {
    message: string;
    /** Returns what Undo needs, or nothing when there was nothing to change. */
    write: () => Promise<T | undefined>;
    /** The rows shown while the change is saved. */
    after: Rows;
    undo: (done: T) => Promise<unknown>;
    /** The rows shown while Undo is saved. */
    before: Rows;
  }) => {
    const show = (rows: Rows) => (snapshot: Snapshot) => ({
      ...snapshot,
      transactions: rows(snapshot.transactions),
    });
    const result: { done?: T | undefined; stopped?: PartlyDeletedError } = {};
    const saved = await mutate(async () => {
      try {
        result.done = await write();
      } catch (cause) {
        // Part of it was done, and that part can be put back.
        if (cause instanceof PartlyDeletedError) {
          result.stopped = cause;
          result.done = cause.deleted as T;
        }
        throw cause;
      }
    }, show(after));
    const { done, stopped } = result;
    if (!saved && !stopped) return;
    const bringBack = async () => {
      let final = false;
      const back = await mutate(async () => {
        try {
          await undo(done as T);
        } catch (cause) {
          final = cause instanceof Error && cause.message === TRANSACTION_REPLACED;
          throw cause;
        }
      }, show(before));
      // Undoing twice is safe, and this may be the only way left to get the record back.
      if (!back && !final)
        toast.message("Undo didn't finish", {
          duration: 60_000,
          action: { label: "Try again", onClick: () => void bringBack() },
        });
    };
    if (stopped) {
      // What went wrong is already said; this is the way back.
      toast.message(stopped.offer, {
        duration: 60_000,
        action: { label: stopped.action, onClick: () => void bringBack() },
      });
      return;
    }
    toast.success(message, {
      duration: 8000,
      // Nothing to bring back when it was already gone.
      ...(done === undefined ? {} : { action: { label: "Undo", onClick: () => void bringBack() } }),
    });
  };
}
