// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { loadPersistedLocalState as loadWhole } from "@jeswr/y-solid/local";
import type { IndexeddbPersistence } from "y-indexeddb";
import { applyUpdate, type Doc } from "yjs";

export { hasUnconfirmedLocalState } from "@jeswr/y-solid/local";

/** The last update taken from each open copy, and the document that took it. */
const taken = new WeakMap<IDBDatabase, { doc: Doc; key: IDBValidKey }>();

/**
 * Take in what this device's copy holds, including what other tabs wrote. The keys only ever
 * grow, also when a tab folds the copy into one update, so each is applied once: reading the
 * whole copy several times for each save made a long document stop answering.
 */
export async function loadPersistedLocalState(doc: Doc, mirror: IndexeddbPersistence) {
  const database = mirror.db ?? (await mirror._db);
  if (!database) return loadWhole(doc, mirror);
  const before = taken.get(database);
  const from = before?.doc === doc ? before.key : undefined;
  const { updates, last } = await new Promise<{ updates: Uint8Array[]; last?: IDBValidKey }>(
    (resolve, reject) => {
      const transaction = database.transaction("updates", "readonly");
      const store = transaction.objectStore("updates");
      const range = from === undefined ? undefined : IDBKeyRange.lowerBound(from, true);
      const values = store.getAll(range);
      const keys = store.getAllKeys(range);
      transaction.oncomplete = () =>
        resolve({ updates: values.result, last: keys.result.at(-1) as IDBValidKey });
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    },
  );
  let changed = false;
  const onUpdate = () => {
    changed = true;
  };
  doc.on("update", onUpdate);
  try {
    doc.transact(() => {
      for (const update of updates) applyUpdate(doc, update, mirror);
    }, mirror);
  } finally {
    doc.off("update", onUpdate);
  }
  if (last !== undefined) taken.set(database, { doc, key: last });
  return changed;
}
