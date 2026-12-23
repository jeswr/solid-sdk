// AUTHORED-BY Claude Opus 5.6
import { purgeDrivePins } from "@/apps/drive/state/pins";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { resetDemoPod } from "@/lib/demo-pod/browser";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/constants";
import { leaveWithoutAsking } from "../lib/leave-warning";
import { demoAccount } from "./demo-backend";

const HOST = new URL(DEMO_ROOT).host;
/**
 * Apps keep drafts, copies and settings under the account's identifier or an address in its pod,
 * and encoding an address leaves its host readable. Everything else belongs to the browser or to
 * another account, and stays.
 */
const isDemoKey = (key: string) => key.includes(HOST) || /[.:]demo$/u.test(key);
const isDemoDatabase = (name: string) =>
  name.includes(HOST) || name === `suite-notifications-${demoAccount.id}`;

function clearKeys() {
  for (const area of ["localStorage", "sessionStorage"] as const)
    try {
      const storage = window[area];
      for (const key of Object.keys(storage)) if (isDemoKey(key)) storage.removeItem(key);
    } catch {
      /* Browser storage may be blocked. */
    }
}
async function clearDatabases() {
  // Older browsers can't list databases; the demo pod itself is already cleared.
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return;
  const databases = await indexedDB.databases();
  await Promise.all(
    databases
      .flatMap(({ name }) => (name && isDemoDatabase(name) ? [name] : []))
      .map(
        (name) =>
          new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase(name);
            // One that is still open is deleted when the page goes.
            request.onsuccess = request.onerror = request.onblocked = () => resolve();
          }),
      ),
  );
}

/**
 * Put every app's demo data back as it was, forget what this browser kept for the demo, and load
 * `href` afresh. Rejects, with nothing else changed, when the demo pod can't be cleared.
 */
export async function resetDemo(
  href: string,
  load: (href: string) => void = (to) => location.replace(to),
): Promise<void> {
  await resetDemoPod();
  await Promise.allSettled([
    clearTasksCachesFor(DEMO_WEBID),
    purgeDrivePins(demoAccount),
    clearDatabases(),
  ]);
  clearKeys();
  // Apps save open drafts as the page goes.
  window.addEventListener("pagehide", clearKeys, { once: true });
  leaveWithoutAsking();
  load(href);
}
