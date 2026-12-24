// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPageCache, type PageCache, purgeForWebId } from "@jeswr/suite-sdk/offline";

/** Each account's open caches. */
const caches = new Map<string, Set<PageCache>>();
const purges = new Map<string, Promise<void>>();
const failedPurges = new Set<string>();

/** Start only after commit; importing this module never touches native platform APIs. */
export function openNativePodCache(options: Parameters<typeof createPageCache>[0]) {
  const created = createPageCache(options);
  const ready = purges.get(options.webId) ?? Promise.resolve();
  const checkCleanup = () => {
    if (failedPurges.has(options.webId)) throw new Error("Saved pod data could not be cleared");
  };
  const accountCaches = () => {
    const known = caches.get(options.webId) ?? new Set<PageCache>();
    caches.set(options.webId, known);
    return known;
  };
  const forget = () => {
    const known = caches.get(options.webId);
    known?.delete(cache);
    if (!known?.size) caches.delete(options.webId);
  };
  const cache: PageCache = {
    ...created,
    fetch: async (input, init) => {
      await ready;
      checkCleanup();
      // Trying again long after the app closed: a purge must find it once more.
      accountCaches().add(cache);
      return created.fetch(input, init);
    },
    start: async () => {
      await ready;
      checkCleanup();
      return created.start();
    },
  };
  accountCaches().add(cache);
  const close = () => {
    cache.close();
    forget();
  };
  return {
    cache,
    close,
    /** The app closed. What it is still saving, or tries again, goes through here all the same. */
    retire: (graceMs: number) => cache.retire(graceMs, forget),
  };
}

/** Existing account transitions call this before awaiting backend logout. */
export async function purgeNativePodCache(webId: string): Promise<void> {
  if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native") return;
  const pending = purges.get(webId);
  if (pending) return pending;
  const active = [...(caches.get(webId) ?? [])];
  caches.delete(webId);
  const work = (async () => {
    try {
      const results = await Promise.all(active.map((cache) => cache.logout()));
      if (!active.length) results.push(await purgeForWebId(webId));
      if (results.some((result) => result.dbBlocked || result.errors.length))
        throw new Error(
          "Saved pod data could not be cleared. Close other suite windows and retry.",
        );
      failedPurges.delete(webId);
    } catch (error) {
      failedPurges.add(webId);
      throw error;
    } finally {
      purges.delete(webId);
    }
  })();
  purges.set(webId, work);
  return work;
}
