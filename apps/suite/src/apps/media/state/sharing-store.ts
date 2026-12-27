// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type MediaList, type MediaRecord, sharedListText } from "@jeswr/solid-media-log";
import { mapConcurrent } from "@/lib/parallel";
import { collections } from "../lib/lists";
import { type Choice, chosenList } from "../lib/shared/access";
import { digestIn, listDigest } from "../lib/shared/address";
import { closingHere, InactiveFolder } from "../lib/shared/binding";
import { contentsOf } from "../lib/shared/contents";
import { type SharedFiles, UnfinishedEndingError } from "../lib/shared/files";

export interface SharedListState {
  /** Where others open it. */
  folder: string;
  /** "Shared with 2 people"; null for nobody, undefined while that isn't known. */
  audience: string | null | undefined;
  /** `stuck`: it was asked to end, and could not completely. */
  state: "shared" | "ending" | "stuck";
  /** Of a `stuck` one: nobody else can read it any more, but the pod still holds something of it. */
  closed?: boolean;
  /** The last change to the list could not be passed on. */
  behind?: boolean;
}
export type SharingSnapshot = Readonly<Record<string, SharedListState>>;
export interface SharingOptions {
  files: () => Promise<SharedFiles>;
  /** Who else can open a folder, or undefined for nobody. Rejects when that can't be told. */
  audience: (folder: string, choice?: Choice) => Promise<string | undefined>;
  storageUrl: string;
  webId?: string;
}
/** The same lists are looked at again after this long, as another device may have shared one. */
const LOOK_AGAIN_MS = 60_000;

/**
 * Which lists others can open. A request to stop takes precedence over passing on new changes.
 * Keep it on this device as well, in case the pod refuses all three ways of closing a list.
 */
export class SharingStore {
  private snapshot: SharingSnapshot = {};
  private listeners = new Set<() => void>();
  /** Lists being ended, and those whose dialog is open: nothing else is done to them meanwhile. */
  private ending = new Map<string, Promise<void>>();
  private managed = new Map<string, Choice>();
  private queue: Promise<unknown> = Promise.resolve();
  private last: { text: string; at: number } | undefined;
  private readonly unfinished;
  /** Remember every failed copy, including when this browser refuses storage. */
  private readonly closing = new Set<string>();
  constructor(private readonly options: SharingOptions) {
    const { webId = "", storageUrl } = options;
    this.unfinished = closingHere(webId, storageUrl);
  }
  private pending() {
    return new Set([...this.closing, ...this.unfinished.load()]);
  }
  private remember(folder: string) {
    this.closing.add(folder);
    this.unfinished.save(new Set([folder]));
  }
  private forget(folder: string) {
    this.closing.delete(folder);
    this.unfinished.remove?.(new Set([folder]));
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  private show(list: string, state: SharedListState | undefined) {
    const { [list]: _, ...others } = this.snapshot;
    this.snapshot = state ? { ...others, [list]: state } : others;
    for (const listener of this.listeners) listener();
  }
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }
  private contents = (list: MediaList, records: readonly MediaRecord[]) =>
    contentsOf(list.data, records, this.options.storageUrl);

