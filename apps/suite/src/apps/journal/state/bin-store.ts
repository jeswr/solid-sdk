// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { JournalEntry } from "@jeswr/solid-journal";
import {
  accessDenied,
  type Bin,
  type BinItem,
  type DeletionTime,
  daysLeft,
  isExpired,
} from "@/lib/bin";
export type DeletedEntry = BinItem<JournalEntry>;
export interface BinSnapshot {
  /** "idle" until Recently deleted is first opened. */
  status: "idle" | "loading" | "ready" | "error" | "forbidden" | "unavailable";
  /** The newest deletion first, without those whose time is up. */
  items: DeletedEntry[];
  unreadable: number;
  incomplete?: boolean;
  expiry?: Purged | undefined;
}
export interface Purged {
  deleted: number;
  /** Gone before this action could confirm a delete, e.g. restored in another tab. */
  missing?: number;
  denied?: boolean;
  /** Entries still in Recently deleted. */
  failed: number;
  /** A deleted entry had photos. They remain in the journal folder. */
  hasPhotos?: boolean;
}
export interface BinStoreOptions {
  /** Opened when first needed, so it never holds up the entries. */
  open: () => Promise<Bin<JournalEntry>>;
  /** Shows a restored entry. */
  restored: () => Promise<void>;
}

const DAY = 24 * 60 * 60 * 1000;
const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);
/** "Deleted 3 days ago, deleted for good in 27 days". */
export function deletedWhen(item: DeletionTime, now = Date.now()): string {
  if (item.ageMs === null) return "We couldn't check when this was deleted";
  const ago = Math.max(0, Math.floor((item.ageMs ?? now - item.deletedAt.getTime()) / DAY));
  const left = daysLeft(item, now);
  return `Deleted ${ago ? `${days(ago)} ago` : "less than a day ago"}, deleted for good ${
    left ? `in ${days(left)}` : "within a day"
  }`;
}

export const PHOTOS_KEPT = "Photos stay in your journal folder in Drive.";

/** Recently deleted: entries wait here, unchanged, until they are restored or deleted for good. */
export class BinStore {
  private listeners = new Set<() => void>();
  private opened: ReturnType<BinStoreOptions["open"]> | undefined;
  private reading = 0;
  /** Serialise changes and listings so a refresh sees the completed move. */
  private queue: Promise<unknown> = Promise.resolve();
  private snapshot: BinSnapshot = { status: "idle", items: [], unreadable: 0 };
  constructor(private options: BinStoreOptions) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<BinSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private open() {
    if (!this.opened) {
      const opening = this.options.open();
      this.opened = opening;
      // One that failed is not kept: the next use tries again.
      opening.catch(() => {
        this.opened = undefined;
      });
    }
    return this.opened;
  }
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
  /** Moves a deleted entry here. Throws, with the entry left where it was, when it can't. */
  async put(item: { url: string; etag: string }): Promise<void> {
    const bin = await this.open();
    await this.inTurn(() => bin.put(item));
    if (this.snapshot.status !== "idle") void this.read(false);
  }
  /** Reads what is here, then quietly deletes for good what has been here for 30 days. */
  load(): Promise<void> {
    return this.read(true);
  }
  private async read(expire: boolean): Promise<void> {
    const reading = ++this.reading;
    if (this.snapshot.status !== "ready") this.publish({ status: "loading" });
    let expired: DeletedEntry[] = [];
    try {
      const bin = await this.open();
      if (bin.available === false) {
        this.publish({ status: "unavailable", items: [] });
        return;
      }
      const { items, unreadable, incomplete = false } = await this.inTurn(() => bin.list());
      if (reading !== this.reading) return;
      if (expire && !incomplete && !unreadable) expired = items.filter((item) => isExpired(item));
      this.publish({
        status: "ready",
        items: items.filter((item) => !expired.includes(item)),
        unreadable,
        incomplete,
        expiry: undefined,
      });
    } catch (error) {
      if (reading === this.reading)
        this.publish({ status: accessDenied(error) ? "forbidden" : "error", items: [] });
      return;
    }
    // One that can't be deleted now is tried again the next time.
    if (expired.length) {
      const expiry = await this.purge(expired);
      if (reading === this.reading) this.publish({ expiry });
    }
  }
  /** Puts an entry back in the journal. */
  async restore(item: DeletedEntry): Promise<void> {
    const bin = await this.open();
    await this.inTurn(() => bin.restore(item));
    this.drop(item);
    await this.options.restored();
  }
  /** Deletes only the selected bin copies. Photos stay in Drive. */
  async purge(items: readonly DeletedEntry[]): Promise<Purged> {
    const bin = await this.open();
    return this.inTurn(async () => {
      const result: Purged = { deleted: 0, failed: 0 };
      for (const item of items) {
        try {
          const removed = await bin.remove(item);
          if (removed === "gone") result.missing = (result.missing ?? 0) + 1;
          else {
            result.deleted++;
            if (removed.data.images?.length) result.hasPhotos = true;
          }
          this.drop(item);
        } catch (error) {
          if (accessDenied(error)) result.denied = true;
          result.failed++;
        }
      }
      return result;
    });
  }
  private drop({ url }: DeletedEntry) {
    // A list read before this change would bring the entry back.
    if (this.snapshot.items.some((item) => item.url === url)) {
      this.reading++;
      this.publish({ items: this.snapshot.items.filter((item) => item.url !== url) });
    }
  }
}
