// AUTHORED-BY Claude Opus 5.6
import type { StoredAlbum } from "./albums";
import type { LibraryPhoto } from "./library";
import type { TrashedPhoto } from "./trash";

/** One document of the library as it was read. */
export interface KnownDocument {
  /** What the folder said about the document just before it was read. */
  readonly stamp: string;
  readonly photos: readonly LibraryPhoto[];
}
/**
 * The library's documents that were read before. A document that its folder still describes in the
 * same way is not read again, so that a large library needs one request instead of thousands.
 */
export type KnownLibrary = Map<string, KnownDocument>;

/** A folder tells time in whole seconds, by the pod's clock. */
const SETTLED_MS = 10_000;
/**
 * What says that a document is unchanged: when it was last changed, and its size. Nothing for one
 * that has only just changed, because it could change again within the same second.
 */
export function stampOf(
  entry: { readonly modified?: Date | undefined; readonly size?: number | undefined },
  now: number,
): string | undefined {
  const at = entry.modified?.getTime();
  if (at === undefined || Number.isNaN(at) || now - at < SETTLED_MS) return undefined;
  return `${at}:${entry.size ?? ""}`;
}

/** What Photos last showed, kept on this device: the next visit starts from it. */
export interface LibraryCopy {
  readonly photos: readonly LibraryPhoto[];
  readonly albums: readonly StoredAlbum[];
  readonly trash: readonly TrashedPhoto[];
  readonly favourites: readonly string[];
  readonly known: ReadonlyMap<string, KnownDocument>;
}
/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const PHOTO_LIBRARY_PREFIX = "suite.photos.library:";
const COPY = "copy";

export interface LibraryCopyStore {
  read(): Promise<LibraryCopy | undefined>;
  save(copy: LibraryCopy): Promise<void>;
  /** Deletes the copy, e.g. because the person keeps nothing for offline use. */
  clear(): Promise<void>;
  close(): void;
}
/** One copy for each account. It is never needed: without IndexedDB, the pod is read as before. */
export function libraryCopyStore(webId: string, storageUrl: string): LibraryCopyStore {
  let opening: Promise<IDBDatabase> | undefined;
  let closed = false;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(
        `${PHOTO_LIBRARY_PREFIX}${JSON.stringify([webId, storageUrl])}`,
        1,
      );
      request.onupgradeneeded = () => {
        request.result.createObjectStore(COPY);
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
  const request = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | undefined> => {
    if (closed) return undefined;
    const db = await open();
    // Closed by a sign-out meanwhile: nothing may be written any more.
    if (closed) return undefined;
    const asked = work(db.transaction(COPY, mode).objectStore(COPY));
    return new Promise<T>((resolve, reject) => {
      asked.onsuccess = () => resolve(asked.result);
      asked.onerror = () => reject(asked.error);
    });
  };
  return {
    read: () =>
      request("readonly", (store) => store.get(COPY) as IDBRequest<LibraryCopy | undefined>),
    save: async (copy) => {
      await request("readwrite", (store) => store.put(copy, COPY));
    },
    clear: async () => {
      await request("readwrite", (store) => store.delete(COPY));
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
