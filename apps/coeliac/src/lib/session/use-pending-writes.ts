// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The diary records still waiting for a pod write, read from the durable cache, for the
 * pending-writes banner (sst-8taf). `waiting` counts records not yet attempted or in
 * flight; `failed` counts records whose last write failed, which nothing retries until
 * connectivity returns, the session restarts or the person presses Retry.
 *
 * The counts re-read on mount, whenever `refreshKey` changes (the chrome passes the
 * route), when connectivity changes, after every cache write (the store notifies, so a
 * write that fails on the current page shows at once), and every
 * {@link PENDING_POLL_MS} while anything is outstanding (writes from another tab). One
 * read runs at a time; a request during a read runs one more read after it. Reads are
 * cache-only (no network).
 */
import { useEffect, useState } from "react";
import type { DiaryStore } from "../cache/diary-store";
import { useSession } from "./context";

/** How often non-zero counts are re-read. */
export const PENDING_POLL_MS = 15_000;

export interface PendingWrites {
  waiting: number;
  failed: number;
}
const NONE: PendingWrites = { waiting: 0, failed: 0 };

async function countPending(store: DiaryStore): Promise<PendingWrites> {
  const records = Object.values(await store.pending()).flat();
  const failed = records.filter((record) => record.sync === "error").length;
  return { waiting: records.length - failed, failed };
}

export function usePendingWrites(refreshKey?: unknown): PendingWrites {
  const { store } = useSession();
  const [counts, setCounts] = useState<PendingWrites>(NONE);

  useEffect(() => {
    void refreshKey;
    if (!store) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let again = false;
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      let next = NONE;
      do {
        again = false;
        try {
          next = await countPending(store);
        } catch {
          // An unreadable cache shows no banner rather than a wrong count.
          next = NONE;
        }
      } while (again && !cancelled);
      reading = false;
      if (cancelled) return;
      setCounts((current) =>
        current.waiting === next.waiting && current.failed === next.failed ? current : next,
      );
      // The only place a timer starts, after the only read in flight: never two poll chains.
      clearTimeout(timer);
      timer =
        next.waiting + next.failed > 0 ? setTimeout(() => void read(), PENDING_POLL_MS) : undefined;
    };
    const onChange = () => void read();
    void read();
    const unsubscribe = store.subscribe(onChange);
    window.addEventListener("online", onChange);
    window.addEventListener("offline", onChange);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("online", onChange);
      window.removeEventListener("offline", onChange);
    };
  }, [store, refreshKey]);

  return store ? counts : NONE;
}
