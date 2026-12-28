// AUTHORED-BY Claude Opus 5.6
import {
  editMediaList,
  type MediaList,
  MediaListChangedError,
  type MediaListData,
  type MediaListEdit,
  MediaListGoneError,
  type MediaListing,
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
  /** The storage can't keep lists, so nothing offers them. */
  unsupported: boolean;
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
  private snapshot: ListSnapshot = {
    lists: [],
    unavailable: false,
    unsupported: false,
    loaded: false,
    saving: 0,
  };
  constructor(private readonly open: () => Promise<ListRepository>) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  /** Called when a reading of the pod begins, and what it returns when it has ended. */
  reading = (): ((
    read: Pick<MediaListing, "lists" | "listsIncomplete" | "listsUnsupported">,
  ) => void) => {
    const begun = this.changes;
    return ({ lists, listsIncomplete = false, listsUnsupported = false }) => {
      if (this.changes !== begun || this.pending.length) return;
      if (lists)
        this.baseline = new Map([
          // One that couldn't be read just now is shown as it was.
          ...(listsIncomplete ? this.baseline : []),
          ...lists.map((list) => [list.url, list] as const),
        ]);
      this.publish({
        unavailable: !lists || listsIncomplete,
        unsupported: listsUnsupported,
        loaded: true,
      });
    };
  };
  /** What can't be saved, such as a list without a name, is refused before it is shown. */
  private refused(list: MediaListData | undefined, edits: () => MediaListEdit[]) {
    try {
      if (list) editMediaList(list, edits());
      return undefined;
    } catch (error) {
      return Promise.reject<void>(error);
    }
  }
  /** After another device was first: what it made of the list is what is shown and compared. */
  private learn(url: string, error: unknown): never {
    if (error instanceof MediaListGoneError) this.baseline.delete(url);
    if (error instanceof MediaListChangedError)
      this.baseline.set(url, { url, etag: null, data: error.current });
    throw error;
  }
  /** Do these to a list. Rejects, and shows it as it was, when they could not be saved. */
  edit(url: string, edits: MediaListEdit[]): Promise<void> {
    const shown = this.snapshot.lists.find((list) => list.url === url);
    return (
      this.refused(shown?.data, () => edits) ??
      this.enqueue({ url, edits: () => edits }, async (repository) => {
        this.baseline.set(
          url,
          await repository.editList(url, edits).catch((error) => this.learn(url, error)),
        );
      })
    );
  }
  /** Change the order for what is next, and begin it when there is none. */
  editUpNext(edits: (url: string) => MediaListEdit[]): Promise<void> {
    const shown = upNextList(this.snapshot.lists);
    const refused = this.refused(shown?.data ?? empty, () => edits(shown?.url ?? NEW_UP_NEXT));
    if (refused) return refused;
    return this.enqueue({ edits }, async (repository) => {
      const known = upNextList([...this.baseline.values()]);
      let saved: MediaList | undefined;
      if (known)
        saved = await repository.editList(known.url, edits(known.url)).catch((error) => {
          if (!(error instanceof MediaListGoneError)) throw error;
          this.baseline.delete(known.url);
          return undefined;
        });
      // There may be one that couldn't be read: then this is done to that one.
      saved ??= await repository.createList((url) => editMediaList(empty, edits(url)), { edits });
      this.baseline.set(saved.url, saved);
    });
  }
  /** `attempt` is the same when trying again, so that no second list is made. */
  async create(make: (url: string) => MediaListData, attempt?: object): Promise<MediaList> {
    let created: MediaList | undefined;
    await this.enqueue({}, async (repository) => {
      created = await repository.createList(make, { attempt });
      this.baseline.set(created.url, created);
    });
    return created as unknown as MediaList;
  }
  /** Delete a list. Resolves to what puts it back as it was. */
  async remove(url: string): Promise<() => Promise<void>> {
    let restore: (() => Promise<void>) | undefined;
    await this.enqueue({ url, removed: true }, async (repository) => {
      const deleted = await repository.removeList(url).catch((error) => this.learn(url, error));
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
        try {
          const data = editMediaList(list?.data ?? empty, edits(at));
          lists.set(at, { url: at, etag: list?.etag ?? null, data });
        } catch {
          // The list changed under it. Its own save says so, and the others are shown.
        }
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
