// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { countQueuedContactChanges } from "@/apps/contacts/state/offline-cache";
import { countQueuedNotesFor } from "@/apps/notes/lib/offline/keys";
import { KEPT_DATABASES, settleCopies, type UnsavedCopies } from "@/lib/session/device-databases";
import { clearCopiedKeys, countUnsavedKeys } from "@/lib/session/device-storage";
import { forgetPendingPages } from "../sync/service-worker";
import { clearRecentItems } from "./recent-items-storage";

export interface KeptChanges {
  /** Notes made offline. */
  notes: number;
  /** Notes already saved that have offline changes (moves, labels) waiting. */
  noteChanges: number;
  /** Contacts changes made offline. */
  contacts: number;
  /** Chat messages never sent (counted only by the sign-out notice; review M2). */
  chat?: number;
  /** Notes, or edits to notes, typed and not saved. */
  noteDrafts?: number;
  signatures?: number;
  /** Whiteboards, Slides presentations and Publish pages with edits only this device has. */
  boards?: number;
  presentations?: number;
  pages?: number;
  /** Forms with answers written here and not sent. */
  formAnswers?: number;
  /** Changes to the Recipes shopping list not sent. */
  shopping?: number;
  /** Health readings and doses the person chose to keep until reconnected. */
  health?: number;
  /** Changes to trips not sent. */
  trips?: number;
  /** New places still to be sent to their owner's pod. */
  places?: number;
  /** Calendar changes not sent. */
  calendar?: number;
  /** Deletions confirmed in Home and not carried out. */
  deletions?: number;
  /** Docs documents whose copy here may hold edits the pod lacks. */
  documents?: number;
  /** The same for Sheets workbooks. */
  spreadsheets?: number;
  /** Photos and videos chosen for upload that are not in the pod. */
  photos?: number;
  /** Other changes in the offline queue. */
  queued?: number;
}
/**
 * What the given accounts changed that still waits in this browser's storage: notes made offline,
 * changes to other notes, Contacts changes, and what `device-storage.ts` counts. Documents and
 * the offline queue are databases, which `keptCopies` adds. Clearing saved copies and signing out keep them,
 * so the confirmation and the sign-out notice can say so.
 */
export function countKeptChanges(
  webIds: readonly string[],
  storage?: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">,
): KeptChanges {
  const kept: KeptChanges = { notes: 0, noteChanges: 0, contacts: 0 };
  for (const webId of new Set(webIds)) {
    const { notes, changes } = countQueuedNotesFor(webId, storage);
    kept.notes += notes;
    kept.noteChanges += changes;
    kept.contacts += countQueuedContactChanges(webId, storage);
  }
  const { contacts = 0, ...more } = countUnsavedKeys(webIds, storage);
  return { ...kept, ...more, contacts: kept.contacts + contacts };
}
/** The databases' part of what is kept; kinds with none are left out. */
export const keptCopies = ({ documents, spreadsheets, queued, photos }: UnsavedCopies) => ({
  ...(documents ? { documents } : {}),
  ...(spreadsheets ? { spreadsheets } : {}),
  ...(queued ? { queued } : {}),
  ...(photos ? { photos } : {}),
});

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]) =>
  parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join(" and ");
const counted = (count: number | undefined, one: string, many: string) =>
  count ? [count === 1 ? `1 ${one}` : `${count} ${many}`] : [];
