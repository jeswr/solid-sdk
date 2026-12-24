// AUTHORED-BY Claude Opus 5.6
/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const PHOTO_UPLOADS_PREFIX = "suite.photos.uploads:";
const FILES = "files";
const STARTED = "started";

/** A file that was chosen for upload and is not in the pod yet. */
export interface KeptUpload {
  readonly id: string;
  /** The files chosen in one visit of one tab, which takes them up for as long as it lives. */
  readonly batch: string;
  readonly at: number;
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly stripLocation: boolean;
  /** Upload it although the library has it. */
  readonly anyway?: true;
  /** `stripLocation` changed after a part may have been sent: what is there has to go first. */
  readonly renew?: true;
  /** Missing when this device had no room for a copy: it has to be chosen again. */
  readonly file?: Blob;
}
export interface UploadStore {
  /** What is left, in the order it was chosen, and which of those had been started. */
  all(): Promise<{ kept: KeptUpload[]; started: ReadonlySet<string> }>;
  /** Rejects when it could not be kept, also after this device's copies were deleted. */
  keep(upload: KeptUpload): Promise<void>;
  start(id: string): Promise<void>;
  forget(ids: readonly string[]): Promise<void>;
  close(): void;
}

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * Files on their way to the pod, kept on this device until they are there, so that an upload goes
 * on after the page was closed. Without IndexedDB (some private windows) every call fails.
 */
export function uploadStore(webId: string, storageUrl: string): UploadStore {
  let opening: Promise<IDBDatabase> | undefined;
  let closed = false;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(
        `${PHOTO_UPLOADS_PREFIX}${JSON.stringify([webId, storageUrl])}`,
        1,
      );
      request.onupgradeneeded = () => {
        request.result.createObjectStore(FILES, { keyPath: "id" });
        request.result.createObjectStore(STARTED);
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
  const write = async (work: (transaction: IDBTransaction) => void) => {
    if (closed) return;
    const transaction = (await open()).transaction([FILES, STARTED], "readwrite");
    work(transaction);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    async all() {
      const transaction = (await open()).transaction([FILES, STARTED], "readonly");
      const [kept, started] = await Promise.all([
        settled(transaction.objectStore(FILES).getAll() as IDBRequest<KeptUpload[]>),
        settled(transaction.objectStore(STARTED).getAllKeys()),
      ]);
      return { kept: kept.sort((a, b) => a.at - b.at), started: new Set(started.map(String)) };
    },
    keep: async (upload) => {
      if (closed) throw new Error("The copies on this device were deleted");
      await write((transaction) => transaction.objectStore(FILES).put(upload));
    },
    start: (id) => write((transaction) => transaction.objectStore(STARTED).put(true, id)),
    forget: (ids) =>
      write((transaction) => {
        for (const id of ids) {
          transaction.objectStore(FILES).delete(id);
          transaction.objectStore(STARTED).delete(id);
        }
      }),
    close() {
      closed = true;
      void opening?.then(
        (db) => db.close(),
        () => {},
      );
    },
  };
}
