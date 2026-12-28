// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { BookmarkData } from "@jeswr/solid-bookmark";
import { accessDenied, type Bin, type BinItem, isExpired } from "@/lib/bin";

export type DeletedBookmark = BinItem<BookmarkData>;
export interface BinSnapshot {
  status: "loading" | "ready" | "error" | "forbidden" | "unavailable";
  /** The newest deletion first. */
  items: DeletedBookmark[];
  /** How many could not be read. They are kept. */
  unreadable: number;
  incomplete?: boolean;
  expiryError?: "forbidden" | "retry" | undefined;
}
/** Emptying the bin deletes this many at once. */
const AT_ONCE = 6;

/** What "Recently deleted" shows. A chosen item leaves the list at once, and is back if it fails. */
export function createBinStore(bin: Bin<BookmarkData>) {
  const listeners = new Set<() => void>();
  /** Being restored or deleted now, by their address in the bin. */
  const leaving = new Set<string>();
  let kept: DeletedBookmark[] = [];
  let snapshot: BinSnapshot = { status: "loading", items: [], unreadable: 0 };
  let changes = 0;
  let reads = 0;
  const publish = (patch: Partial<BinSnapshot> = {}) => {
    snapshot = { ...snapshot, ...patch, items: kept.filter(({ url }) => !leaving.has(url)) };
    for (const listener of listeners) listener();
  };
  /** Runs `act` on each item and returns those it failed for. */
  const take = async (
    items: readonly DeletedBookmark[],
    act: (item: DeletedBookmark) => Promise<unknown>,
  ): Promise<{ failed: DeletedBookmark[]; error?: unknown }> => {
    const chosen = items.filter(({ url }) => !leaving.has(url));
    const failed: DeletedBookmark[] = [];
    let error: unknown;
    for (const { url } of chosen) leaving.add(url);
    publish();
    const waiting = chosen.values();
    const work = async () => {
      for (const item of waiting) {
        try {
          await act(item);
          kept = kept.filter(({ url }) => url !== item.url);
        } catch (reason) {
          failed.push(item);
          if (!accessDenied(error)) error = reason;
        }
        changes++;
        leaving.delete(item.url);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    publish();
    return { failed, error };
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async load(): Promise<void> {
      const read = ++reads;
      if (!bin.available) {
        publish({ status: "unavailable" });
        return;
      }
      if (snapshot.status === "error" || snapshot.status === "forbidden")
        publish({ status: "loading" });
      try {
        let started: number;
        let found: Awaited<ReturnType<typeof bin.list>>;
        // A listing begun before an item left could show it again.
        do {
          started = changes;
          found = await bin.list();
          if (read !== reads) return;
        } while (started !== changes);
        const expired = found.incomplete ? [] : found.items.filter((item) => isExpired(item));
        kept = found.items
          .filter((item) => !expired.includes(item))
          .sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
        publish({
          status: "ready",
          unreadable: found.unreadable,
          incomplete: !!found.incomplete,
          expiryError: undefined,
        });
        if (expired.length) {
          const { failed, error } = await take(expired, (item) => bin.remove(item));
          if (failed.length && read === reads)
            publish({ expiryError: accessDenied(error) ? "forbidden" : "retry" });
        }
      } catch (error) {
        if (read === reads) {
          kept = [];
          publish({ status: accessDenied(error) ? "forbidden" : "error" });
        }
      }
    },
    /** Puts one back. Throws, with the item in the list again, when it could not. */
    async restore(item: DeletedBookmark): Promise<void> {
      const { failed, error } = await take([item], (one) => bin.restore(one));
      if (failed.length) throw error;
    },
    /** Count failures separately from copies already removed or restored in another tab. */
    async purge(
      items: readonly DeletedBookmark[],
      onMissing?: (count: number) => void,
    ): Promise<number> {
      let missing = 0;
      const { failed, error } = await take(items, async (item) => {
        if ((await bin.remove(item)) === "gone") missing++;
      });
      onMissing?.(missing);
      if (accessDenied(error)) throw error;
      return failed.length;
    },
  };
}
export type BinStore = ReturnType<typeof createBinStore>;
