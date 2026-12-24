// AUTHORED-BY Claude Opus 5.5
import {
  type CacheStorage,
  OfflineReadCache,
  type ReadCacheOptions,
  removeSavedEntries,
} from "@/lib/offline/read-cache";
import { INDEX_LIMITS } from "../lib/model/transport";

/**
 * Contacts' saved copy for offline use (07-parity-backlog, "Offline: full address book warmed").
 *
 * The address book is small and every load already reads all of it, so the copy is simply the
 * documents of the last load that reached the pod: each GET body, its content type and ETag,
 * kept in localStorage per WebID and storage. When a later GET cannot reach the pod at all, the
 * saved body stands in and the controller marks the state as `offline`. "Cannot reach" is
 * narrow: fetch's own network failure (a `TypeError`) while the device is known to be offline
 * (`offline()`: the browser's flag, or the shell's connection state). A session or permission
 * error, or a `TypeError` from a bug while the device is online, is passed on unchanged, so an
 * expired session never looks like an offline address book. HTTP errors are never replaced: a
 * 404 removes the saved document.
 *
 * The mechanism is the shared `OfflineReadCache` (`@/lib/offline/read-cache`); this module keeps
 * Contacts' keys, its document limit and its outbox helpers.
 *
 * Writes never use the copy. The controller refuses changes while it shows the copy, and the
 * ETags it holds make any later write conditional on the pod still matching it.
 */
export const CONTACTS_CACHE_PREFIX = "suite.contacts.cache.v1.";
export const contactsCacheKey = (webId: string, storageUrl: string) =>
  `${CONTACTS_CACHE_PREFIX}${webId}\u0000${storageUrl}`;
/** The offline outbox's keys (`outbox.ts`), here so the shell can count them without loading it. */
export const CONTACTS_OUTBOX_PREFIX = "suite.contacts.outbox.v1.";
export const contactsOutboxKey = (webId: string, storageUrl: string) =>
  `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000${storageUrl}`;
/** How many Contacts changes this account made offline that still wait on this device. Never throws. */
export function countQueuedContactChanges(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "getItem">,
): number {
  try {
    const target = storage ?? globalThis.localStorage;
    const prefix = `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000`;
    let count = 0;
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (!key?.startsWith(prefix)) continue;
      const value: unknown = JSON.parse(String(target.getItem(key)));
      if (Array.isArray(value)) count += value.length;
    }
    return count;
  } catch {
    return 0;
  }
}
/** Delete every Contacts change this account made offline that still waits here. Never throws. */
export function discardQueuedContactChangesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
): void {
  removeSavedEntries(`${CONTACTS_OUTBOX_PREFIX}${webId}\u0000`, storage);
}
export {
  type CachedDocument,
  type CacheLoad,
  type CacheStorage,
  MAX_CACHE_CHARS,
} from "@/lib/offline/read-cache";
export type ContactsReadCacheOptions = Omit<ReadCacheOptions, "maxBodyBytes">;

/** The shared read cache, bounded by the Contacts transport's largest document limit. */
export class ContactsReadCache extends OfflineReadCache {
  constructor(storage: CacheStorage | null, key: string, options: ContactsReadCacheOptions = {}) {
    super(storage, key, { ...options, maxBodyBytes: INDEX_LIMITS.bytes });
  }
}

/** Remove every saved Contacts copy of one account, whichever storage it was read from. */
export function clearContactsCachesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
) {
  removeSavedEntries(`${CONTACTS_CACHE_PREFIX}${webId}\u0000`, storage);
}
