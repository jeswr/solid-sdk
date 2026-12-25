// AUTHORED-BY Claude Opus 5.6
/**
 * Songs kept on this device, with a copy of the library's documents, so that they can be found
 * and played without a connection. One database for each account.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { alive, readBlob } from "../whole-file";

/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const MUSIC_DOWNLOADS_PREFIX = "suite.music.downloads:";
const SONGS = "songs";
const SIZES = "sizes";
const LIBRARY = "library";
const WANTED = "wanted";
const FOLLOWED = "followed";
const STORES = [SONGS, SIZES, LIBRARY];

/** An answer from the pod, as it was. */
interface Page {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}
type Pages = ReadonlyMap<string, Page>;
interface Song {
  readonly bytes: ArrayBuffer;
  readonly type: string;
  /** Its ETag, which tells when the pod has another file at the same address. */
  readonly version: string | undefined;
}
export interface KeptSong {
  readonly file: Blob;
  readonly version?: string | undefined;
}

/**
 * For each list by its identity, the files it has had since it was downloaded. Only others are new:
 * one that a person removed from this device, or that could not be fetched, is not asked for again.
 */
export type Followed = ReadonlyMap<string, ReadonlySet<string>>;

export interface DownloadStore {
  /** The files that are kept, with their size in bytes. */
  sizes(): Promise<ReadonlyMap<string, number>>;
  song(url: string): Promise<KeptSong | undefined>;
  /** False when nothing was kept, because the copies were deleted or there is no place for them. */
  save(url: string, song: KeptSong): Promise<boolean>;
  /** Puts another file in the place of a kept one. A song that is not kept stays that way. */
  replace(url: string, song: KeptSong): Promise<void>;
  remove(urls: readonly string[]): Promise<void>;
  /** Songs still to be downloaded, for when Music is opened again. */
  wanted(): Promise<readonly string[]>;
  want(urls: readonly string[]): Promise<void>;
  /** Playlists and albums whose later songs are downloaded too. */
  followed(): Promise<Followed>;
  follow(lists: Followed): Promise<void>;
  pages(): Promise<Pages | undefined>;
  savePages(pages: Pages): Promise<void>;
  close(): void;
}

