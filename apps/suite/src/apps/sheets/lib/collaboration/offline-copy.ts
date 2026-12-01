// AUTHORED-BY Claude Fable 5.2
import type { OpenedWorkbook } from "../contract";

/**
 * The last workbook this browser opened or saved, kept in IndexedDB so it can be shown
 * read-only without a connection. Like the collaborative mirror beside it, each copy is a
 * database scoped to the signed-in WebID and the workbook URL, and is removed when the
 * workbook is deleted. Every operation is best effort: storage that is missing, denied or
 * full never fails opening or saving.
 */
export function offlineCopyName(webId: string, workbook: string) {
  return `suite.sheets.offline:${JSON.stringify([webId, workbook])}`;
}

export interface OfflineCopy {
  /** Always view only: edits need the pod's current revision. */
  readonly workbook: OpenedWorkbook;
  /** When this copy was stored on this device. */
  readonly saved: Date;
}

const STORE = "copy";
const KEY = "workbook";

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function database(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return settled(request);
}

/** Store `workbook` as this account's offline copy. Resolves false when it could not be kept. */
export async function saveOfflineCopy(
  webId: string,
  workbook: OpenedWorkbook,
  now = new Date(),
): Promise<boolean> {
  try {
    const db = await database(offlineCopyName(webId, workbook.container));
    try {
      const { container, metadata, snapshot, version } = workbook;
      await settled(
        db
          .transaction(STORE, "readwrite")
          .objectStore(STORE)
          .put({ format: 1, container, metadata, snapshot, version, saved: now }, KEY),
      );
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/** This account's offline copy of `container`, or undefined when there is none to show. */
export async function loadOfflineCopy(
  webId: string,
  container: string,
): Promise<OfflineCopy | undefined> {
  try {
    const name = offlineCopyName(webId, container);
    const db = await database(name);
    let record: Record<string, unknown> | undefined;
    try {
      record = await settled(db.transaction(STORE).objectStore(STORE).get(KEY));
    } finally {
      db.close();
    }
    if (
      record?.format !== 1 ||
      record.container !== container ||
      !(record.saved instanceof Date) ||
      typeof record.snapshot !== "object" ||
      record.snapshot === null
    ) {
      // Looking for a copy must not leave an empty or unreadable database behind.
      await settled(indexedDB.deleteDatabase(name));
      return undefined;
    }
    const { metadata, snapshot, version } = record as unknown as OpenedWorkbook;
    return {
      workbook: { readOnly: true, container, metadata, snapshot, version },
      saved: record.saved,
    };
  } catch {
    return undefined;
  }
}

export async function clearOfflineCopy(webId: string, container: string): Promise<void> {
  try {
    await settled(indexedDB.deleteDatabase(offlineCopyName(webId, container)));
  } catch {
    // Storage denial must not turn a successful pod deletion into a failure.
  }
}