  /** Passes changes on. The lists and the shelf must have been read in full, and be saved. */
  follow(
    all: readonly MediaList[],
    records: readonly MediaRecord[],
    checkEmpty = false,
  ): Promise<boolean> {
    const lists = collections(all);
    if (!lists.length && !checkEmpty) return Promise.resolve(true);
    // The previous lookup can discover a live link. Compare only once it has
    // finished or a change queued during discovery can look like a duplicate.
    return this.inTurn(async () => {
      const text = JSON.stringify(
        lists.map((list) => [
          list.url,
          this.snapshot[list.url] ? sharedListText(this.contents(list, records)) : "",
        ]),
      );
      const refresh = !this.last || Date.now() - this.last.at >= LOOK_AGAIN_MS;
      if (this.last?.text === text && !refresh) return true;
      this.last = { text, at: Date.now() };
      return this.look(lists, records, refresh);
    }).catch((error: unknown) => {
      this.last = undefined;
      throw error;
    });
  }
  private busy = (list: string) => this.managed.has(list) || this.ending.has(list);
  private async look(
    lists: readonly MediaList[],
    records: readonly MediaRecord[],
    refresh: boolean,
  ) {
    const files = await this.options.files();
    if (!files.canShare) return true;
    const byDigest = new Map(
      await mapConcurrent(lists, async (list) => [await listDigest(list.url), list] as const),
    );
    const pending = this.pending();
    const known = [...Object.values(this.snapshot).map(({ folder }) => folder), ...pending];
    const found = await files.folders([
      ...byDigest.keys(),
      ...known.map(digestIn).filter((digest): digest is string => !!digest),
    ]);
    // A failed ending still needs the exact address, even after a different
    // folder has been selected or the pod stopped listing the old one.
    for (const folder of pending) {
      const digest = digestIn(folder);
      if (!digest) continue;
      const copies = found.get(digest) ?? [];
      if (!copies.includes(folder)) found.set(digest, [...copies, folder]);
    }
    let complete = true;
    const shared = new Set<string>();
    for (const [digest, folders] of found) {
      const list = byDigest.get(digest);
      // Its list was deleted, perhaps on another device, so nobody else should read it either.
      if (!list) {
        if (!(await files.isOwned(digest)))
          for (const folder of folders) {
            this.remember(folder);
            try {
              await files.end(folder);
              this.forget(folder);
            } catch {
              // The list no longer has a page of its own to warn the owner.
              complete = false;
              this.last = undefined;
            }
          }
        continue;
      }
      for (const folder of folders) {
        if (this.busy(list.url)) break;
        await this.check(files, folder, list, records, refresh);
      }
      shared.add(list.url);
    }
    // Ended on another device.
    for (const list of Object.keys(this.snapshot))
      if (!shared.has(list) && !this.busy(list)) this.show(list, undefined);
    return complete;
  }
  private async check(
    files: SharedFiles,
    folder: string,
    list: MediaList,
    records: readonly MediaRecord[],
    refresh: boolean,
  ) {
    const { url } = list;
    const current = this.snapshot[url];
    if (current?.state === "stuck" || this.pending().has(folder)) {
      if (current?.state !== "stuck")
        this.show(url, { folder, audience: undefined, state: "stuck" });
      return;
    }
    let behind = false;
    let deleted = false;
    try {
      const described = await files.describe(folder, this.contents(list, records), async () => {
        if (this.ending.has(url)) return undefined;
        const data = await files.ownList(url);
        deleted = data === undefined;
        return data && this.contents({ ...list, data }, records);
      });
      if (this.busy(url) || current !== this.snapshot[url]) return;
      if (!described) {
        if (deleted) {
          // The description is still readable. Removing an empty folder
          // would leave a live link with no page to end its sharing.
          this.show(url, { folder, state: "shared", audience: undefined });
          await this.end(url);
          return;
        }
        const gone = await files.tidy(folder);
        if (this.busy(url) || current !== this.snapshot[url]) return;
        if (!gone) this.remember(folder);
        this.show(url, gone ? undefined : { folder, audience: undefined, state: "stuck" });
        return;
      }
    } catch (error) {
      if (this.busy(url) || current !== this.snapshot[url]) return;
      if (error instanceof InactiveFolder) {
        this.show(url, { folder, audience: undefined, state: "stuck" });
        return;
      }
      behind = true;
    }
    const before = current?.folder === folder ? current : undefined;
    this.show(url, {
      folder,
      audience: before?.audience,
      state: "shared",
      ...(behind ? { behind } : {}),
    });
    if (behind) this.last = undefined;
    if (before?.audience === undefined || refresh) await this.ask(url, folder, { list, records });
  }
  /** Rejects nothing: who has access may stay unknown. */
  private async ask(
    url: string,
    folder: string,
    choice?: Choice,
  ): Promise<string | null | undefined> {
    const before = this.snapshot[url];
    const audience = await this.options.audience(folder, choice).then(
      (text) => text ?? null,
      () => undefined,
    );
    const now = this.snapshot[url];
    if (now === before && now?.folder === folder && now.state === "shared")
      this.show(url, { ...now, audience });
    return audience;
  }
  /** The folder to give people access to, which only the owner can open unless it was shared. */
  async prepare(list: MediaList, records: readonly MediaRecord[]): Promise<string> {
    await this.ending.get(list.url)?.catch(() => {});
    if (this.snapshot[list.url]?.state === "stuck") await this.end(list.url);
    return this.inTurn(async () => {
      const choice = { list, records };
      this.managed.set(list.url, choice);
      const folder = await this.options
        .files()
        .then(async (files) => {
          const latest = async () => {
            const data = chosenList(list, await files.ownList(list.url));
            return this.contents({ ...list, data }, records);
          };
          const current = await latest();
          const pending = this.pending();
          if (pending.size) {
            const digest = await listDigest(list.url);
            if ([...pending].some((folder) => digestIn(folder) === digest))
              throw new TypeError("Finish closing this list before sharing it again.");
          }
          return files.prepare(list.url, current, latest);
        })
        .catch((error: unknown) => {
          this.managed.delete(list.url);
          throw error;
        });
      if (this.managed.get(list.url) !== choice) throw new InactiveFolder();
      const before = this.snapshot[list.url];
      this.show(list.url, {
        folder,
        // Nobody has been chosen yet, as far as this device knows.
        audience: before?.folder === folder ? before.audience : null,
        state: "shared",
      });
      return folder;
    });
  }
  /** Before deleting a list, check the pod even if background discovery hasn't run here yet. */
  checkBeforeDelete(list: string): Promise<boolean> {
    return this.inTurn(async () => {
      if (this.busy(list)) throw new Error("Access is still changing");
      const files = await this.options.files();
      const digest = await listDigest(list);
      const folder =
        (await files.folders(digest)).get(digest)?.[0] ??
        [...this.pending()].find((item) => digestIn(item) === digest);
      if (!folder) return false;
      if (this.snapshot[list]?.folder !== folder)
        this.show(list, { folder, audience: undefined, state: "shared" });
      return true;
    });
  }
  /**
   * The person has finished choosing who can open it. When that is nobody, its folder goes.
   * Answers undefined when it can't be told, and then nothing is changed.
   */
  async settle(list: string): Promise<string | null | undefined> {
    const choice = this.managed.get(list);
    const folder = this.snapshot[list]?.folder;
    if (!folder) return null;
    const audience = await this.ask(list, folder, choice);
    // A newer dialog now owns the decision. Its audience may have changed.
    if (this.managed.get(list) !== choice) return audience;
    this.managed.delete(list);
    if (audience === null && this.snapshot[list]?.folder === folder) await this.end(list);
    this.last = undefined;
    return audience;
  }
  /** Begins at once, whatever else is being done. Rejects when something of it is left to do. */
  end(list: string): Promise<void> {
    const before = this.snapshot[list];
    const already = this.ending.get(list);
    if (already || !before) return already ?? Promise.resolve();
    this.managed.delete(list);
    this.remember(before.folder);
    this.show(list, { ...before, state: "ending" });
    const work = (async () => {
      try {
        const files = await this.options.files();
        const closing = new Map<string, Promise<void>>();
        const failed: unknown[] = [];
        const close = (folder: string) => {
          if (closing.has(folder)) return;
          this.remember(folder);
          closing.set(
            folder,
            files.end(folder).then(
              () => {
                this.forget(folder);
              },
              (error: unknown) => {
                failed.push(error);
              },
            ),
          );
        };
        close(before.folder);
        // Close all the copies, even when one of them or the first listing is refused.
        const digest = await listDigest(list);
        for (const folder of this.pending()) if (digestIn(folder) === digest) close(folder);
        const others = await files
          .folders(digest)
          .catch(() => files.folders(digest))
          .catch(() => undefined);
        for (const folder of others?.get(digest) ?? []) close(folder);
        await Promise.all(closing.values());
        if (!others) throw new Error("Couldn't check for other copies.");
        if (failed.length)
          throw new UnfinishedEndingError(
            failed[0],
            failed.every((error) => error instanceof UnfinishedEndingError && error.closed),
          );
        this.show(list, undefined);
      } catch (error) {
        const closed = error instanceof UnfinishedEndingError && error.closed;
        this.show(list, { ...before, state: "stuck", closed });
        throw error;
      } finally {
        this.ending.delete(list);
        this.last = undefined;
      }
    })();
    this.ending.set(list, work);
    return work;
  }
}
