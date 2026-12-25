// AUTHORED-BY Claude Opus 5.6
/**
 * The notes this account has read, kept on this device under the version its folder listed, so
 * that opening Notes again reads the folders and only the notes that changed. The pod stays the
 * truth: a copy is used only while the folder still lists that version, and every save names the
 * version it replaces. `NOTES_COPIES_PREFIX` is on the shell's list of per-account databases,
 * which sign-out deletes.
 */
import type { StoredNote } from "../model/store";
import { NOTES_COPIES_PREFIX } from "./keys";

export interface NoteCopy {
  readonly url: string;
  /** What the folder said about the note when it was read. */
  readonly stamp: string;
  readonly note: StoredNote;
}
export interface NoteCopies {
  /** Everything kept, or nothing when this browser keeps nothing. Never rejects. */
  load(): Promise<readonly NoteCopy[]>;
  /** Failures are ignored, as the pod has the notes. */
  save(changed: readonly NoteCopy[], removed: readonly string[]): void;
  /** Write what was held back until copies were wanted. */
  flush(): void;
  /** Delete the copies, because the person turned them off. */
  drop(): void;
}

const STORE = "notes";

export const copiesName = (webId: string, podRoot: string) =>
  `${NOTES_COPIES_PREFIX}${JSON.stringify([webId, podRoot])}`;

/**
 * A database with one store of records named by `keyPath`. `null` when it is not there and
 * `create` is false.
 */
export function openStore(
  name: string,
  create: boolean,
  store: string,
  keyPath: string,
): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    let missing = false;
    request.onupgradeneeded = () => {
      if (create) request.result.createObjectStore(store, { keyPath });
      else {
        missing = true;
        request.transaction?.abort();
      }
    };
    request.onsuccess = () => {
      // Sign-out, in this tab or another, must not wait for this one.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = (event) => {
      event.preventDefault();
      if (missing) resolve(null);
      else reject(request.error);
    };
  });
}

export function createNoteCopies(
  webId: string,
  podRoot: string,
  /** Whether copies may be written now: the account's settings decide, once they have loaded. */
  wanted: () => boolean = () => true,
): NoteCopies {
  const name = copiesName(webId, podRoot);
  let work: Promise<unknown> = Promise.resolve();
  const next = <T>(run: () => Promise<T>, otherwise: T): Promise<T> => {
    const done = work.then(run).catch(() => otherwise);
    work = done;
    return done;
  };
  const use = async <T>(create: boolean, run: (db: IDBDatabase) => Promise<T>) => {
    const db = await openStore(name, create, STORE, "url");
    if (!db) return undefined;
    try {
      return await run(db);
    } finally {
      db.close();
    }
  };
  /** What to write next: a copy, or undefined to remove the one kept. */
  const waiting = new Map<string, NoteCopy | undefined>();
  const flush = () => {
    if (!wanted() || !waiting.size) return;
    const batch = [...waiting];
    waiting.clear();
    void next(async () => {
      // The account may have signed out, or turned copies off, while this waited its turn.
      if (!wanted()) return;
      await use(
        true,
        (db) =>
          new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(STORE, "readwrite");
            const store = transaction.objectStore(STORE);
            for (const [url, copy] of batch) {
              if (copy) store.put(copy);
              else store.delete(url);
            }
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error);
          }),
      );
    }, undefined);
  };
  return {
    load: () =>
      next(
        async () =>
          (await use(
            false,
            (db) =>
              new Promise<NoteCopy[]>((resolve, reject) => {
                const request = db.transaction(STORE).objectStore(STORE).getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              }),
          )) ?? [],
        [] as readonly NoteCopy[],
      ),
    save(changed, removed) {
      for (const copy of changed) waiting.set(copy.url, copy);
      for (const url of removed) waiting.set(url, undefined);
      flush();
    },
    flush,
    drop() {
      waiting.clear();
      void next(
        () =>
          new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = request.onerror = request.onblocked = () => resolve();
          }),
        undefined,
      );
    },
  };
}
