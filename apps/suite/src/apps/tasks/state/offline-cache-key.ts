// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { clearFiredRemindersFor } from "../lib/reminders/fired-store";

/** The Tasks read cache's localStorage keys, kept apart from the store so the shell can purge them. */
export const CACHE_PREFIX = "suite.tasks.cache.v1.";
export const cacheKey = (webId: string, storageUrl: string) =>
  `${CACHE_PREFIX}${webId}\u0000${storageUrl}`;

/** The longest sign-out waits for the fired-reminder IndexedDB cleanup. */
export const FIRED_CLEANUP_BOUND_MS = 500;

/**
 * Remove every cached Tasks document of one account, whichever of its storages it was read from,
 * and its fired-reminder claims (sst-1wq3). The shell calls this at sign-out.
 *
 * The cached documents are removed before this returns. The returned promise settles when the
 * IndexedDB claims are removed or after `boundMs`, whichever comes first, and never rejects:
 * sign-out may wait for it but is never held up by a blocked or slow database.
 */
export function clearTasksCachesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
  fired: Parameters<typeof clearFiredRemindersFor>[1] = browserFiredStores(),
  boundMs = FIRED_CLEANUP_BOUND_MS,
): Promise<void> {
  const cleanup = clearFiredRemindersFor(webId, fired).catch(() => {});
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CACHE_PREFIX}${webId}\u0000`;
    const keys: string[] = [];
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) target.removeItem(key);
  } catch {
    /* Storage may be blocked or unavailable. */
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, boundMs);
  });
  return Promise.race([cleanup, bound]).finally(() => clearTimeout(timer));
}

function browserFiredStores(): Parameters<typeof clearFiredRemindersFor>[1] {
  try {
    return {
      storage: globalThis.localStorage,
      indexedDB: typeof indexedDB === "undefined" ? undefined : indexedDB,
    };
  } catch {
    return {};
  }
}
