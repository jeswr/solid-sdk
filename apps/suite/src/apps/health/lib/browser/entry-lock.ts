// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
export const HEALTH_QUEUE_LOCK = "suite.health.sync";

/** Only the creator of this empty database owns the fallback lock. Another tab can
 * delete it only after the owner closes its connection (also automatic on a crash).
 * An abandoned database is therefore safe to clear. No records or account IDs here. */
function openLock() {
  return new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open(HEALTH_QUEUE_LOCK);
    let created = false;
    request.onupgradeneeded = () => {
      created = true;
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (created) return resolve(request.result);
      request.result.close();
      resolve(null);
    };
  });
}
function releaseLock() {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(HEALTH_QUEUE_LOCK);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/** Tabs can list entries in different orders. Give the queue one owner through
 * retries, any requested Undo and removal of the local copy. If neither API works,
 * leave the entry for review instead of racing an unknown sender. */
export async function withQueueLock<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(HEALTH_QUEUE_LOCK, work);
  for (;;) {
    const lock = await openLock();
    if (!lock) {
      await releaseLock();
      continue;
    }
    try {
      return await work();
    } finally {
      lock.close();
      await releaseLock();
    }
  }
}
