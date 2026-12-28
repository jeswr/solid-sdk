// AUTHORED-BY Claude Opus 5.6
/**
 * Which playlists and albums are shared, and which folder each one has: `music/sharing.json`, among
 * Music's other private settings. Of two devices that change it at once, both changes stay.
 */
import { createPodScopedFetch, readBoundedText } from "@jeswr/guarded-fetch";
import { musicRoot, requireEtag } from "../data/library";
import { ShownError } from "../errors";
import { MusicWriteError } from "../model";
import { sharedListPod } from "./address";

export interface SharedLink {
  /** The name of the folder, which says nothing about the list. */
  readonly folder: string;
  /** Mixed into every name that the shared folder uses for something in the library. */
  readonly key: string;
  /** Its folder exists and was the owner's alone before anything went in. */
  readonly ready?: boolean;
  /** Someone has been given access, so the folder is kept the same as the list. */
  readonly active?: boolean;
  /** The person stopped the copying. Songs that leave the list still leave the folder. */
  readonly paused?: boolean;
  /** Sharing is ending: the folder is being deleted, and is never filled again. */
  readonly ending?: boolean;
  /**
   * Copies that are leaving the folder, written down before its description stops naming them.
   * Whoever looks at the folder next deletes those that nothing names.
   */
  readonly leaving?: readonly string[];
}
export type SharedLists = Readonly<Record<string, SharedLink>>;
/** Another person's shared list that was opened here. */
export interface OpenedList {
  readonly url: string;
  readonly name: string;
  readonly by?: string;
}
export interface Sharing {
  readonly lists: SharedLists;
  readonly opened: readonly OpenedList[];
}
export const NOTHING_SHARED: Sharing = { lists: {}, opened: [] };

const VERSION = 1;
const MAX_BYTES = 512 * 1024;
const MAX_OPENED = 200;
const ATTEMPTS = 6;
type File = Record<string, unknown>;
const isRecord = (value: unknown): value is File =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLink = (value: unknown): value is SharedLink =>
  isRecord(value) &&
  typeof value.folder === "string" &&
  /^[A-Za-z0-9-]{16,64}$/u.test(value.folder) &&
  typeof value.key === "string" &&
  value.key.length >= 16;
const sizeOf = (body: string) => new TextEncoder().encode(body).byteLength;
/** Undefined when nothing has to leave the folder, whatever else was written there. */
const leavingOf = ({ leaving }: SharedLink): readonly string[] | undefined => {
  const names = Array.isArray(leaving) ? leaving.filter((name) => typeof name === "string") : [];
  return names.length ? names : undefined;
};
const isOpened = (value: unknown): value is OpenedList =>
  isRecord(value) &&
  typeof value.url === "string" &&
  sharedListPod(value.url) !== undefined &&
  typeof value.name === "string" &&
  (value.by === undefined || typeof value.by === "string");

function read(file: File): Sharing {
  const lists = isRecord(file.lists) ? file.lists : {};
  return {
    lists: Object.fromEntries(
      Object.entries(lists)
        .filter((entry): entry is [string, SharedLink] => isLink(entry[1]))
        .map(([id, { leaving: _, ...link }]) => {
          const leaving = leavingOf((lists as Record<string, SharedLink>)[id] as SharedLink);
          return [id, leaving ? { ...link, leaving } : link];
        }),
    ),
    opened: Array.isArray(file.opened) ? file.opened.filter(isOpened) : [],
  };
}

export type SharingStore = ReturnType<typeof sharingStore>;
export function sharingStore(fetch: typeof globalThis.fetch, storage: string) {
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const url = new URL("sharing.json", musicRoot(storage)).href;
  async function open(): Promise<{ file: File; etag: string | null }> {
    const response = await scoped(url, { cache: "no-cache" });
    if (response.status === 404) return { file: {}, etag: null };
    if (!response.ok) throw new MusicWriteError(response.status, response.headers.get("etag"));
    const file: unknown = JSON.parse(await readBoundedText(response, MAX_BYTES));
    if (!isRecord(file)) throw new Error("Unreadable sharing settings");
    if (file.version !== VERSION)
      throw new ShownError(
        "Your shared lists were last saved by a newer version of Music. Reload this page to change them.",
      );
    return { file, etag: requireEtag(response.headers.get("etag")) };
  }
  /** Changes the file as it is now, again if it has just changed. `change` may leave it as it is. */
  async function update(change: (now: Sharing) => Partial<Sharing> | undefined): Promise<Sharing> {
    for (let attempt = 1; ; attempt++) {
      const { file, etag } = await open();
      const now = read(file);
      const next = change(now);
      if (!next) return now;
      let body = JSON.stringify({ ...file, version: VERSION, ...next });
      // The names of leaving copies only help to find them sooner. The folders matter more.
      if (sizeOf(body) > MAX_BYTES)
        body = JSON.stringify({ ...file, version: VERSION, ...next }, (key, value) =>
          key === "leaving" ? undefined : value,
        );
      if (sizeOf(body) > MAX_BYTES)
        throw new ShownError("There are too many shared lists. Stop sharing one of them first.");
      const response = await scoped(url, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(etag === null ? { "If-None-Match": "*" } : { "If-Match": etag }),
        },
        body,
      });
      if (response.ok) return { ...now, ...next };
      if (response.status !== 412 || attempt === ATTEMPTS)
        throw new MusicWriteError(response.status, response.headers.get("etag"));
    }
  }
  /** Changes one list's entry. `undefined` from `change` leaves it; `null` takes it out. */
  async function change(
    id: string,
    next: (link: SharedLink | undefined) => SharedLink | null | undefined,
  ): Promise<SharedLink | undefined> {
    const { lists } = await update(({ lists }) => {
      const link = next(lists[id]);
      if (link === undefined) return undefined;
      const { [id]: _former, ...others } = lists;
      return { lists: link ? { ...others, [id]: link } : others };
    });
    return lists[id];
  }
  return {
    load: async (): Promise<Sharing> => read((await open()).file),
    change,
    /** Changes several entries in one write. `undefined` leaves them all as they are. */
    changeAll: async (next: (lists: SharedLists) => SharedLists | undefined) => {
      const { lists } = await update(({ lists }) => {
        const changed = next(lists);
        return changed && { lists: changed };
      });
      return lists;
    },
    /** Remember a list of someone else's, the latest first, or its new name. */
    remember: (list: OpenedList) =>
      update(({ opened }) =>
        opened.some(({ url, name, by }) => url === list.url && name === list.name && by === list.by)
          ? undefined
          : {
              opened: [list, ...opened.filter(({ url }) => url !== list.url)].slice(0, MAX_OPENED),
            },
      ),
    forget: (list: string) =>
      update(({ opened }) =>
        opened.some(({ url }) => url === list)
          ? { opened: opened.filter(({ url }) => url !== list) }
          : undefined,
      ),
  };
}
