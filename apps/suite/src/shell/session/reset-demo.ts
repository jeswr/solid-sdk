// AUTHORED-BY Claude Opus 5.6
import { purgeDrivePins } from "@/apps/drive/state/pins";
import { clearTasksCachesFor } from "@/apps/tasks/state/offline-cache-key";
import { resetDemoPod } from "@/lib/demo-pod/browser";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/constants";
import { leaveWithoutAsking } from "../lib/leave-warning";
import { demoAccount } from "./demo-backend";

/** `text` with every percent-encoding undone, however often it was applied. */
function plain(text: string): string {
  try {
    const decoded = decodeURIComponent(text);
    return decoded === text ? text : plain(decoded);
  } catch {
    return text;
  }
}
/** The whole root, up to its slash: another host may begin with the demo's. */
const namesDemoPod = (key: string) => plain(key).includes(DEMO_ROOT);
/** The demo's own identifier at the end of a key; a real account's is an address. */
const namesDemoAccount = (key: string) => /[.:]demo$/u.test(key) && !plain(key).includes("://");

/** A record whose key names no account, such as a draft of one tab, says whose it is. */
function belongsToDemo(value: string | null): boolean {
  if (!value?.includes(DEMO_WEBID)) return false;
  try {
    return (JSON.parse(value) as { webId?: unknown } | null)?.webId === DEMO_WEBID;
  } catch {
    return false;
  }
}
/**
 * Apps keep drafts, copies and settings under the account's identifier or an address in its pod,
 * or name the account in the record. Everything else belongs to the browser or to another
 * account, and stays.
 */
const isDemoEntry = (storage: Storage, key: string) =>
  namesDemoPod(key) || namesDemoAccount(key) || belongsToDemo(storage.getItem(key));
const isDemoDatabase = (name: string) =>
  namesDemoPod(name) || name === `suite-notifications-${demoAccount.id}`;

function clearKeys() {
  for (const area of ["localStorage", "sessionStorage"] as const)
    try {
      const storage = window[area];
      for (const key of Object.keys(storage))
        if (isDemoEntry(storage, key)) storage.removeItem(key);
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
  window.addEventListener("pagehide", clearKeys);
  // Chrome fires this one after it, and some save then too.
  window.addEventListener("visibilitychange", clearKeys);
  leaveWithoutAsking();
  load(href);
}
