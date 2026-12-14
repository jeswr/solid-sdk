// AUTHORED-BY Codex GPT-6.1-Sol
import type { NotificationSource, SuiteNotification } from "../lib/notifications-model";

export interface LocalNotificationStore extends NotificationSource {
  add(notification: SuiteNotification): Promise<void>;
  /** Delete every saved notification that `match` selects. Never rejects. */
  remove(match: (notification: SuiteNotification) => boolean): Promise<void>;
}
const stores = new Map<string, LocalNotificationStore>();
/** One store per account also shares invalidation listeners between local producers and the shell. */
export function localNotificationSource(accountId: string): LocalNotificationStore {
  let store = stores.get(accountId);
  if (!store) {
    store = createLocalNotificationStore(accountId);
    stores.set(accountId, store);
  }
  return store;
}
export function addLocalNotification(
  accountId: string,
  notification: SuiteNotification,
): Promise<void> {
  return localNotificationSource(accountId).add(notification);
}
/** Delete an account's saved notifications that `match` selects (sign-out). Never rejects. */
export function removeLocalNotifications(
  accountId: string,
  match: (notification: SuiteNotification) => boolean,
): Promise<void> {
  return localNotificationSource(accountId).remove(match);
}
export function createLocalNotificationStore(
  accountId: string,
  factory: IDBFactory | undefined = globalThis.indexedDB,
): LocalNotificationStore {
  const memory = new Map<string, SuiteNotification>();
  const listeners = new Set<() => void>();
  let unavailable = !factory;
  let database: Promise<IDBDatabase> | undefined;
  const name = `suite-notifications-${accountId}`;
  const open = () => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (!factory) throw new Error("Notification storage is unavailable");
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("events", { keyPath: "id" });
      request.onsuccess = () => {
        const db = request.result;
        // Let "Clear saved copies" (or an upgrade) proceed: close and reopen lazily.
        db.onversionchange = () => {
          db.close();
          database = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Notification storage is busy"));
    });
    return database;
  };
  /**
   * Forget the connection so the next use opens a fresh one, closing it first: a connection
   * left open until garbage collection would block a later deleteDatabase ("Clear saved
   * copies") that its versionchange handler does not reach.
   */
  const drop = async () => {
    const previous = database;
    database = undefined;
    await previous?.then(
      (db) => db.close(),
      () => {},
    );
  };
  const read = async () => {
    if (unavailable) return;
    try {
      const db = await open();
      const events = await new Promise<SuiteNotification[]>((resolve, reject) => {
        const transaction = db.transaction("events", "readonly");
        const request = transaction.objectStore("events").getAll();
        transaction.oncomplete = () => resolve(request.result as SuiteNotification[]);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      for (const event of events) memory.set(event.id, event);
    } catch {
      unavailable = true;
    }
  };
  // Serialize mutations so a read of an old IDB record cannot undo a pending local write.
  let queue: Promise<void> = Promise.resolve();
  /** Strict mutations (explicit user undo) report storage failures and roll memory back. */
  const mutate = (change: () => SuiteNotification[], strict?: { revert(): void }) => {
    const operation = queue.then(async () => {
      if (strict && factory && unavailable) {
        // A retry gets a fresh attempt instead of inheriting an earlier failure.
        unavailable = false;
        await drop();
      }
      await read();
      if (strict && factory && unavailable) throw new Error("Notification storage is unavailable");
      const changed = change();
      if (!unavailable) {
        try {
          const db = await open();
          await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction("events", "readwrite");
            for (const item of changed) transaction.objectStore("events").put(item);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
          });
        } catch (error) {
          if (strict) {
            strict.revert();
            await drop();
            throw error;
          }
          unavailable = true;
        }
      }
      for (const listener of listeners) listener();
    });
    queue = operation.catch(() => {});
    return operation;
  };
  const setRead = (ids: string[], read: boolean, strict = false) => {
    const previous: SuiteNotification[] = [];
    return mutate(
      () => {
        const changed: SuiteNotification[] = [];
        for (const id of ids) {
          const item = memory.get(id);
          if (item && item.read !== read) {
            previous.push(item);
            const next = { ...item, read };
            memory.set(id, next);
            changed.push(next);
          }
        }
        return changed;
      },
      strict
        ? {
            revert() {
              for (const item of previous) memory.set(item.id, item);
            },
          }
        : undefined,
    );
  };
  return {
    id: `local:${accountId}`,
    list(signal) {
      const operation = queue.then(async () => {
        signal.throwIfAborted();
        await read();
        signal.throwIfAborted();
        return structuredClone([...memory.values()]);
      });
      queue = operation.then(
        () => {},
        () => {},
      );
      return operation;
    },
    add: (notification) =>
      mutate(() => {
        const copy = structuredClone(notification);
        // A producer re-announcing the same event (the legacy warning on every session start)
        // must not turn an event the person already read back into an unread one.
        if (memory.get(copy.id)?.read) copy.read = true;
        memory.set(copy.id, copy);
        return [copy];
      }),
    remove(match) {
      const operation = queue.then(async () => {
        // A privacy deletion (sign-out) gets a fresh attempt instead of inheriting an earlier
        // failure, which would leave the rows on disk.
        if (factory && unavailable) {
          unavailable = false;
          await drop();
        }
        // Never create an account's database just to find it empty: where the browser lists its
        // databases, one that is not there holds nothing to delete. Without the list, open it.
        const stored =
          !factory ||
          database !== undefined ||
          (await factory.databases?.().then(
            (all) => all.some((entry) => entry.name === name),
            () => true,
          )) !== false;
        if (stored) await read();
        const ids = [...memory.values()].filter(match).map((item) => item.id);
        if (!ids.length) return;
        for (const id of ids) memory.delete(id);
        if (stored && !unavailable) {
          try {
            const db = await open();
            await new Promise<void>((resolve, reject) => {
              const transaction = db.transaction("events", "readwrite");
              for (const id of ids) transaction.objectStore("events").delete(id);
              transaction.oncomplete = () => resolve();
              transaction.onerror = () => reject(transaction.error);
              transaction.onabort = () => reject(transaction.error);
            });
          } catch {
            unavailable = true;
          }
        }
        for (const listener of listeners) listener();
      });
      queue = operation.catch(() => {});
      return queue;
    },
    markRead: (ids) => setRead(ids, true),
    markUnread: (ids) => setRead(ids, false, true),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
