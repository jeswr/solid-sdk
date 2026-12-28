// AUTHORED-BY Claude Opus 5.6
/**
 * The last listing of each folder, kept on this device so that Drive can be looked around, sorted
 * and searched by name without a connection (sst-9qcn). Only what a row shows is kept: never a
 * file's contents, nor the version a write would depend on, so nothing here can be written with.
 *
 * It follows the rules of the suite's other saved copies (`@/lib/offline/read-cache`): it stands
 * in only while the device is known to be offline, a folder that is gone or refused is forgotten at
 * once, Settings > Offline turns it off, and signing out removes it (`lib/session/device-storage`).
 */
import { z } from "zod";
import { type DriveClient, DriveError, type DriveItem } from "../lib/client/client";
import { driveListingsKey } from "./listings-key";

/** The most kept, in characters: some thousands of files, beside the other apps' copies. */
export const MAX_LISTINGS_CHARS = 600_000;
const WRITE_AFTER_MS = 1_000;

const row = z.object({
  url: z.string(),
  name: z.string(),
  kind: z.enum(["folder", "file"]),
  workbook: z.literal(true).optional(),
  contentType: z.string().optional(),
  size: z.number().optional(),
  modified: z.number().optional(),
});
const folder = z.object({
  url: z.string(),
  /** When it was read. */
  at: z.number(),
  /** Whether the person opened it; the others were only read to measure Drive. */
  opened: z.boolean(),
  rows: z.array(row),
});
const copy = z.object({ root: z.string().optional(), folders: z.array(folder) });
type Folder = z.infer<typeof folder>;

type Scope = { webId: string; storageUrl: string; active?: () => boolean };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** No answer came, and the device says it is offline. An answer, even a refusal, is the truth. */
export const isUnreachable = (error: unknown): boolean =>
  globalThis.navigator?.onLine === false && !(error instanceof DriveError && error.status > 0);

export class SavedListings {
  private readonly key: string;
  private folders: Map<string, Folder> | undefined;
  private rootUrl: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly times = new WeakMap<readonly DriveItem[], Date>();
  /** `null` until the person's settings are known: read and remember, but write nothing yet. */
  private enabled: boolean | null;
  private closed = false;

