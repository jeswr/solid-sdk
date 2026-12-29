// AUTHORED-BY Claude Opus 5.6
// The demo pod as this browser has saved it, for tests that check what an edit left behind or
// play the part of another tab. The app's own storage module says what the records mean.
import type { Page } from "@playwright/test";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod, type DemoPodSnapshot } from "../src/lib/demo-pod/pod";
import { latestPod } from "../src/lib/demo-pod/storage";

async function records(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("solid-suite-demo", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ keys: IDBValidKey[]; values: unknown[] }>((resolve, reject) => {
        const transaction = db.transaction("pods");
        const store = transaction.objectStore("pods");
        const [keys, values] = [store.getAllKeys(), store.getAll()];
        transaction.oncomplete = () => resolve({ keys: keys.result, values: values.result });
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  });
}

/** Everything saved so far. */
export async function savedSnapshot(page: Page): Promise<DemoPodSnapshot> {
  const { keys, values } = await records(page);
  const stored = latestPod(keys, values);
  if (!stored) throw new Error("The demo pod has not been saved yet");
  return stored.snapshot;
}

/** The saved pod behind its own fetch, so a test can read it as an app would. */
export async function savedPod(page: Page) {
  return createDemoPod({ root: DEMO_ROOT, snapshot: await savedSnapshot(page) });
}

/** The text saved at `url`, or null when nothing is. */
export async function savedText(page: Page, url: string): Promise<string | null> {
  const { resources } = await savedSnapshot(page);
  const found = resources.find(([key]) => key === url)?.[1];
  return found ? new TextDecoder().decode(found.body) : null;
}

/** Change the saved pod as another tab would. Open pages reload it at their next write. */
export async function editSavedPod(
  page: Page,
  change: (snapshot: DemoPodSnapshot) => DemoPodSnapshot,
): Promise<void> {
  for (;;) {
    const { keys, values } = await records(page);
    const stored = latestPod(keys, values);
    if (!stored) throw new Error("The demo pod has not been saved yet");
    const saved = await page.evaluate(
      async ({ root, seen, record }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("solid-suite-demo", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise<boolean>((resolve, reject) => {
            const transaction = db.transaction("pods", "readwrite");
            const store = transaction.objectStore("pods");
            const latest = store.getAllKeys();
            let unchanged = false;
            latest.onsuccess = () => {
              // The page saved something meanwhile: apply the change to that instead.
              unchanged = JSON.stringify(latest.result) === seen;
              if (!unchanged) return;
              store.clear();
              store.put(record, root);
            };
            transaction.oncomplete = () => resolve(unchanged);
            transaction.onabort = () => reject(transaction.error);
          });
        } finally {
          db.close();
        }
      },
      {
        root: DEMO_ROOT,
        seen: JSON.stringify(keys),
        record: { revision: crypto.randomUUID(), snapshot: change(stored.snapshot) },
      },
    );
    if (saved) return;
  }
}
