// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { clearFiredRemindersFor } from "../lib/reminders/fired-store";
import { forgetSavedDocuments } from "./saved-documents";

/** The Tasks read cache's localStorage keys, kept apart from the store so the shell can purge them. */
export const CACHE_PREFIX = "suite.tasks.cache.v1.";
export const cacheKey = (webId: string, storageUrl: string) =>
  `${CACHE_PREFIX}${webId}\u0000${storageUrl}`;
/** Like the archive journal, removed with this account's cache at sign-out. */
export const closingDeleteKey = (webId: string, storageUrl: string) =>
  `${cacheKey(webId, storageUrl)}\u0000closing-delete`;

/**
 * What a purge keeps of one account's cache record: only the replay state (the pod ETags its
 * queued changes were confirmed as, and which queue entries applied). The shell keeps an account's
 * unsent changes at sign-out, and their replay after the next sign-in needs it (sst-3j3j). Cached
 * documents and listings are never kept, nor is the replay state (pod URLs and ETags) once the
 * record says no Tasks change is queued. Undefined when there is nothing to keep.
 */
export function replayStateOnly(raw: string | null): string | undefined {
  try {
    const record = JSON.parse(raw ?? "null") as {
      webId?: unknown;
      validators?: unknown;
      applied?: unknown;
      queued?: unknown;
    } | null;
    const validators =
      record?.validators && typeof record.validators === "object" ? record.validators : {};
    const applied = Array.isArray(record?.applied) ? record.applied : [];
    if (
      typeof record?.webId !== "string" ||
      record.queued === false ||
      (!Object.keys(validators).length && !applied.length)
    )
      return undefined;
    return JSON.stringify({
      webId: record.webId,
      documents: {},
      validators,
      applied,
      ...(record.queued === true ? { queued: true } : {}),
    });
  } catch {
    return undefined;
  }
}
/**
 * Remove a cache record, keeping its replay state when it has any, and the documents saved with it
 * (`SavedDocuments`). Archive journals go too.
 */
export function purgeCacheKey(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
) {
  void forgetSavedDocuments({ key: key.slice(CACHE_PREFIX.length) });
  const kept =
    key.slice(CACHE_PREFIX.length).split("\u0000").length === 2
      ? replayStateOnly(storage.getItem(key))
      : undefined;
  if (kept === undefined) storage.removeItem(key);
  else if (kept !== storage.getItem(key)) storage.setItem(key, kept);
}

/** The longest sign-out waits for the fired-reminder IndexedDB cleanup. */
export const FIRED_CLEANUP_BOUND_MS = 500;

/**
 * Remove every cached Tasks document of one account, whichever of its storages it was read from,
 * and its fired-reminder claims (sst-1wq3). The shell calls this at sign-out. The replay state of
 * its queued changes stays (`replayStateOnly`).
 *
 * The cached documents are removed before this returns. The returned promise settles when the
 * IndexedDB claims are removed or after `boundMs`, whichever comes first, and never rejects:
 * sign-out may wait for it but is never held up by a blocked or slow database.
 */
export function clearTasksCachesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "getItem" | "setItem" | "removeItem">,
  fired: Parameters<typeof clearFiredRemindersFor>[1] = browserFiredStores(),
  boundMs = FIRED_CLEANUP_BOUND_MS,
): Promise<void> {
  const cleanup = Promise.all([
    clearFiredRemindersFor(webId, fired).catch(() => {}),
    forgetSavedDocuments({ webId }, fired?.indexedDB),
  ]).then(() => {});
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CACHE_PREFIX}${webId}\u0000`;
    const keys: string[] = [];
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) purgeCacheKey(target, key);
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
