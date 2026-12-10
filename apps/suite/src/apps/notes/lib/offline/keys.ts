// AUTHORED-BY Claude Opus 5.5
/**
 * Device-storage keys of Notes, without dependencies, so the shell can clean up at sign-out
 * without loading Notes.
 */
export const NOTES_SNAPSHOT_PREFIX = "suite.notes.offline.v1\u0000";
export const CAPTURE_QUEUE_PREFIX = "suite.notes.capture-queue.v1\u0000";
/** Moves and label changes made offline to notes already in the pod. */
export const CHANGE_QUEUE_PREFIX = "suite.notes.change-queue.v1\u0000";

type KeyStorage = Pick<Storage, "key" | "length" | "removeItem">;

function deviceStorage(storage?: KeyStorage): KeyStorage | undefined {
  try {
    return storage ?? globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function keysUnder(storage: KeyStorage, prefix: string): string[] {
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
 * Remove one account's device copies of its notes, whichever pod they were read from. The shell
 * calls this when the last account with this WebID signs out. Never throws.
 */
export function clearNotesCachesFor(webId: string, storage?: KeyStorage): void {
  removeUnder(`${NOTES_SNAPSHOT_PREFIX}${webId}\u0000`, storage);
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
 * How many notes this account made or changed offline that still wait on this device: new
 * notes, and notes with waiting moves or label changes. Never throws.
 */
export function countQueuedCapturesFor(webId: string, storage?: KeyStorage): number {
  const { notes, changes } = countQueuedNotesFor(webId, storage);
  return notes + changes;
}

/** Delete every note and change this account made offline that still waits here. Never throws. */
export function discardQueuedCapturesFor(webId: string, storage?: KeyStorage): void {
  removeUnder(`${CAPTURE_QUEUE_PREFIX}${webId}\u0000`, storage);
  removeUnder(`${CHANGE_QUEUE_PREFIX}${webId}\u0000`, storage);
}
