// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { JournalEntry, JournalStore } from "@jeswr/solid-journal";
import type { StorageClient } from "@jeswr/storage-client";
import {
  accessDenied,
  type Bin,
  type BinItem,
  type DeletionTime,
  daysLeft,
  isExpired,
  strongVersion,
} from "@/lib/bin";
import {
  attachment,
  journalLockName,
  MAX_BYTES,
  MAX_RESOURCES,
  mentions,
  pendingPhotoLock,
  photoReferences,
  photoVersion,
  withJournalChange,
} from "../lib/photo-references";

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
  /** Photos left in the pod because something else may still use them. */
  photosKept: number;
  /** Photo deletes that failed or could not be confirmed. */
  photosFailed: number;
  /** Of these, how many could no longer be checked. */
  photosUnconfirmed?: number;
}
export interface BinStoreOptions {
  /** Opened when first needed, so it never holds up the entries. */
  open: () => Promise<{ bin: Bin<JournalEntry>; storage: StorageClient }>;
  store: Pick<JournalStore, "container" | "list" | "photo"> & {
    /** Only a server with both guarantees can release attachments. A normal Solid
     * DELETE with If-Match cannot exclude a link or restore on another device. */
    photoCleanup?: {
      /** From the original upload, never inferred from a later read or timestamp. */
      originalVersion(url: string): string | null;
      /** Atomically check all references (including restores) and the upload version.
       * Return false if in use. Never implement this as separate client requests. */
      deleteIfUnused(url: string, etag: string): Promise<boolean>;
    };
  };
  /** Photos of words only this browser has; undefined when that can't be told. */
  inUse: () => ReadonlySet<string> | undefined;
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

/** What to tell the person about photos that are still in the pod, if any. */
export function photosLeft({ photosKept, photosFailed, photosUnconfirmed = 0 }: Purged): string {
  const said: string[] = [];
  if (photosKept)
    said.push(
      `${photosKept === 1 ? "1 photo was" : `${photosKept} photos were`} kept because we couldn't check whether ${photosKept === 1 ? "it was" : "they were"} still in use.`,
    );
  const left = photosFailed - photosUnconfirmed;
  if (left)
    said.push(
      `${left === 1 ? "1 photo" : `${left} photos`} couldn't be deleted and ${left === 1 ? "is" : "are"} still in your journal folder in Drive.`,
    );
  if (photosUnconfirmed)
    said.push(
      `We couldn't confirm whether ${photosUnconfirmed === 1 ? "1 photo was" : `${photosUnconfirmed} photos were`} deleted.`,
    );
  return said.join(" ");
}

const missing = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "not-found";

/** Recently deleted: entries wait here, unchanged, until they are restored or deleted for good. */
export class BinStore {
  private listeners = new Set<() => void>();
  private opened: ReturnType<BinStoreOptions["open"]> | undefined;
  private reading = 0;
  /** One change at a time, so that no photo is judged by a list that is about to change. */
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
    const result = this.queue.then(() =>
      withJournalChange(this.options.store.container, "exclusive", work),
    );
    this.queue = result.catch(() => {});
    return result;
  }
  /** Moves a deleted entry here. Throws, with the entry left where it was, when it can't. */
  async put(item: { url: string; etag: string }): Promise<void> {
    const { bin } = await this.open();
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
      const { bin } = await this.open();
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
    const { bin } = await this.open();
    await this.inTurn(() => bin.restore(item));
    this.drop(item);
    await this.options.restored();
  }
  /** Deletes entries for good, and then the photos that nothing else uses. */
  async purge(items: readonly DeletedEntry[]): Promise<Purged> {
    const { bin, storage } = await this.open();
    return this.inTurn(async () => {
      const gone: DeletedEntry[] = [];
      const result: Purged = { deleted: 0, failed: 0, photosKept: 0, photosFailed: 0 };
      const remaining: string[] = [];
      for (const item of items) {
        try {
          const removed = await bin.remove(item);
          if (removed === "gone") result.missing = (result.missing ?? 0) + 1;
          else gone.push(removed);
          this.drop(item);
        } catch (error) {
          if (accessDenied(error)) result.denied = true;
          result.failed++;
          remaining.push(...(item.data.images ?? []));
        }
      }
      result.deleted = gone.length;
      await this.purgePhotos(bin, storage, gone, remaining, result);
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
  /** An entry in the middle of a move must be seen on at least one side. */
  private async photosUsed(bin: Bin<JournalEntry>, storage: StorageClient, photos: Set<string>) {
    // Both model listings load the body of each entry. Count membership first.
    let budget = MAX_RESOURCES;
    for (const folder of [bin.folder, this.options.store.container]) {
      for await (const _ of storage.listAll(folder, {
        revalidate: true,
        maxBytes: MAX_BYTES,
        signal: AbortSignal.timeout(30_000),
      })) {
        if (--budget < 0) return;
      }
    }
    let skipped = false;
    const before = await bin.list();
    const entries = await this.options.store.list({
      onPrivacySkip: () => {
        skipped = true;
      },
    });
    const after = await bin.list();
    if (skipped || before.unreadable || before.incomplete || after.unreadable || after.incomplete)
      return;
    const images = [
      ...entries,
      ...[...before.items, ...after.items].map(({ data }) => data),
    ].flatMap(({ images = [] }) => images);
    for (const url of photos) if (mentions(images, url)) photos.delete(url);
    if (!photos.size) return;
    // Use the model's private, size-limited read, not the on-screen photo cache. A HEAD
    // can succeed when the body or the photo's own access rules cannot be read.
    for (const url of photos) await this.options.store.photo(url);
    return photoReferences(storage, this.options.store.container, entries, after.items, photos);
  }

  /** Only a confirmed delete of the exact bin version can release any of its own attachments. */
  private async purgePhotos(
    bin: Bin<JournalEntry>,
    storage: StorageClient,
    gone: readonly DeletedEntry[],
    remaining: string[],
    result: Purged,
  ): Promise<void> {
    const { container, photoCleanup } = this.options.store;
    const times = new Map<string, number>();
    for (const item of gone) {
      for (const url of item.data.images ?? []) {
        if (attachment(container, url) && !mentions(remaining, url))
          times.set(url, Math.min(times.get(url) ?? Infinity, item.storedAt?.getTime() ?? NaN));
      }
    }
    if (!times.size) return;
    if (!photoCleanup) {
      result.photosKept = times.size;
      return;
    }
    const drafts = this.options.inUse();
    const photos = new Set(times.keys());
    const versions = new Map<string, string>();
    const head = (url: string) => storage.head(url, { revalidate: true });
    try {
      // If any part of this batch could not be accounted for, keep every remaining photo.
      if (
        !drafts ||
        photos.size > MAX_RESOURCES ||
        result.failed ||
        result.missing ||
        this.snapshot.unreadable ||
        this.snapshot.incomplete ||
        !globalThis.navigator?.locks
      )
        return;
      for (const [url, time] of times) {
        if (mentions(drafts, url)) {
          photos.delete(url);
          continue;
        }
        const original = photoCleanup.originalVersion(url);
        if (!strongVersion(original) || !Number.isFinite(time)) return;
        try {
          const version = photoVersion(url, time, await head(url));
          if (!version) {
            photos.delete(url);
            result.photosFailed++;
            return;
          }
          if (version !== original) return;
          versions.set(url, original);
        } catch (error) {
          if (!missing(error)) throw error;
          photos.delete(url);
          return;
        }
      }
      if (!photos.size) return;
      const used = await this.photosUsed(bin, storage, photos);
      if (!used) return;
      for (const url of used) photos.delete(url);
      for (const url of photos) {
        const etag = versions.get(url);
        if (!etag || photoVersion(url, times.get(url) as number, await head(url)) !== etag) return;
        // An entry waiting to save in another tab isn't in either listing yet.
        const { pending, held } = await navigator.locks.query();
        if (
          !pending ||
          !held ||
          [...pending, ...held].some((lock) => lock.name === pendingPhotoLock(container)) ||
          pending.some((lock) => lock.name === journalLockName(container) && lock.mode === "shared")
        )
          return;
        const waiting = this.options.inUse();
        if (!waiting) return;
        if (mentions(waiting, url)) {
          photos.delete(url);
          continue;
        }
        try {
          if (!(await photoCleanup.deleteIfUnused(url, etag))) return;
          photos.delete(url);
        } catch (error) {
          photos.delete(url);
          // A lost answer is not permission to retry against a new version.
          if (missing(error)) continue;
          if (accessDenied(error)) result.denied = true;
          try {
            await head(url);
          } catch (check) {
            if (missing(check)) continue;
            if (accessDenied(check)) result.denied = true;
            result.photosUnconfirmed = (result.photosUnconfirmed ?? 0) + 1;
          }
          result.photosFailed++;
          return;
        }
      }
    } catch (error) {
      if (accessDenied(error)) result.denied = true;
    } finally {
      result.photosKept = photos.size;
    }
  }
}
