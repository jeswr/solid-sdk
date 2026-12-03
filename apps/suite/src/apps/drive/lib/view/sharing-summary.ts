// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
/**
 * The listing's "Shared" column (04-drive §2.2, §5.5): the cell text for one item's
 * sharing, and a loader that caches each answer briefly and reads only a few items at
 * a time, so a long folder never floods the storage with access requests.
 */

import type { SharingState } from "../sharing/types";

/** "Link", a people or group count, or "—" when only the owner has access. */
export function sharedColumnLabel(
  state: Pick<SharingState, "link" | "groups" | "people">,
  webId: string,
): string {
  if (state.link !== "none") return "Link";
  const others = state.people.filter((person) => person.webId !== webId).length;
  if (others > 0) return others === 1 ? "1 person" : `${others} people`;
  const groups = state.groups?.length ?? 0;
  if (groups > 0) return groups === 1 ? "1 group" : `${groups} groups`;
  return "—";
}

/** A folder whose contents have other access than the folder itself: no single answer. */
export const SHARED_VARIES = "Varies";

/**
 * The cell text for a loaded sharing snapshot. A folder whose member (default) rules differ
 * from its own rules is never summarised by its own rules: "—" would claim its contents are
 * private while they may be shared.
 */
export function sharedSnapshotLabel(
  snapshot: {
    readonly state: Pick<SharingState, "link" | "groups" | "people">;
    readonly contentsDiffer: boolean;
  },
  webId: string,
): string {
  return snapshot.contentsDiffer ? SHARED_VARIES : sharedColumnLabel(snapshot.state, webId);
}

/** No link, group or other person: only the owner can open the item. */
export function isPrivate(
  state: Pick<SharingState, "link" | "groups" | "people">,
  webId: string,
): boolean {
  return sharedColumnLabel(state, webId) === "—";
}

export interface CachedLoaderOptions<T = unknown> {
  /** How long an answer is reused, in milliseconds. */
  readonly ttl?: number;
  /** Reads in flight at once; the rest wait their turn. */
  readonly concurrency?: number;
  /** A shorter lifetime for some answers, such as a failure worth asking again soon. */
  readonly ttlFor?: (value: T) => number;
  /** Entries kept before the oldest are dropped. */
  readonly maxEntries?: number;
  readonly now?: () => number;
}

export interface CachedLoader<T> {
  /** A fresh cached answer for this key and tag, without reading. */
  peek(key: string, tag?: number): { readonly value: T } | undefined;
  /** The cached answer, the read already in flight, or a new queued read. */
  load(key: string, tag?: number): Promise<T>;
}

/**
 * `read` should settle every key (map failures to a value): a rejection is passed to the
 * waiting callers and not cached, so the next request reads again. A different `tag`
 * (a resource's change counter) makes the cached answer stale.
 */
export function createCachedLoader<T>(
  read: (key: string) => Promise<T>,
  {
    ttl = 60_000,
    ttlFor = () => ttl,
    concurrency = 4,
    maxEntries = 1_000,
    now = Date.now,
  }: CachedLoaderOptions<T> = {},
): CachedLoader<T> {
  const cache = new Map<string, { value: T; at: number; tag: number; ttl: number }>();
  const inflight = new Map<string, { promise: Promise<T>; tag: number }>();
  const waiting: (() => void)[] = [];
  let active = 0;

  const peek = (key: string, tag = 0) => {
    const entry = cache.get(key);
    return entry && entry.tag === tag && now() - entry.at < entry.ttl
      ? { value: entry.value }
      : undefined;
  };
  const next = () => {
    if (active >= concurrency) return;
    const start = waiting.shift();
    if (!start) return;
    active += 1;
    start();
  };
  return {
    peek,
    load(key, tag = 0) {
      const cached = peek(key, tag);
      if (cached) return Promise.resolve(cached.value);
      const pending = inflight.get(key);
      if (pending?.tag === tag) return pending.promise;
      const promise = new Promise<T>((resolve, reject) => {
        waiting.push(() => {
          read(key)
            .then((value) => {
              // A newer read for the same key owns the cache entry.
              if (inflight.get(key)?.promise !== promise) return value;
              cache.delete(key);
              cache.set(key, { value, at: now(), tag, ttl: ttlFor(value) });
              // Map order is insertion order, so the first key is the oldest answer.
              while (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
              return value;
            })
            .then(resolve, reject)
            .finally(() => {
              if (inflight.get(key)?.promise === promise) inflight.delete(key);
              active -= 1;
              next();
            });
        });
      });
      inflight.set(key, { promise, tag });
      next();
      return promise;
    },
  };
}