  constructor(
    private readonly scope: Scope,
    private readonly storage: Store | undefined,
    enabled: boolean | null = true,
  ) {
    this.key = driveListingsKey(scope.webId, scope.storageUrl);
    this.enabled = enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.write();
      return;
    }
    clearTimeout(this.timer);
    this.folders = new Map();
    this.rootUrl = undefined;
    try {
      this.storage?.removeItem(this.key);
    } catch {
      // Blocked storage holds nothing.
    }
  }

  private load(): Map<string, Folder> {
    if (this.folders) return this.folders;
    this.folders = new Map();
    try {
      const saved = copy.parse(JSON.parse(this.storage?.getItem(this.key) ?? "null"));
      this.rootUrl = saved.root;
      for (const entry of saved.folders) this.folders.set(entry.url, entry);
    } catch {
      // No copy, or one that can't be read, is the same as none.
    }
    return this.folders;
  }

  /** The Drive folder, as it was last resolved. */
  get root(): string | undefined {
    this.load();
    return this.enabled === false ? undefined : this.rootUrl;
  }
  set root(url: string | undefined) {
    this.load();
    if (this.rootUrl === url || this.enabled === false) return;
    this.rootUrl = url;
    this.schedule();
  }

  /** When this listing was read, if it came from the device. */
  savedAt(items: readonly DriveItem[]): Date | undefined {
    return this.times.get(items);
  }

  private keep(url: string, items: readonly DriveItem[], opened: boolean): void {
    const folders = this.load();
    // A folder that was deleted, moved or renamed is not asked for again at its old address.
    const there = new Set(items.map((item) => item.url));
    for (const key of [...folders.keys()])
      if (key !== url && key.startsWith(url)) {
        const step = key.slice(0, key.indexOf("/", url.length) + 1);
        if (!there.has(step)) folders.delete(key);
      }
    folders.set(url, {
      url,
      at: Date.now(),
      opened: opened || folders.get(url)?.opened === true,
      rows: items.map(({ url, name, kind, workbook, contentType, size, modified }) => ({
        url,
        name,
        kind,
        ...(workbook ? { workbook } : {}),
        ...(contentType !== undefined ? { contentType } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(modified ? { modified: modified.getTime() } : {}),
      })),
    });
    this.schedule();
  }

  /** The folder can't be read any more, nor then what was in it. */
  private forget(url: string): void {
    const folders = this.load();
    let changed = false;
    for (const key of [...folders.keys()]) if (key.startsWith(url)) changed = folders.delete(key);
    if (changed) this.schedule();
  }

  private saved(url: string): DriveItem[] | undefined {
    const entry = this.enabled === false ? undefined : this.load().get(url);
    if (!entry) return undefined;
    const items = entry.rows.map(
      ({ modified, ...item }) =>
        ({
          ...item,
          ...(modified === undefined ? {} : { modified: new Date(modified) }),
        }) as DriveItem,
    );
    this.times.set(items, new Date(entry.at));
    return items;
  }

  /** One item, as the listing of its folder had it. */
  find(url: string): DriveItem | undefined {
    return this.saved(new URL(url.endsWith("/") ? ".." : ".", url).href)?.find(
      (item) => item.url === url,
    );
  }

  /**
   * A client whose listings are kept, and come from the device while there is no connection. It is
   * for showing folders: pass the client itself to anything that changes one.
   */
  reading(client: DriveClient, { opened = false } = {}): DriveClient {
    if (this === NONE) return client;
    return {
      ...client,
      list: async (url, options) => {
        const own = url.startsWith(this.scope.storageUrl);
        try {
          const items = await client.list(url, options);
          if (own && this.enabled !== false) this.keep(url, items, opened);
          return items;
        } catch (error) {
          if (!own || options?.signal?.aborted) throw error;
          if (error instanceof DriveError && [401, 403, 404, 410].includes(error.status))
            this.forget(url);
          const saved = isUnreachable(error) ? this.saved(url) : undefined;
          if (!saved) throw error;
          return saved;
        }
      },
    };
  }

  private schedule(): void {
    if (this.timer !== undefined || this.closed) return;
    // Measuring Drive lists every folder: they are written together.
    this.timer = setTimeout(() => this.write(), WRITE_AFTER_MS);
  }

  /** Write what is waiting now. */
  flush(): void {
    if (this.timer !== undefined) this.write();
  }

  private write(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.closed || !this.enabled || !this.folders || this.scope.active?.() === false) return;
    // What the person opened last matters most, and what doesn't fit is left out.
    const folders = [...this.folders.values()].sort(
      (a, b) => Number(b.opened) - Number(a.opened) || b.at - a.at,
    );
    let room = MAX_LISTINGS_CHARS;
    const kept = folders.filter((entry) => {
      const { length } = JSON.stringify(entry);
      if (length > room) return false;
      room -= length;
      return true;
    });
    try {
      this.storage?.setItem(
        this.key,
        JSON.stringify({ ...(this.rootUrl ? { root: this.rootUrl } : {}), folders: kept }),
      );
    } catch {
      // No room on the device: the listings are only a convenience.
      try {
        this.storage?.removeItem(this.key);
      } catch {
        // Blocked storage holds nothing.
      }
    }
  }

  /** The account is about to be signed out: nothing may be written after this. */
  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }
}

const kept = new WeakMap<DriveClient, SavedListings>();
/** Listings read with an account's own client are kept; with any other, such as one that reads
 * another person's folder, they are not. */
export function keepListings(client: DriveClient, listings: SavedListings): void {
  kept.set(client, listings);
}
const NONE = new SavedListings({ webId: "", storageUrl: "" }, undefined, false);
export const listingsOf = (client: DriveClient): SavedListings => kept.get(client) ?? NONE;
