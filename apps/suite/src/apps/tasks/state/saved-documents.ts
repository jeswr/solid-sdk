// AUTHORED-BY Claude Opus 5.6
/**
 * This device's copy of the Tasks documents an account has read, one record per document. Local
 * storage holds five million characters for the whole suite: a few years of tasks passed that, so
 * nothing was kept and every change wrote (and failed to write) the whole list again. Changes not
 * yet sent stay in local storage with the replay state (`TasksOffline`); this holds only what the
 * pod has too, so losing it costs a read. It goes at sign-out with the rest (`offline-cache-key`).
 */
const DATABASE = "suite-tasks-documents";
const STORE = "documents";
/** Everything saved for one account and storage, or for every storage of a WebID. */
const rangeOf = (key: string) => IDBKeyRange.bound([key], [key, []]);
const webIdRange = (webId: string) =>
  IDBKeyRange.bound([`${webId}\u0000`], [`${webId}\u0000\uffff`]);

const open = (factory: IDBFactory) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      // Another tab may delete the database, as resetting the demo does.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
const finished = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });

export function browserDatabases(): IDBFactory | undefined {
  try {
    return typeof indexedDB === "undefined" ? undefined : indexedDB;
  } catch {
    return undefined;
  }
}

export class SavedDocuments<T> {
  private database: IDBDatabase | undefined;
  private closed = false;
  constructor(
    private readonly key: string,
    private readonly factory: IDBFactory,
  ) {}
  /** What is saved, by address. Rejects when this browser keeps no databases. */
  async read(): Promise<Map<string, T>> {
    const database = await open(this.factory);
    this.database = database;
    const transaction = database.transaction(STORE);
    const store = transaction.objectStore(STORE);
    const [keys, values] = [store.getAllKeys(rangeOf(this.key)), store.getAll(rangeOf(this.key))];
    await finished(transaction);
    return new Map(
      keys.result.map((key, index) => [(key as [string, string])[1], values.result[index] as T]),
    );
  }
  /**
   * Save or (null) remove documents. The write is queued before this returns, so one made while
   * the account is leaving comes before the sign-out that deletes everything, never after it.
   */
  write(changes: ReadonlyMap<string, T | null>): void {
    if (!this.database || this.closed || !changes.size) return;
    try {
      const store = this.database.transaction(STORE, "readwrite").objectStore(STORE);
      for (const [url, value] of changes)
        if (value === null) store.delete([this.key, url]);
        else store.put(value, [this.key, url]);
    } catch {
      /* The database was closed or is full: the pod still has every document. */
    }
  }
  /** Remove everything and accept nothing more. */
  clear(): void {
    this.closed = true;
    try {
      this.database?.transaction(STORE, "readwrite").objectStore(STORE).delete(rangeOf(this.key));
    } catch {
      /* As in `write`. */
    }
  }
}

/** Remove one account's saved documents: for one `cacheKey`, or for all storages of a WebID. */
export async function forgetSavedDocuments(
  owner: { key: string } | { webId: string },
  factory = browserDatabases(),
): Promise<void> {
  if (!factory) return;
  try {
    // Opening creates the database, which an account that never used Tasks has no need of.
    if (
      typeof factory.databases === "function" &&
      !(await factory.databases()).some(({ name }) => name === DATABASE)
    )
      return;
    const database = await open(factory);
    try {
      const transaction = database.transaction(STORE, "readwrite");
      transaction
        .objectStore(STORE)
        .delete("key" in owner ? rangeOf(owner.key) : webIdRange(owner.webId));
      await finished(transaction);
    } finally {
      database.close();
    }
  } catch {
    /* Blocked or unavailable. */
  }
}
