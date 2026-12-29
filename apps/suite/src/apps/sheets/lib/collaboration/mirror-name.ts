// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
const PREFIX = "suite.sheets.workbook:";

/** The database that holds one account's copy of one workbook on this device. */
export function workbookMirrorName(webId: string, workbook: string, instanceId?: string) {
  return `${PREFIX}${JSON.stringify(instanceId === undefined ? [webId, workbook] : [webId, workbook, instanceId])}`;
}

/** A pointer in a local registry only identifies an instance of that workbook. */
export function workbookInstances(webId: string, workbook: string) {
  return (name: string) => {
    try {
      const id: unknown = JSON.parse(name.slice(PREFIX.length))[2];
      return (
        typeof id === "string" && id.length > 0 && name === workbookMirrorName(webId, workbook, id)
      );
    } catch {
      return false;
    }
  };
}

const notes = new Set([
  "activeMirror",
  "retiredMirrors",
  "retainedMirrors",
  "retiredBase",
  "confirmed",
  "pending",
]);
/** Treat any store or key we don't know as potentially unsent work. */
export async function knownWorkbookStores(database: IDBDatabase): Promise<boolean> {
  const stores = database.objectStoreNames;
  if (stores.length !== 2 || !stores.contains("updates") || !stores.contains("custom"))
    return false;
  return new Promise<boolean>((resolve, reject) => {
    const tx = database.transaction(["updates", "custom"], "readonly");
    const keys = tx.objectStore("updates").getAllKeys();
    const names = tx.objectStore("custom").getAllKeys();
    tx.oncomplete = () =>
      resolve(
        keys.result.every((key) => Number.isSafeInteger(key) && Number(key) > 0) &&
          names.result.every((key) => typeof key === "string" && notes.has(key)) &&
          // A save to the superseded log cannot confirm an edit to the old copy.
          !(names.result.includes("retiredBase") && names.result.includes("confirmed")),
      );
    tx.onabort = () => reject(tx.error);
  });
}
