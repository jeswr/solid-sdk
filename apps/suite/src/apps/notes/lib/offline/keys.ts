// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
/**
 * Device-storage keys of Notes, without dependencies, so the shell can clean up at sign-out
 * without loading Notes.
 */
export const NOTES_SNAPSHOT_PREFIX = "suite.notes.offline.v1\u0000";
export const CAPTURE_QUEUE_PREFIX = "suite.notes.capture-queue.v1\u0000";
/** Moves and label changes made offline to notes already in the pod. */
export const CHANGE_QUEUE_PREFIX = "suite.notes.change-queue.v1\u0000";
/** The database of notes read before (`copies.ts`), named by WebID and storage. */
export const NOTES_COPIES_PREFIX = "suite.notes.copies:";
/** New notes still being written, one per tab. */
export const CAPTURE_DRAFT_PREFIX = "notes-capture-draft";
/** The database of pictures that new notes made offline are waiting to send (`pictures.ts`). */
export const NOTES_PICTURES_PREFIX = "suite.notes.pictures:";
export const picturesName = (webId: string) =>
  `${NOTES_PICTURES_PREFIX}${JSON.stringify([webId, "pictures"])}`;

type KeyStorage = Pick<Storage, "key" | "length" | "removeItem">;
type ReadStorage = Pick<Storage, "key" | "length" | "getItem">;

function deviceStorage<T extends object>(storage?: T): T | Storage | undefined {
  try {
    return storage ?? globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function keysUnder(storage: Pick<Storage, "key" | "length">, prefix: string): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function removeUnder(prefix: string, storage?: KeyStorage): void {
  try {
    const target = deviceStorage(storage);
    if (!target) return;
    for (const key of keysUnder(target, prefix)) target.removeItem(key);
  } catch {
    /* Storage may be blocked or unavailable. */
  }
}

/**
 * What this account did offline that still waits on this device, apart: `notes` it made, and
 * `changes`, the notes already in the pod with waiting moves or label changes. Never throws.
 */
export function countQueuedNotesFor(
  webId: string,
  storage?: KeyStorage,
): { notes: number; changes: number } {
  try {
    const target = deviceStorage(storage);
    if (!target) return { notes: 0, changes: 0 };
    const count = (prefix: string) => keysUnder(target, `${prefix}${webId}\u0000`).length;
    return { notes: count(CAPTURE_QUEUE_PREFIX), changes: count(CHANGE_QUEUE_PREFIX) };
  } catch {
    return { notes: 0, changes: 0 };
  }
}

/**
 * Whether a note of this account that waits here, or is still being written, has a picture that
 * only this device holds. Pass an id to check a particular file before discarding it.
 * True when that can't be told, as the pictures then have to stay.
 */
export function picturesWait(webId: string, storage?: ReadStorage, id?: string): boolean {
  try {
    const target = deviceStorage(storage);
    if (!target) return true;
    const waits = (key: string, list: string, field: string) => {
      try {
        const record = JSON.parse(target.getItem(key) as string);
        return (
          record.webId === webId &&
          !!record[list]?.some((item: Record<string, unknown>) =>
            id === undefined ? typeof item[field] === "string" : item[field] === id,
          )
        );
      } catch {
        return true;
      }
    };
    return (
      keysUnder(target, `${CAPTURE_QUEUE_PREFIX}${webId}\u0000`).some((key) =>
        waits(key, "pictures", "id"),
      ) || keysUnder(target, CAPTURE_DRAFT_PREFIX).some((key) => waits(key, "images", "picture"))
    );
  } catch {
    return true;
  }
}

/**
 * Delete every note and change this account made offline that still waits here, with their
 * pictures. Never throws.
 */
export function discardQueuedCapturesFor(webId: string, storage?: KeyStorage): void {
  try {
    globalThis.indexedDB?.deleteDatabase(picturesName(webId));
  } catch {
    /* The browser keeps no databases. */
  }
  removeUnder(`${CAPTURE_QUEUE_PREFIX}${webId}\u0000`, storage);
  removeUnder(`${CHANGE_QUEUE_PREFIX}${webId}\u0000`, storage);
}
