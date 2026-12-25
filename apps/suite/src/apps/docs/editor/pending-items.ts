// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/pod-session";
import { openStore } from "../../notes/lib/offline/copies";

/** A file name and even the document URL can be reused. Both account and instance must match. */
export type Account = Pick<PodSession, "webId" | "storageUrl">;
export type PendingDocument = Account & { url: string; instanceId: string };
export function pendingDocument(
  session: Partial<Account>,
  stored?: { url: string; data?: { instanceId?: string | undefined } } | undefined,
): PendingDocument | undefined {
  const { webId, storageUrl } = session;
  const instanceId = stored?.data?.instanceId;
  return webId && storageUrl && stored && instanceId
    ? { webId, storageUrl, url: stored.url, instanceId }
    : undefined;
}

export async function withItems<T>(
  name: string,
  mode: "add" | "read" | "remove",
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const run = async () => {
    const db = await openStore(name, mode === "add", "items", "key");
    if (!db) return;
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("items", mode === "read" ? "readonly" : "readwrite");
        tx.onabort = () => reject(tx.error);
        const request = action(tx.objectStore("items"));
        // Success of a single request can still be followed by a failed commit, for instance
        // when the device is full.
        tx.oncomplete = () => resolve(request.result);
      });
    } finally {
      db.close();
    }
  };
  // Empty queues are cleared under the same lock at sign-out.
  return mode !== "read" && globalThis.navigator?.locks
    ? navigator.locks.request(name, run)
    : run();
}
