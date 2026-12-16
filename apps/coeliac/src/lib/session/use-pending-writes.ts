// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The number of diary records still waiting for a pod write (pending or errored), read
 * from the durable cache, for the pending-writes banner (sst-8taf). It re-reads on mount,
 * whenever `refreshKey` changes (the chrome passes the route), when connectivity changes,
 * and every {@link PENDING_POLL_MS} while anything is pending, so the count falls to zero
 * once the outbox has synced. Reads are cache-only (no network).
 */
import { useEffect, useState } from "react";
import { useSession } from "./context";

/** How often a non-zero pending count is re-read. */
export const PENDING_POLL_MS = 15_000;

export function usePendingWrites(refreshKey?: unknown): number {
  const { store } = useSession();
  const [count, setCount] = useState(0);

  useEffect(() => {
    void refreshKey;
    if (!store) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      clearTimeout(timer);
      let next = 0;
      try {
        const pending = await store.pending();
        next = Object.values(pending).reduce((sum, records) => sum + records.length, 0);
      } catch {
        // An unreadable cache shows no banner rather than a wrong count.
      }
      if (cancelled) return;
      setCount(next);
      if (next > 0) timer = setTimeout(() => void read(), PENDING_POLL_MS);
    };
    const onChange = () => void read();
    void read();
    window.addEventListener("online", onChange);
    window.addEventListener("offline", onChange);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", onChange);
      window.removeEventListener("offline", onChange);
    };
  }, [store, refreshKey]);

  return store ? count : 0;
}
