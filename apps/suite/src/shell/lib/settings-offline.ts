// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  clearContactsCachesFor,
  countQueuedContactChanges,
} from "@/apps/contacts/state/offline-cache";
import { clearNotesCachesFor, countQueuedCapturesFor } from "@/apps/notes/lib/offline/keys";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { clearRecentItems } from "./recent-items";

/**
 * Databases that hold the only copy of their data, not a saved copy of storage. App-local
 * notifications (read and dismissed state, device-only events) live here.
 */
const KEPT_DATABASES = ["suite-notifications-"];

/**
 * What the given accounts changed offline that still waits on this device: notes made offline
 * and Contacts changes. Clearing saved copies keeps them, so the confirmation can say so.
 */
export function countKeptChanges(
  webIds: readonly string[],
  storage?: Pick<Storage, "length" | "key" | "getItem" | "removeItem">,
): { notes: number; contacts: number } {
  let notes = 0;
  let contacts = 0;
  for (const webId of new Set(webIds)) {
    notes += countQueuedCapturesFor(webId, storage);
    contacts += countQueuedContactChanges(webId, storage);
  }
  return { notes, contacts };
}

/** The confirmation's sentence about kept offline changes, or "" when there are none. */
export function keptChangesMessage({ notes, contacts }: { notes: number; contacts: number }) {
  const parts = [
    ...(notes ? [notes === 1 ? "1 note you made offline" : `${notes} notes you made offline`] : []),
    ...(contacts
      ? [contacts === 1 ? "1 change to your contacts" : `${contacts} changes to your contacts`]
      : []),
  ];
  if (!parts.length) return "";
  const one = notes + contacts === 1;
  return `${parts.join(" and ")} ${one ? "is" : "are"} still waiting to be saved and will stay on this device.`;
}

/**
 * Delete only disposable suite copies. Account sessions, the demo's original data, unsent changes
 * (the outbox and notes made offline) and Tasks' record of reminders already shown stay intact.
 */
export async function clearSavedCopies({
  cacheStorage,
  databaseFactory,
  storage,
  webIds = [],
  blockedTimeoutMs = 5000,
}: {
  cacheStorage?: Pick<CacheStorage, "keys" | "delete">;
  databaseFactory?: Pick<IDBFactory, "databases" | "deleteDatabase">;
  storage?: Pick<Storage, "length" | "key" | "removeItem">;
  /** Signed-in accounts whose Tasks, Contacts and Notes copies are removed from `storage`. */
  webIds?: readonly string[];
  /** "blocked" only means another connection must close first; give it this long. */
  blockedTimeoutMs?: number;
}): Promise<void> {
  if (storage) {
    clearRecentItems(storage);
    for (const webId of new Set(webIds)) {
      // No fired-reminder stores: forgetting them would show reminders a second time.
      await clearTasksCachesFor(webId, storage, {});
      clearContactsCachesFor(webId, storage);
      clearNotesCachesFor(webId, storage);
    }
  }
  if (cacheStorage) {
    const names = await cacheStorage.keys();
    await Promise.all(
      names.filter((name) => name.startsWith("suite-")).map((name) => cacheStorage.delete(name)),
    );
  }
  if (databaseFactory) {
    if (!databaseFactory.databases) throw new Error("This browser can't list saved databases.");
    const databases = await databaseFactory.databases();
    await Promise.all(
      databases.map(async ({ name }) => {
        if (!name?.startsWith("suite-") || KEPT_DATABASES.some((prefix) => name.startsWith(prefix)))
          return;
        await new Promise<void>((resolve, reject) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const request = databaseFactory.deleteDatabase(name);
          request.onsuccess = () => {
            clearTimeout(timer);
            resolve();
          };
          request.onerror = () => {
            clearTimeout(timer);
            reject(new Error("Couldn't clear saved copies."));
          };
          // Open connections get a versionchange event and close; only fail if one doesn't.
          request.onblocked = () => {
            timer ??= setTimeout(
              () => reject(new Error("Close other Solid Suite tabs and try again.")),
              blockedTimeoutMs,
            );
          };
        });
      }),
    );
  }
}