/** What is waiting, as a phrase ("1 note you made offline and changes to 2 notes"), or "". */
export function keptChangesPhrase(kept: KeptChanges) {
  const { noteChanges } = kept;
  return listed([
    ...counted(kept.notes, "note you made offline", "notes you made offline"),
    ...(noteChanges
      ? [noteChanges === 1 ? "changes to 1 note" : `changes to ${noteChanges} notes`]
      : []),
    ...counted(kept.noteDrafts, "unsaved note", "unsaved notes"),
    ...counted(kept.signatures, "unsaved mail signature", "unsaved mail signatures"),
    ...counted(kept.boards, "whiteboard with unsaved changes", "whiteboards with unsaved changes"),
    ...counted(
      kept.presentations,
      "presentation with unsaved changes",
      "presentations with unsaved changes",
    ),
    ...counted(
      kept.pages,
      "Publish page with unsaved changes",
      "Publish pages with unsaved changes",
    ),
    ...counted(kept.formAnswers, "form with unsent answers", "forms with unsent answers"),
    ...counted(kept.shopping, "change to your shopping list", "changes to your shopping list"),
    ...counted(kept.health, "unsent Health entry", "unsent Health entries"),
    ...counted(kept.places, "place to add", "places to add"),
    ...counted(kept.trips, "change to your trips", "changes to your trips"),
    ...counted(kept.contacts, "change to your contacts", "changes to your contacts"),
    ...counted(kept.calendar, "change to your calendar", "changes to your calendar"),
    ...counted(
      kept.documents,
      "document with edits that may not be saved",
      "documents with edits that may not be saved",
    ),
    ...counted(
      kept.spreadsheets,
      "spreadsheet with edits that may not be saved",
      "spreadsheets with edits that may not be saved",
    ),
    ...counted(kept.photos, "photo not uploaded yet", "photos not uploaded yet"),
    ...counted(kept.deletions, "deletion", "deletions"),
    ...counted(kept.queued, "other change", "other changes"),
    ...counted(kept.chat, "unsent Chat message", "unsent Chat messages"),
  ]);
}
/** Whether the phrase takes "is": one thing, which is not "changes to 1 note". */
export const keptIsSingular = ({ noteChanges, ...kept }: KeptChanges) =>
  noteChanges === 0 && Object.values(kept).reduce((sum, count) => sum + count, 0) === 1;

/** The confirmation's sentence about kept offline changes, or "" when there are none. */
export function keptChangesMessage(kept: KeptChanges) {
  const phrase = keptChangesPhrase(kept);
  if (!phrase) return "";
  return `${phrase} ${keptIsSingular(kept) ? "is" : "are"} still waiting to be saved and will stay on this device.`;
}

/**
 * Delete only disposable suite copies. Account sessions, the demo's original data, unsent changes
 * (the outbox, notes made offline, photos still to upload, documents whose edits may not be saved) and Tasks' record of reminders already shown stay intact.
 */
export async function clearSavedCopies({
  cacheStorage,
  databaseFactory,
  storage,
  webIds = [],
  blockedTimeoutMs = 5000,
}: {
  cacheStorage?: Pick<CacheStorage, "keys" | "delete">;
  databaseFactory?: Pick<IDBFactory, "databases" | "deleteDatabase"> &
    Partial<Pick<IDBFactory, "open">>;
  storage?: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  /** Signed-in accounts whose Tasks, Contacts, Notes, Calendar and Wallet copies are removed. */
  webIds?: readonly string[];
  /** "blocked" only means another connection must close first; give it this long. */
  blockedTimeoutMs?: number;
}): Promise<void> {
  if (storage) {
    clearRecentItems(storage);
    // Tasks' record of reminders already shown is no copy: without it they would show again.
    clearCopiedKeys(webIds, storage);
  }
  if (cacheStorage) {
    await forgetPendingPages();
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
        if (
          !name?.startsWith("suite-") ||
          Object.keys(KEPT_DATABASES).some((prefix) => name.startsWith(prefix))
        )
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
    // Docs and Sheets keep whole documents. One with edits its pod may lack stays, as the
    // confirmation says; the rest are copies.
    const { failed } = await settleCopies(undefined, {
      remove: true,
      queues: false,
      // Without `open` nothing can be read, so every document counts as unsaved.
      factory: databaseFactory as IDBFactory | undefined,
    });
    if (failed) throw new Error("Close other Solid Suite tabs and try again.");
  }
}
