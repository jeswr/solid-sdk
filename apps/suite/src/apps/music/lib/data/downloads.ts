// AUTHORED-BY Claude Opus 5.6
/**
 * Songs kept on this device, with a copy of the library's documents, so that they can be found
 * and played without a connection. One database for each account.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";

/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const MUSIC_DOWNLOADS_PREFIX = "suite.music.downloads:";
const SONGS = "songs";
const SIZES = "sizes";
const LIBRARY = "library";
const WANTED = "wanted";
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
}

export interface DownloadStore {
  /** The files that are kept, with their size in bytes. */
  sizes(): Promise<ReadonlyMap<string, number>>;
  song(url: string): Promise<Blob | undefined>;
  /** False when the account signed out meanwhile, so that nothing was kept. */
  save(url: string, file: Blob): Promise<boolean>;
  remove(urls: readonly string[]): Promise<void>;
  /** Songs still to be downloaded, for when Music is opened again. */
  wanted(): Promise<readonly string[]>;
  want(urls: readonly string[]): Promise<void>;
  pages(): Promise<Pages | undefined>;
  savePages(pages: Pages): Promise<void>;
  close(): void;
}

export function downloadStore(webId: string, storageUrl: string): DownloadStore {
  let opening: Promise<IDBDatabase> | undefined;
  let closed = false;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(
        `${MUSIC_DOWNLOADS_PREFIX}${JSON.stringify([webId, storageUrl])}`,
        1,
      );
      request.onupgradeneeded = () => {
        for (const store of STORES) request.result.createObjectStore(store);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        // Signing out deletes the database; it must not wait for this page.
        db.onversionchange = () => {
          closed = true;
          db.close();
        };
        resolve(db);
      };
    });
    return opening;
  };
  /** All of the work is kept, or none of it. Undefined once the account has signed out. */
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: (name: string) => IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | undefined> => {
    if (closed || typeof indexedDB === "undefined") return undefined;
    const db = await open();
    if (closed) return undefined;
    const transaction = db.transaction(STORES, mode);
    const asked = work((name) => transaction.objectStore(name));
    return new Promise<T>((resolve, reject) => {
      transaction.oncomplete = () => resolve(asked.result);
      // A full device ends the transaction after its requests have succeeded.
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    async sizes() {
      const kept = new Map<string, number>();
      await run("readonly", (store) => {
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
      const song = await run<Song | undefined>("readonly", (store) => store(SONGS).get(url));
      return song && new Blob([song.bytes], { type: song.type });
    },
    async save(url, file) {
      const song: Song = { bytes: await file.arrayBuffer(), type: file.type };
      const saved = await run("readwrite", (store) => {
        store(SIZES).put(file.size, url);
        return store(SONGS).put(song, url);
      });
      return saved !== undefined;
    },
    async remove(urls) {
      if (!urls.length) return;
      await run("readwrite", (store) => {
        for (const url of urls) store(SIZES).delete(url);
        return urls.map((url) => store(SONGS).delete(url))[0] as IDBRequest<undefined>;
      });
    },
    wanted: async () =>
      (await run<readonly string[] | undefined>("readonly", (store) =>
        store(LIBRARY).get(WANTED),
      )) ?? [],
    async want(urls) {
      await run("readwrite", (store) => store(LIBRARY).put([...urls], WANTED));
    },
    pages: () => run<Pages | undefined>("readonly", (store) => store(LIBRARY).get(LIBRARY)),
    async savePages(pages) {
      await run("readwrite", (store) => store(LIBRARY).put(pages, LIBRARY));
    },
    close() {
      closed = true;
      void opening?.then(
        (db) => db.close(),
        () => {},
      );
    },
  };
}

/** The song from this device, or else from the pod. */
export function keptFirst(
  store: Pick<DownloadStore, "song">,
  fetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    // A copy that can't be read is no reason not to play the song.
    const kept = await store.song(url).catch(() => undefined);
    return kept
      ? new Response(kept, { headers: { "Content-Type": kept.type } })
      : fetch(input, init);
  };
}

/** Fetches a song and keeps it. False when the account signed out meanwhile. */
export async function downloadSong(
  store: Pick<DownloadStore, "save">,
  {
    fetch,
    storage,
    url,
    signal,
  }: {
    fetch: typeof globalThis.fetch;
    storage: string;
    url: string;
    signal: AbortSignal;
  },
): Promise<boolean> {
  const response = await createPodScopedFetch(storage, { fetch })(url, { signal });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || type.startsWith("text/")) {
    await response.body?.cancel();
    throw new Error("The pod did not send the song");
  }
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  return store.save(url, new Blob([bytes], { type }));
}

/** One reading of the library: from the pod, and from the copy where the pod can't be reached. */
export interface LibraryReading {
  fetch: typeof globalThis.fetch;
  /** Whether any of it came from a copy. */
  offline(): boolean;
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
  let offline = false;
  return {
    async fetch(input, init) {
      const url = input instanceof Request ? input.url : String(input);
      try {
        const response = await fetch(input, init);
        // The phone app keeps every document that it reads, and says when it answers from those.
        if (response.headers.get("x-offline")) offline = true;
        else if (keeping && (response.ok || response.status === 404))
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
        offline = true;
        return new Response(page.body, {
          status: page.status,
          headers: page.headers.map(([name, value]): [string, string] => [name, value]),
        });
      }
    },
    offline: () => offline,
    async keep() {
      if (!keeping || offline) return;
      const signature = JSON.stringify(
        [...read].map(([url, page]) => [url, page.headers, page.body.length]).sort(),
      );
      if (signature === last.signature) return;
      await store.savePages(read);
      last.signature = signature;
    },
  };
}
