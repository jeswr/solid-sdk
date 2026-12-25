// AUTHORED-BY Claude Opus 5.6
import { type MediaList, type MediaRecord, sharedListText } from "@jeswr/solid-media-log";
import { collections } from "../lib/lists";
import { listDigest } from "../lib/shared/address";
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
  audience: (folder: string) => Promise<string | undefined>;
  storageUrl: string;
}
/** The same lists are looked at again after this long, as another device may have shared one. */
const LOOK_AGAIN_MS = 60_000;

/**
 * Which of the person's lists others can open. Every shared folder says itself which list it is
 * of, so there is no record that could differ from it, and each is made to say what its list says.
 */
export class SharingStore {
  private snapshot: SharingSnapshot = {};
  private listeners = new Set<() => void>();
  /** Lists being ended, and those whose dialog is open: nothing else is done to them meanwhile. */
  private ending = new Map<string, Promise<void>>();
  private managed = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private last: { text: string; at: number } | undefined;
  constructor(private readonly options: SharingOptions) {}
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
  follow(all: readonly MediaList[], records: readonly MediaRecord[]): Promise<void> {
    const lists = collections(all);
    if (!lists.length) return Promise.resolve();
    const text = JSON.stringify(
      lists.map((list) => [
        list.url,
        // What a list says matters only once others can read it.
        this.snapshot[list.url] ? sharedListText(this.contents(list, records)) : "",
      ]),
    );
    if (this.last?.text === text && Date.now() - this.last.at < LOOK_AGAIN_MS)
      return Promise.resolve();
    this.last = { text, at: Date.now() };
    return this.inTurn(() => this.look(lists, records)).catch((error: unknown) => {
      this.last = undefined;
      throw error;
    });
  }
  private busy = (list: string) => this.managed.has(list) || this.ending.has(list);
  private async look(lists: readonly MediaList[], records: readonly MediaRecord[]) {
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
          for (const folder of folders) await files.end(folder).catch(() => {});
        continue;
      }
      for (const folder of folders) {
        if (this.busy(list.url)) break;
        await this.check(files, folder, list, records);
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
  ) {
    const { url } = list;
    let behind = false;
    try {
      const described = await files.describe(folder, this.contents(list, records), async () => {
        const data = this.ending.has(url) ? undefined : await files.ownList(url);
        return data && this.contents({ ...list, data }, records);
      });
      if (this.busy(url)) return;
      if (!described) {
        this.show(url, undefined);
        await files.tidy(folder);
        return;
      }
    } catch {
      behind = true;
    }
    if (this.busy(url)) return;
    const before = this.snapshot[url];
    this.show(url, {
      folder,
      audience: before?.audience,
      // It was asked to end, so that is still said, with another try.
      state: before?.state === "stuck" ? "stuck" : "shared",
      ...(behind ? { behind } : {}),
    });
    if (behind) this.last = undefined;
    if (before?.audience === undefined) await this.ask(url, folder);
  }
  /** Rejects nothing: who has access may stay unknown. */
  private async ask(url: string, folder: string): Promise<string | null | undefined> {
    const audience = await this.options.audience(folder).then(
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
    return this.inTurn(async () => {
      this.managed.add(list.url);
      const folder = await this.options
        .files()
        .then((files) => files.prepare(list.url, this.contents(list, records)))
        .catch((error: unknown) => {
          this.managed.delete(list.url);
          throw error;
        });
      const before = this.snapshot[list.url];
      this.show(list.url, {
        folder,
        // Nobody has been chosen yet, as far as this device knows.
        audience: before ? before.audience : null,
        state: "shared",
      });
      return folder;
    });
  }
  /**
   * The person has finished choosing who can open it. When that is nobody, its folder goes.
   * Answers undefined when it can't be told, and then nothing is changed.
   */
  async settle(list: string): Promise<string | null | undefined> {
    this.managed.delete(list);
    const folder = this.snapshot[list]?.folder;
    if (!folder) return null;
    const audience = await this.ask(list, folder);
    if (audience === null) await this.end(list);
    this.last = undefined;
    return audience;
  }
  /** Begins at once, whatever else is being done. Rejects when something of it is left to do. */
  end(list: string): Promise<void> {
    const before = this.snapshot[list];
    const already = this.ending.get(list);
    if (already || !before) return already ?? Promise.resolve();
    this.show(list, { ...before, state: "ending" });
    const work = (async () => {
      try {
        const files = await this.options.files();
        await files.end(before.folder);
        // Two devices may each have made one at the same moment.
        const others = await files.folders().catch(() => undefined);
        for (const folder of others?.get(await listDigest(list)) ?? []) await files.end(folder);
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
