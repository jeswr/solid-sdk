// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { clearCalendarCachesFor } from "@/apps/calendar/state/offline-cache";
import {
  clearContactsCachesFor,
  countQueuedContactChanges,
} from "@/apps/contacts/state/offline-cache";
import { clearNotesCachesFor, countQueuedNotesFor } from "@/apps/notes/lib/offline/keys";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { clearRecentItems } from "./recent-items";

/**
 * Databases that hold the only copy of their data, not a saved copy of storage. App-local
 * notifications (read and dismissed state, device-only events) live here.
 */
const KEPT_DATABASES = ["suite-notifications-"];

export interface KeptChanges {
  /** Notes made offline. */
  notes: number;
  /** Notes already saved that have offline changes (moves, labels) waiting. */
  noteChanges: number;
  /** Contacts changes made offline. */
  contacts: number;
  /** Chat messages never sent (counted only by the sign-out notice; review M2). */
  chat?: number;
}
/**
 * What the given accounts changed offline that still waits on this device: notes made offline,
 * changes to other notes, and Contacts changes. Clearing saved copies and signing out keep them,
 * so the confirmation and the sign-out notice can say so.
 */
export function countKeptChanges(
  webIds: readonly string[],
  storage?: Pick<Storage, "length" | "key" | "getItem" | "removeItem">,
): KeptChanges {
  const kept: KeptChanges = { notes: 0, noteChanges: 0, contacts: 0 };
  for (const webId of new Set(webIds)) {
    const { notes, changes } = countQueuedNotesFor(webId, storage);
    kept.notes += notes;
    kept.noteChanges += changes;
    kept.contacts += countQueuedContactChanges(webId, storage);
  }
  return kept;
}

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]) =>
  parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join(" and ");
/** What is waiting, as a phrase ("1 note you made offline and changes to 2 notes"), or "". */
export function keptChangesPhrase({ notes, noteChanges, contacts, chat = 0 }: KeptChanges) {
  return listed([
    ...(notes ? [notes === 1 ? "1 note you made offline" : `${notes} notes you made offline`] : []),
    ...(noteChanges
      ? [noteChanges === 1 ? "changes to 1 note" : `changes to ${noteChanges} notes`]
      : []),
    ...(contacts
      ? [contacts === 1 ? "1 change to your contacts" : `${contacts} changes to your contacts`]
      : []),
    ...(chat ? [chat === 1 ? "1 unsent Chat message" : `${chat} unsent Chat messages`] : []),
  ]);
}
/** Whether the phrase takes "is": one note, Contacts change or Chat message, and nothing else. */
export const keptIsSingular = ({ notes, noteChanges, contacts, chat = 0 }: KeptChanges) =>
  noteChanges === 0 && notes + contacts + chat === 1;

/** The confirmation's sentence about kept offline changes, or "" when there are none. */
export function keptChangesMessage(kept: KeptChanges) {
  const phrase = keptChangesPhrase(kept);
  if (!phrase) return "";
  return `${phrase} ${keptIsSingular(kept) ? "is" : "are"} still waiting to be saved and will stay on this device.`;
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
  storage?: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  /** Signed-in accounts whose Tasks, Contacts, Notes and Calendar copies are removed. */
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
      clearCalendarCachesFor(webId, storage);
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
