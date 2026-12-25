// AUTHORED-BY Claude Opus 5.6
import {
  editMediaList,
  type MediaList,
  type MediaListData,
  type MediaListEdit,
  MediaListGoneError,
  type MediaRepository,
} from "@jeswr/solid-media-log";
import { upNextList } from "../lib/lists";

export type ListRepository = Pick<
  MediaRepository,
  "createList" | "editList" | "removeList" | "restoreList"
>;
export interface ListSnapshot {
  lists: MediaList[];
  /** The lists could not all be read, so those shown may be old. */
  unavailable: boolean;
  /** Read at least once, so that a missing list is really missing. */
  loaded: boolean;
  saving: number;
}
interface Pending {
  /** Without an address it is about the order for what is next, which may not exist yet. */
  url?: string | undefined;
  edits?: (url: string) => MediaListEdit[];
  removed?: boolean;
}
const NEW_UP_NEXT = "urn:up-next";
const empty: MediaListData = { title: "Up next", purpose: "up-next", items: [] };

/** The person's lists: what they do shows at once, and is saved in turn to the latest version. */
export class ListStore {
  private baseline = new Map<string, MediaList>();
  private pending: Pending[] = [];
  private listeners = new Set<() => void>();
  private queue = Promise.resolve();
  /** Counts changes, so that a reading that began before one is not taken for the latest. */
  private changes = 0;
  private snapshot: ListSnapshot = { lists: [], unavailable: false, loaded: false, saving: 0 };
  constructor(private readonly open: () => Promise<ListRepository>) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  /** Called when a reading of the pod begins, and what it returns when it has ended. */
  reading = (): ((lists: MediaList[] | undefined) => void) => {
    const begun = this.changes;
    return (lists) => {
      if (this.changes !== begun || this.pending.length) return;
      if (lists) this.baseline = new Map(lists.map((list) => [list.url, list]));
      this.publish({ unavailable: !lists, loaded: true });
    };
  };
  /** Do these to a list. Rejects, and shows it as it was, when they could not be saved. */
  edit(url: string, edits: MediaListEdit[]): Promise<void> {
    try {
      const shown = this.snapshot.lists.find((list) => list.url === url);
      // What could not be saved, such as a list without a name, isn't shown for a moment either.
      if (shown) editMediaList(shown.data, edits);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.enqueue({ url, edits: () => edits }, async (repository) => {
      try {
        this.baseline.set(url, await repository.editList(url, edits));
      } catch (error) {
        if (error instanceof MediaListGoneError) this.baseline.delete(url);
        throw error;
      }
    });
  }
  /** Change the order for what is next, and begin it when there is none. */
  editUpNext(edits: (url: string) => MediaListEdit[]): Promise<void> {
    return this.enqueue({ edits }, async (repository) => {
      const known = upNextList([...this.baseline.values()]);
      let saved: MediaList | undefined;
      if (known)
        saved = await repository.editList(known.url, edits(known.url)).catch((error) => {
          if (!(error instanceof MediaListGoneError)) throw error;
          this.baseline.delete(known.url);
          return undefined;
        });
      saved ??= await repository.createList((url) => editMediaList(empty, edits(url)));
      this.baseline.set(saved.url, saved);
    });
  }
  async create(make: (url: string) => MediaListData): Promise<MediaList> {
    let created: MediaList | undefined;
    await this.enqueue({}, async (repository) => {
      created = await repository.createList(make);
      this.baseline.set(created.url, created);
    });
    return created as unknown as MediaList;
  }
  /** Delete a list. Resolves to what puts it back as it was. */
  async remove(url: string): Promise<() => Promise<void>> {
    let restore: (() => Promise<void>) | undefined;
    await this.enqueue({ url, removed: true }, async (repository) => {
      const deleted = await repository.removeList(url);
      this.baseline.delete(url);
      restore = () =>
        this.enqueue({}, async (again) => {
          this.baseline.set(url, await again.restoreList(deleted));
        });
    });
    return restore as unknown as () => Promise<void>;
  }
  private publish(change: Partial<ListSnapshot> = {}) {
    const lists = new Map(this.baseline);
    for (const { url, edits, removed } of this.pending) {
      const list = url ? lists.get(url) : upNextList([...lists.values()]);
      if (removed) lists.delete(url as string);
      else if (edits && (list || !url)) {
        const at = list?.url ?? NEW_UP_NEXT;
        const data = editMediaList(list?.data ?? empty, edits(at));
        lists.set(at, { url: at, etag: list?.etag ?? null, data });
      }
    }
    this.snapshot = {
      ...this.snapshot,
      ...change,
      lists: [...lists.values()],
      saving: this.pending.length,
    };
    for (const listener of this.listeners) listener();
  }
  private enqueue(
    pending: Pending,
    write: (repository: ListRepository) => Promise<void>,
  ): Promise<void> {
    this.changes++;
    this.pending.push(pending);
    this.publish();
    const settled = this.queue
      .then(async () => write(await this.open()))
      .finally(() => {
        this.changes++;
        this.pending = this.pending.filter((other) => other !== pending);
        this.publish();
      });
    this.queue = settled.catch(() => {});
    return settled;
  }
}
