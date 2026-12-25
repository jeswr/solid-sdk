// AUTHORED-BY Claude Opus 5.6
import { type JournalEntry, type JournalStore, PHOTO_TYPES } from "@jeswr/solid-journal";
import type { StorageClient } from "@jeswr/storage-client";
import { type Bin, type BinItem, daysLeft, isExpired } from "@/lib/bin";

export type DeletedEntry = BinItem<JournalEntry>;
export interface BinSnapshot {
  /** "idle" until Recently deleted is first opened. */
  status: "idle" | "loading" | "ready" | "error";
  /** The newest deletion first, without those whose time is up. */
  items: DeletedEntry[];
  unreadable: number;
}
export interface Purged {
  deleted: number;
  /** Entries still in Recently deleted. */
  failed: number;
  /** Photos left in the pod because something else may still use them. */
  photosKept: number;
  /** Photos nothing uses, which the pod did not delete. */
  photosFailed: number;
}
export interface BinStoreOptions {
  /** Opened when first needed, so it never holds up the entries. */
  open: () => Promise<{ bin: Bin<JournalEntry>; storage: StorageClient }>;
  store: Pick<JournalStore, "container" | "list">;
  /** Photos of words only this browser has; undefined when that can't be told. */
  inUse: () => ReadonlySet<string> | undefined;
  /** Shows a restored entry. */
  restored: () => Promise<void>;
}

const DAY = 24 * 60 * 60 * 1000;
const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);
/** "Deleted 3 days ago, deleted for good in 27 days". */
export function deletedWhen(item: { deletedAt: Date }, now = Date.now()): string {
  const ago = Math.max(0, Math.floor((now - item.deletedAt.getTime()) / DAY));
  const left = daysLeft(item, now);
  return `Deleted ${ago ? `${days(ago)} ago` : "less than a day ago"}, deleted for good ${
    left ? `in ${days(left)}` : "within a day"
  }`;
}

/** What to tell the person about photos that are still in the pod, if any. */
export function photosLeft({ photosKept, photosFailed }: Purged): string {
  const said: string[] = [];
  if (photosKept)
    said.push(
      `${photosKept === 1 ? "1 photo was" : `${photosKept} photos were`} kept, because we couldn't check that nothing else in your journal uses ${photosKept === 1 ? "it" : "them"}.`,
    );
  if (photosFailed)
    said.push(
      `${photosFailed === 1 ? "1 photo" : `${photosFailed} photos`} couldn't be deleted and ${photosFailed === 1 ? "is" : "are"} still in your journal folder in Drive.`,
    );
  return said.join(" ");
}

const PHOTO_NAME = /\.(?:jpe?g|png|webp|gif)$/i;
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
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
  /** Moves a deleted entry here. Throws, with the entry left where it was, when it can't. */
  async put(item: { url: string; etag: string }): Promise<void> {
    const { bin } = await this.open();
    await this.inTurn(() => bin.put(item));
    if (this.snapshot.status !== "idle") void this.load();
  }
  /** Reads what is here, then quietly deletes for good what has been here for 30 days. */
  async load(): Promise<void> {
    const reading = ++this.reading;
    if (this.snapshot.status !== "ready") this.publish({ status: "loading" });
    let expired: DeletedEntry[] = [];
    try {
      const { bin } = await this.open();
      const { items, unreadable } = await this.inTurn(() => bin.list());
      if (reading !== this.reading) return;
      expired = items.filter((item) => isExpired(item));
      this.publish({
        status: "ready",
        items: items.filter((item) => !isExpired(item)),
        unreadable,
      });
    } catch {
      if (reading === this.reading) this.publish({ status: "error" });
      return;
    }
    // One that can't be deleted now is tried again the next time.
    if (expired.length) await this.purge(expired);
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
      for (const item of items) {
        try {
          await bin.remove(item);
          gone.push(item);
          this.drop(item);
        } catch {
          // Still listed, for another try.
        }
      }
      const photos = await this.purgePhotos(bin, storage, gone);
      return { deleted: gone.length, failed: items.length - gone.length, ...photos };
    });
  }
  private drop({ url }: DeletedEntry) {
    // A list read before this change would bring the entry back.
    if (this.snapshot.items.some((item) => item.url === url)) {
      this.reading++;
      this.publish({ items: this.snapshot.items.filter((item) => item.url !== url) });
    }
  }
  /** A file beside the entries. Anything elsewhere, such as a photo on the web, is not ours. */
  private inJournal(url: string): boolean {
    const { container } = this.options.store;
    if (!URL.canParse(url)) return false;
    const { href, search, hash } = new URL(url);
    return (
      href === url &&
      !search &&
      !hash &&
      !/\/$|\.ttl$/i.test(url) &&
      url !== container &&
      new URL(".", url).href === container
    );
  }
  /** Every photo that an entry, here or in the journal, uses now; undefined when unsure. */
  private async photosUsed(
    bin: Bin<JournalEntry>,
    storage: StorageClient,
  ): Promise<Set<string> | undefined> {
    const { store } = this.options;
    try {
      let unread = 0;
      // Before and after the journal: an entry being moved either way is in one of them.
      const before = await bin.list();
      const entries = await store.list({ onPrivacySkip: () => unread++ });
      const after = await bin.list();
      if (unread || before.unreadable || after.unreadable) return undefined;
      const used = new Set(
        [...entries, ...[...before.items, ...after.items].map(({ data }) => data)].flatMap(
          ({ images = [] }) => images,
        ),
      );
      // The journal only reads its own kind of file. Another app's may be an entry too.
      for await (const { url, kind } of storage.listAll(store.container)) {
        const { pathname } = new URL(url);
        if (kind !== "container" && !pathname.endsWith(".ttl") && !PHOTO_NAME.test(pathname))
          return undefined;
      }
      return used;
    } catch {
      return undefined;
    }
  }
  private async purgePhotos(
    bin: Bin<JournalEntry>,
    storage: StorageClient,
    gone: readonly DeletedEntry[],
  ): Promise<Pick<Purged, "photosKept" | "photosFailed">> {
    const photos = new Set(
      gone.flatMap(({ data: { images = [] } }) => images).filter((url) => this.inJournal(url)),
    );
    let photosKept = 0;
    let photosFailed = 0;
    if (!photos.size) return { photosKept, photosFailed };
    // A draft may become an entry while the entries are read, so ask about drafts first too.
    const drafted = this.options.inUse();
    const used = drafted && (await this.photosUsed(bin, storage));
    for (const url of photos) {
      // Other words show it, so there is nothing to say.
      if (used?.has(url) || drafted?.has(url)) continue;
      try {
        const { etag, contentType } = await storage.head(url, { revalidate: true });
        // Asked last of all: writing may have started since the entries were read.
        const drafts = this.options.inUse();
        if (!used || !drafts) photosKept++;
        else if (drafts.has(url)) continue;
        else if (!etag || !PHOTO_TYPES.has(contentType?.split(";")[0]?.trim() ?? ""))
          photosFailed++;
        else await storage.delete(url, { ifMatch: etag });
      } catch (error) {
        if (!missing(error)) photosFailed++;
      }
    }
    return { photosKept, photosFailed };
  }
}
