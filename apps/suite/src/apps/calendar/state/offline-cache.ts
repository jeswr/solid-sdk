// AUTHORED-BY Claude Opus 5.5
import {
  type CacheLoad,
  type CacheStorage,
  ContactsReadCache,
} from "@/apps/contacts/state/offline-cache";
import type { CalendarAccount } from "./repository";

/**
 * Calendar's saved copy for offline use (07-parity-backlog, "Offline: month cache warmed").
 *
 * Every load already reads the whole calendar list and every event document of the visible
 * calendars, so the copy is the documents those reads returned: each GET body, content type and
 * ETag, kept in localStorage per WebID and storage. It reuses Contacts' read cache, so the rules
 * are the same: a saved document stands in only when fetch itself fails with a network
 * `TypeError` while the device is known to be offline. Session and permission errors, and HTTP
 * errors, pass through unchanged; writes never read the copy. Settings > Offline turns it off
 * (which removes it) and the shell removes it at sign-out with `clearCalendarCachesFor`.
 */
export const CALENDAR_CACHE_PREFIX = "suite.calendar.cache.v1.";
export const calendarCacheKey = (webId: string, storageUrl: string) =>
  `${CALENDAR_CACHE_PREFIX}${webId}\u0000${storageUrl}`;

/** Remove every saved Calendar copy of one account, whichever storage it was read from. */
export function clearCalendarCachesFor(
  webId: string,
  storage?: Pick<Storage, "key" | "length" | "removeItem">,
): void {
  const prefix = `${CALENDAR_CACHE_PREFIX}${webId}\u0000`;
  try {
    const target = storage ?? globalThis.localStorage;
    const saved = Array.from({ length: target.length }, (_, index) => target.key(index)).filter(
      (key): key is string => key?.startsWith(prefix) === true,
    );
    for (const key of saved) target.removeItem(key);
  } catch {
    /* Storage may be blocked or unavailable. */
  }
}

/** The device's storage for the copy; none for the in-browser demo pod, which needs no copy. */
export function calendarCacheStorage(mode: string | undefined): CacheStorage | null {
  if (mode === "demo") return null;
  try {
    return globalThis.localStorage;
  } catch {
    return null; /* Private browsing may block it. */
  }
}

/** Known to be offline: the shell's connection state says so, or the browser's own flag. */
export const deviceOffline = (connection: string) =>
  connection !== "online" || globalThis.navigator?.onLine === false;

export interface CalendarReadCacheOptions {
  /** Whether the device is known to be offline (the shell's connection state or the browser's). */
  offline: () => boolean;
  /** Settings > Offline; `null` while the settings are still loading. */
  enabled: boolean | null;
}

/**
 * The account the calendar reads through, with the saved copy in front of its transports, and
 * the bookkeeping that saves each load's documents in the order the loads started (a load that
 * finishes first never makes an earlier one's documents be dropped).
 */
export class CalendarReadCache {
  readonly account: CalendarAccount;
  private readonly copy: ContactsReadCache;
  private readonly queue: { load: CacheLoad; ok?: boolean }[] = [];
  /** Hits already shown and refreshed past; see `usedCopy`. */
  private seen = 0;
  constructor(
    account: CalendarAccount,
    storage: CacheStorage | null,
    options: CalendarReadCacheOptions,
  ) {
    this.copy = new ContactsReadCache(
      storage,
      calendarCacheKey(account.webId, account.storageUrl),
      options,
    );
    this.account = {
      ...account,
      fetch: this.copy.wrap(account.fetch),
      publicFetch: this.copy.wrap(
        account.publicFetch ?? ((input, init) => globalThis.fetch(input, init)),
      ),
    };
  }

  setEnabled(enabled: boolean) {
    this.copy.setEnabled(enabled);
  }

  /** Whether any read since the last `acknowledge` was answered from the saved copy. */
  get usedCopy(): boolean {
    return this.copy.hits > this.seen;
  }

  /** The pod is reachable again and everything is being reloaded from it. */
  acknowledge() {
    this.seen = this.copy.hits;
  }

  /** Run one load through the copy; its documents are saved once it and every earlier load end. */
  async track<T>(run: (account: CalendarAccount) => Promise<T>): Promise<T> {
    const entry: { load: CacheLoad; ok?: boolean } = { load: this.copy.begin() };
    this.queue.push(entry);
    try {
      const result = await run(this.account);
      entry.ok = true;
      return result;
    } catch (error) {
      entry.ok = false;
      throw error;
    } finally {
      this.settle();
    }
  }

  private settle() {
    for (let head = this.queue[0]; head?.ok !== undefined; head = this.queue[0]) {
      this.queue.shift();
      if (head.ok) this.copy.persist(head.load, false);
      else this.copy.end(head.load);
    }
  }
}
