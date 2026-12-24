// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPageCache, type PageCache, purgeForWebId } from "@jeswr/suite-sdk/offline";

interface Opened {
  storageRoot: string;
  /** Held by the shell for its own reads, not by an app. */
  shell: boolean;
}
/** Each account's open caches. */
const caches = new Map<string, Map<PageCache, Opened>>();
const purges = new Map<string, Promise<void>>();
const failedPurges = new Set<string>();

/** Start only after commit; importing this module never touches native platform APIs. */
export function openNativePodCache(options: Parameters<typeof createPageCache>[0], shell = false) {
  const created = createPageCache(options);
  const ready = purges.get(options.webId) ?? Promise.resolve();
  const checkCleanup = () => {
    if (failedPurges.has(options.webId)) throw new Error("Saved pod data could not be cleared");
  };
  const cache: PageCache = {
    ...created,
    fetch: async (input, init) => {
      await ready;
      checkCleanup();
      return created.fetch(input, init);
    },
    start: async () => {
      await ready;
      checkCleanup();
      return created.start();
    },
  };
  const accountCaches = caches.get(options.webId) ?? new Map<PageCache, Opened>();
  accountCaches.set(cache, { storageRoot: options.storageRoot, shell });
  caches.set(options.webId, accountCaches);
  return {
    cache,
    close() {
      cache.close();
      accountCaches.delete(cache);
      if (!accountCaches.size && caches.get(options.webId) === accountCaches)
        caches.delete(options.webId);
    },
  };
}

/**
 * Whether a session opened now has only what the device kept: there has been no network since it
 * opened, or its sign-in has not been confirmed yet. Once that is over it stays over, so a sign-in
 * that ends later does not bring old answers back.
 */
export function savedOnlyUntilConfirmed(
  openedOffline: { current: boolean },
  accounts: () => { isSignedInAccount?(id: string): boolean },
  accountId: string,
): () => boolean {
  let signedIn = false;
  return () => {
    if (navigator.onLine) openedOffline.current = false;
    signedIn ||= accounts().isSignedInAccount?.(accountId) !== false;
    return openedOffline.current || !signedIn;
  };
}

/**
 * On the phone, a fetch for this account that keeps what it reads and answers without a network:
 * the open app's, or the shell's own while no app is open. Search and notifications live above
 * the apps' session and read through this. Undefined on the web.
 */
export function nativePodFetch(account: {
  webId: string;
  storageUrl: string;
}): typeof fetch | undefined {
  const open = [...(caches.get(account.webId) ?? [])].filter(
    ([, { storageRoot }]) => storageRoot === account.storageUrl,
  );
  return (open.find(([, { shell }]) => !shell) ?? open[0])?.[0].fetch;
}

/** Existing account transitions call this before awaiting backend logout. */
export async function purgeNativePodCache(webId: string): Promise<void> {
  if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native") return;
  const pending = purges.get(webId);
  if (pending) return pending;
  const active = [...(caches.get(webId)?.keys() ?? [])];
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
