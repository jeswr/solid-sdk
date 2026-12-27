// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type MediaList, type MediaRecord, sharedListText } from "@jeswr/solid-media-log";
import { collections } from "../lib/lists";
import { type Choice, chosenList } from "../lib/shared/access";
import { listDigest } from "../lib/shared/address";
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
  constructor(private readonly options: SharingOptions) {
    const { webId = "", storageUrl } = options;
    this.unfinished = closingHere(webId, storageUrl);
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
  ): Promise<void> {
    const lists = collections(all);
    if (!lists.length && !checkEmpty) return Promise.resolve();
    const text = JSON.stringify(
      lists.map((list) => [
        list.url,
        // What a list says matters only once others can read it.
        this.snapshot[list.url] ? sharedListText(this.contents(list, records)) : "",
      ]),
    );
    const refresh = !this.last || Date.now() - this.last.at >= LOOK_AGAIN_MS;
    if (this.last?.text === text && !refresh) return Promise.resolve();
    this.last = { text, at: Date.now() };
    return this.inTurn(() => this.look(lists, records, refresh)).catch((error: unknown) => {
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
    if (!files.canShare) return;
    const found = await files.folders();
    const byDigest = new Map(
      await Promise.all(lists.map(async (list) => [await listDigest(list.url), list] as const)),
    );
    const shared = new Set<string>();
    for (const [digest, folders] of found) {
      const list = byDigest.get(digest);
      // Its list was deleted, perhaps on another device, so nobody else should read it either.
      if (!list) {
        if (!(await files.isOwned(digest)))
          for (const folder of folders)
            await files.end(folder).catch(() => {
              this.last = undefined;
            });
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
    if (current?.state === "stuck" || this.unfinished.load().has(folder)) {
      if (current?.state !== "stuck")
        this.show(url, { folder, audience: undefined, state: "stuck" });
      return;
    }
    let behind = false;
    try {
      const described = await files.describe(folder, this.contents(list, records), async () => {
        const data = this.ending.has(url) ? undefined : await files.ownList(url);
        return data && this.contents({ ...list, data }, records);
      });
      if (this.busy(url) || current !== this.snapshot[url]) return;
      if (!described) {
        this.show(url, undefined);
        await files.tidy(folder);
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
    const audience = await this.options.audience(folder, choice).then(
      (text) => text ?? null,
      () => undefined,
    );
    const now = this.snapshot[url];
    if (now?.folder === folder && now.state === "shared") this.show(url, { ...now, audience });
    return audience;
  }
  /** The folder to give people access to, which only the owner can open unless it was shared. */
  async prepare(list: MediaList, records: readonly MediaRecord[]): Promise<string> {
    await this.ending.get(list.url)?.catch(() => {});
    if (this.snapshot[list.url]?.state === "stuck") await this.end(list.url);
    return this.inTurn(async () => {
      this.managed.set(list.url, { list, records });
      const folder = await this.options
        .files()
        .then(async (files) => {
          const current = chosenList(list, await files.ownList(list.url));
          const pending = this.unfinished.load();
          if (pending.size) {
            const folders = (await files.folders()).get(await listDigest(list.url)) ?? [];
            if (folders.some((item) => pending.has(item)))
              throw new TypeError("Finish closing this list before sharing it again.");
          }
          return files.prepare(list.url, this.contents({ ...list, data: current }, records));
        })
        .catch((error: unknown) => {
          this.managed.delete(list.url);
          throw error;
        });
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
      const folder = (await files.folders()).get(await listDigest(list))?.[0];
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
    this.managed.delete(list);
    const folder = this.snapshot[list]?.folder;
    if (!folder) return null;
    const audience = await this.ask(list, folder, choice);
    if (audience === null && this.snapshot[list]?.folder === folder) await this.end(list);
    this.last = undefined;
    return audience;
  }
  /** Begins at once, whatever else is being done. Rejects when something of it is left to do. */
  end(list: string): Promise<void> {
    const before = this.snapshot[list];
    const already = this.ending.get(list);
    if (already || !before) return already ?? Promise.resolve();
    this.unfinished.save(new Set([before.folder]));
    this.show(list, { ...before, state: "ending" });
    const work = (async () => {
      try {
        const files = await this.options.files();
        const closing = new Map<string, Promise<void>>();
        const failed: unknown[] = [];
        const close = (folder: string) => {
          if (closing.has(folder)) return;
          const one = new Set([folder]);
          this.unfinished.save(one);
          closing.set(
            folder,
            files.end(folder).then(
              () => {
                this.unfinished.remove?.(one);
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
        const others = await files
          .folders()
          .catch(() => files.folders())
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