export function downloadStore(
  webId: string,
  storageUrl: string,
  /** The copies were deleted: at sign-out, or in Settings. */
  onDeleted: () => void = () => {},
): DownloadStore {
  let connection: Promise<IDBDatabase | undefined> = Promise.resolve(undefined);
  let deleted = false;
  let closed = false;
  const open = (create: boolean) =>
    new Promise<IDBDatabase | undefined>((resolve, reject) => {
      const request = indexedDB.open(
        `${MUSIC_DOWNLOADS_PREFIX}${JSON.stringify([webId, storageUrl])}`,
        1,
      );
      let none = false;
      request.onupgradeneeded = () => {
        if (create) for (const store of STORES) request.result.createObjectStore(store);
        else {
          none = true;
          request.transaction?.abort();
        }
      };
      request.onerror = () => (none ? resolve(undefined) : reject(request.error));
      request.onsuccess = () => {
        const db = request.result;
        // Signing out deletes the database; it must not wait for this page.
        db.onversionchange = () => {
          db.close();
          connection = Promise.resolve(undefined);
          deleted = true;
          onDeleted();
        };
        resolve(db);
      };
    });
  /**
   * All of the work is kept, or none of it. Undefined when there is no database. Only work that
   * keeps something creates one, and never after a deletion, which it would undo; reading goes
   * on, because someone may have downloaded songs again since.
   */
  const run = async <T>(
    mode: "read" | "change" | "create",
    work: (store: (name: string) => IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | undefined> => {
    const create = mode === "create";
    if (closed || (create && deleted) || typeof indexedDB === "undefined") return undefined;
    connection = connection.catch(() => undefined).then((db) => db ?? open(create));
    const db = await connection;
    if (!db || closed) return undefined;
    const transaction = db.transaction(STORES, mode === "read" ? "readonly" : "readwrite");
    const asked = work((name) => transaction.objectStore(name));
    return new Promise<T>((resolve, reject) => {
      transaction.oncomplete = () => resolve(asked.result);
      // A full device ends the transaction after its requests have succeeded.
      transaction.onabort = () => reject(transaction.error);
    });
  };
  const put = (
    store: (name: string) => IDBObjectStore,
    url: string,
    bytes: ArrayBuffer,
    { file, version }: KeptSong,
  ) => {
    store(SIZES).put(file.size, url);
    return store(SONGS).put({ bytes, type: file.type, version } satisfies Song, url);
  };
  return {
    async sizes() {
      const kept = new Map<string, number>();
      await run("read", (store) => {
        const cursor = store(SIZES).openCursor();
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (!at) return;
          kept.set(String(at.key), at.value as number);
          at.continue();
        };
        return cursor;
      });
      return kept;
    },
    async song(url) {
      const song = await run<Song | undefined>("read", (store) => store(SONGS).get(url));
      return song && { file: new Blob([song.bytes], { type: song.type }), version: song.version };
    },
    async save(url, song) {
      const bytes = await song.file.arrayBuffer();
      return (await run("create", (store) => put(store, url, bytes, song))) !== undefined;
    },
    async replace(url, song) {
      const bytes = await song.file.arrayBuffer();
      await run("change", (store) => {
        const there = store(SIZES).getKey(url);
        there.onsuccess = () => {
          if (there.result !== undefined) put(store, url, bytes, song);
        };
        return there;
      });
    },
    async remove(urls) {
      if (!urls.length) return;
      await run("change", (store) => {
        for (const url of urls) store(SIZES).delete(url);
        return urls.map((url) => store(SONGS).delete(url))[0] as IDBRequest<undefined>;
      });
    },
    wanted: async () =>
      (await run<readonly string[] | undefined>("read", (store) => store(LIBRARY).get(WANTED))) ??
      [],
    async want(urls) {
      await run(urls.length ? "create" : "change", (store) =>
        store(LIBRARY).put([...urls], WANTED),
      );
    },
    followed: async () =>
      (await run<Followed | undefined>("read", (store) => store(LIBRARY).get(FOLLOWED))) ??
      new Map(),
    async follow(lists) {
      await run(lists.size ? "create" : "change", (store) => store(LIBRARY).put(lists, FOLLOWED));
    },
    pages: () => run<Pages | undefined>("read", (store) => store(LIBRARY).get(LIBRARY)),
    async savePages(pages) {
      await run("change", (store) => store(LIBRARY).put(pages, LIBRARY));
    },
    close() {
      closed = true;
      void connection.then(
        (db) => db?.close(),
        () => {},
      );
    },
  };
}

interface PodFile {
  readonly fetch: typeof globalThis.fetch;
  readonly storage: string;
  readonly url: string;
}
/** A page that came instead of the song, such as a sign-in form, is not one. */
const isSong = (response: Response) =>
  response.ok && !(response.headers.get("content-type") ?? "").startsWith("text/");
const versionOf = (response: Response) => response.headers.get("etag") ?? undefined;
const strong = (version: string | undefined) => version?.replace(/^W\//u, "");

/** The song from this device, or else from the pod. */
export function keptFirst(
  store: Pick<DownloadStore, "song" | "replace">,
  fetch: typeof globalThis.fetch,
  storage: string,
): typeof globalThis.fetch {
  const checked = new Set<string>();
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    // A copy that can't be read is no reason not to play the song.
    const kept = await store.song(url).catch(() => undefined);
    if (!kept) return fetch(input, init);
    if (kept.version && !checked.has(url)) {
      checked.add(url);
      // Playing does not wait for this, which without a connection could take long.
      void renew(store, { fetch, storage, url }, kept.version).catch(() => checked.delete(url));
    }
    return new Response(kept.file, { headers: { "Content-Type": kept.file.type } });
  };
}
/** Fetches a kept song again if the pod has another file there now, for the next time it plays. */
async function renew(
  store: Pick<DownloadStore, "replace">,
  { fetch, storage, url }: PodFile,
  version: string,
): Promise<void> {
  const { signal } = new AbortController();
  const response = await createPodScopedFetch(storage, { fetch })(url, {
    headers: { "If-None-Match": version },
    signal,
  });
  const now = versionOf(response);
  if (!isSong(response) || !now || strong(now) === strong(version)) {
    await response.body?.cancel();
    return;
  }
  await store.replace(url, { file: await readBlob(response, signal), version: now });
}

/** Fetches a song and keeps it. False when nothing was kept, as for `save`. */
export async function downloadSong(
  store: Pick<DownloadStore, "save">,
  { fetch, storage, url, signal }: PodFile & { readonly signal: AbortSignal },
): Promise<boolean> {
  const response = await alive(createPodScopedFetch(storage, { fetch })(url, { signal }), signal);
  if (!isSong(response)) {
    await response.body?.cancel();
    throw new Error("The pod did not send the song");
  }
  const file = await readBlob(response, signal);
  return store.save(url, { file, version: versionOf(response) });
}

/** One reading of the library: from the pod, and from the copy where the pod can't be reached. */
export interface LibraryReading {
  fetch: typeof globalThis.fetch;
  /** Whether there is no connection: the device says so, or the pod answered nothing at all. */
  offline(): boolean;
  /** Whether any of it came from a copy, which can be older than the library is now. */
  copied(): boolean;
  /** After a complete reading: what the next one can fall back on. */
  keep(): Promise<void>;
}
const HEADERS = ["content-type", "etag", "link", "last-modified"];
export function readLibraryWith(
  store: Pick<DownloadStore, "pages" | "savePages">,
  fetch: typeof globalThis.fetch,
  /** Without downloads there is nothing to play offline, so no copy is made. */
  keeping: boolean,
  /** What the last `keep` saved, which is not written again. */
  last: { signature?: string },
): LibraryReading {
  const read = new Map<string, Page>();
  let copies: Promise<Pages | undefined> | undefined;
  let copied = false;
  let answered = false;
  return {
    async fetch(input, init) {
      const url = input instanceof Request ? input.url : String(input);
      try {
        const response = await fetch(input, init);
        // The phone app keeps every document that it reads, and says when it answers from those.
        if (response.headers.get("x-offline")) {
          copied = true;
          return response;
        }
        answered = true;
        if (keeping && (response.ok || response.status === 404))
          read.set(url, {
            status: response.status,
            headers: HEADERS.flatMap((name) => {
              const value = response.headers.get(name);
              return value === null ? [] : [[name, value] as const];
            }),
            body: await response.clone().text(),
          });
        return response;
      } catch (error) {
        // Only a missing connection: a refusal or a cancelled reading stays what it is.
        if (!(error instanceof TypeError)) throw error;
        copies ??= store.pages().catch(() => undefined);
        const page = (await copies)?.get(url);
        if (!page) throw error;
        copied = true;
        return new Response(page.body, {
          status: page.status,
          headers: page.headers.map(([name, value]): [string, string] => [name, value]),
        });
      }
    },
    offline: () => copied && (!answered || globalThis.navigator?.onLine === false),
    copied: () => copied,
    async keep() {
      if (!keeping || copied) return;
      const signature = JSON.stringify(
        [...read].map(([url, page]) => [url, page.headers, page.body.length]).sort(),
      );
      if (signature === last.signature) return;
      await store.savePages(read);
      last.signature = signature;
    },
  };
}
