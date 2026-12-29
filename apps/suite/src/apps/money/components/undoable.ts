// AUTHORED-BY Claude Opus 5.6
import type { Transaction } from "@jeswr/solid-money";
import { toast } from "@jeswr/suite-ui";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { PartlyDeletedError, ReplacedError } from "../lib/data/ledger";
import { type Snapshot, useMoney } from "../state/money-context";

type Rows = (rows: Transaction[]) => Transaction[];
type Change = (snapshot: Snapshot) => Snapshot;

/** Undo stays longer after many went at once: a mistaken "Select all" takes a moment to notice. */
const MANY = 10;
/**
 * The rows are gone from the screen before they are gone from the pod, and what Undo needs is only
 * here. So closing the page asks until `work` is done; a move within the suite waits for it.
 */
async function untilSaved<T>(work: Promise<T>): Promise<T> {
  const release = warnBeforeLeaving(undefined, { save: () => work.then(() => true) });
  try {
    return await work;
  } finally {
    release();
  }
}

/**
 * Changes the ledger at once, then says what was done and offers Undo. Resolves "saved", or
 * "stopped" when only part of it was done.
 */
export function useUndoable() {
  const { mutate } = useMoney();
  return async <T>({
    message,
    count = 1,
    write,
    after,
    undo,
    before,
    all,
    id,
  }: {
    /** What was done, from what `write` returned. */
    message: string | ((done: T | undefined) => string);
    /** How many it changes. */
    count?: number;
    /** Returns what Undo needs, or nothing when there was nothing to change. */
    write: () => Promise<T | undefined>;
    /** The rows shown while the change is saved. */
    after?: Rows;
    undo: (done: T) => Promise<unknown>;
    /** The rows shown while Undo is saved. */
    before?: Rows;
    /** The same for a change of more than rows. */
    all?: { after?: Change; before?: Change };
    /** One message with this name takes the place of another. */
    id?: string;
  }) => {
    const show =
      (rows: Rows = (same) => same, change: Change = (same) => same) =>
      (snapshot: Snapshot) =>
        change({ ...snapshot, transactions: rows(snapshot.transactions) });
    const named = id === undefined ? {} : { id };
    const result: { done?: T | undefined; stopped?: PartlyDeletedError<unknown> } = {};
    const saved = await untilSaved(
      mutate(
        async () => {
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
        },
        show(after, all?.after),
      ),
    );
    const { done, stopped } = result;
    if (!saved && !stopped) return undefined;
    const bringBack = async () => {
      let final = false;
      const back = await untilSaved(
        mutate(
          async () => {
            try {
              await undo(done as T);
            } catch (cause) {
              final = cause instanceof ReplacedError;
              throw cause;
            }
          },
          show(before, all?.before),
        ),
      );
      // Undoing twice is safe, and this may be the only way left to get the record back.
      if (!back && !final)
        toast.message("Undo didn't finish", {
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Try again", onClick: () => void bringBack() },
        });
    };
    if (stopped) {
      // What went wrong is already said; this is the way back.
      toast.message(stopped.offer, {
        ...named,
        duration: Number.POSITIVE_INFINITY,
        action: { label: stopped.action, onClick: () => void bringBack() },
      });
      return "stopped" as const;
    }
    toast.success(typeof message === "string" ? message : message(done), {
      ...named,
      duration: count > MANY ? 20_000 : 8000,
      // Nothing to bring back when it was already gone.
      ...(done === undefined ? {} : { action: { label: "Undo", onClick: () => void bringBack() } }),
    });
    return "saved" as const;
  };
}
