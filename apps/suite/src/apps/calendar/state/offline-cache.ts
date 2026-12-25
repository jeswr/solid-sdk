// AUTHORED-BY Claude Opus 5.5
import { type CacheLoad, type CacheStorage, OfflineReadCache } from "@/lib/offline/read-cache";
import type { CalendarAccount } from "./repository";

/**
 * Calendar's saved copy for offline use (07-parity-backlog, "Offline: month cache warmed").
 *
 * Every load already reads the whole calendar list and every event document of the visible
 * calendars, so the copy is the documents those reads returned: each GET body, content type and
 * ETag, kept in localStorage per WebID and storage. It uses the shared read cache
 * (`@/lib/offline/read-cache`), as Contacts does, so the rules are the same: a saved document
 * stands in only when fetch itself fails with a network `TypeError` while the device is known
 * to be offline. Session and permission errors, and HTTP
 * errors, pass through unchanged, and a refused document leaves the copy at once; writes never
 * read the copy. Settings > Offline turns it off
 * (which removes it) and the shell removes it at sign-out (`@/lib/session/device-storage`).
 *
 * Unlike Contacts, the copy grows as the visitor moves between windows. Over the shared cap the
 * least recently read documents are dropped first (`evict`), never the newest calendar list nor
 * the newest window (`track`'s group), so the copy is never lost as a whole for being large.
 */
export const CALENDAR_CACHE_PREFIX = "suite.calendar.cache.v1.";
export const calendarCacheKey = (webId: string, storageUrl: string) =>
  `${CALENDAR_CACHE_PREFIX}${webId}\u0000${storageUrl}`;

/** The copy of other people's calendars, apart from the person's own so it never costs them theirs. */
export const sharedCacheKey = (webId: string, storageUrl: string) =>
  `${calendarCacheKey(webId, storageUrl)}\u0000shared`;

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

/** Whether a load failed because the pod could not be reached, rather than by its answer. */
export function unreachable(error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  // fetch() rejects with a TypeError on network failure; RDF loaders wrap it as the cause.
  for (let cause = error, depth = 0; cause && depth < 4; depth++) {
    if (cause instanceof TypeError || (cause as { name?: unknown }).name === "TimeoutError")
      return true;
    cause = (cause as { cause?: unknown }).cause;
  }
  return false;
}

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
  private readonly copy: OfflineReadCache;
  private readonly queue: { load: CacheLoad; ok?: boolean }[] = [];
  /** Hits already shown and refreshed past; see `usedCopy`. */
  private seen = 0;
  constructor(
    account: CalendarAccount,
    storage: CacheStorage | null,
    options: CalendarReadCacheOptions,
    key = calendarCacheKey(account.webId, account.storageUrl),
  ) {
    this.copy = new OfflineReadCache(storage, key, {
      ...options,
      evict: true,
      // An import, or hosted events with their pictures, can be larger than everything else
      // together: they never cost the person the copy of their own calendars.
      expendable: (url) =>
        ["integrations/", "events/"].some((folder) =>
          url.startsWith(new URL(folder, account.storageUrl).href),
        ),
    });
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

  /**
   * Run one load through the copy; its documents are saved once it and every earlier load end.
   * `group` names the kind of load ("calendars" or "window"): the newest saved load of each kind
   * is never evicted.
   */
  async track<T>(run: (account: CalendarAccount) => Promise<T>, group?: string): Promise<T> {
    const entry: { load: CacheLoad; ok?: boolean } = { load: this.copy.begin(group) };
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
