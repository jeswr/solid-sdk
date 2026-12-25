// AUTHORED-BY Claude Opus 5.6
import type { DescriptionCache } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type PodClient } from "@jeswr/storage-client";

/** What one account's apps have learnt about how its pod describes itself. */
interface Known {
  cache: DescriptionCache;
  /** The discovery under way for a storage, so that checks starting together ask once. */
  learning: Map<string, Promise<unknown>>;
}
const byFetch = new WeakMap<typeof globalThis.fetch, Known>();
const byAccount = new WeakMap<object, Known>();
const empty = (): Known => ({ cache: conclusiveCache(), learning: new Map() });

/**
 * A look at the root's headers that did not settle which access rules the pod uses (a request cut
 * short, say) is not kept: it would decide for every app until the page is reloaded.
 */
function conclusiveCache(): DescriptionCache {
  const cache = createMemoryCache();
  return {
    ...cache,
    async attachProbe(id, description, probe) {
      // WAC-Allow alone decides only without an access link: an ACP server may send it too.
      const settled =
        probe.acpLink !== undefined ||
        (probe.aclLink === undefined
          ? probe.wacAllow !== undefined
          : probe.aclLinkType !== undefined && probe.aclLinkType !== "unverified");
      return settled && ((await cache.attachProbe?.(id, description, probe)) ?? false);
    },
  };
}

function known(fetch: typeof globalThis.fetch): Known {
  let own = byFetch.get(fetch);
  if (!own) {
    own = empty();
    byFetch.set(fetch, own);
  }
  return own;
}

/**
 * Let every app opened as `account` (the signed-in account object, so a new sign-in starts with
 * nothing) share what is known of its pod. Only the pod's public description and the features
 * read from its root's headers are shared: who can read something is asked of the pod each time.
 */
export function sharePodDescription(fetch: typeof globalThis.fetch, account: object): void {
  let shared = byAccount.get(account);
  if (!shared) {
    shared = empty();
    byAccount.set(account, shared);
  }
  byFetch.set(fetch, shared);
}

/** Let the next session of `account` learn about its pod afresh, its saved answers being outdated. */
export function forgetPodDescription(account: object): void {
  byAccount.delete(account);
}

/** What is known of the pod that `fetch` reaches, for a client that `openPodClient` can't open. */
export function podCapabilities(fetch: typeof globalThis.fetch): DescriptionCache {
  return known(fetch).cache;
}

/** `work`, unless the caller gives up first. Its failure is not the caller's. */
function settled(work: Promise<unknown>, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      signal?.removeEventListener("abort", done);
      resolve();
    };
    signal?.addEventListener("abort", done, { once: true });
    work.then(done, done);
  });
}

/**
 * A storage client for a session's pod. On a new pod several checks start at once, and each used to
 * discover the same storage again; now the first does and the others wait for its answer. A
 * discovery that fails is not kept: whoever waited makes its own.
 *
 * `send` replaces the session's fetch for the requests, and still shares what is known, so it must
 * not translate answers as `wacView` does.
 */
export async function openPodClient(
  { fetch, storageUrl }: { fetch: typeof globalThis.fetch; storageUrl: string },
  { send = fetch, signal }: { send?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<PodClient> {
  signal?.throwIfAborted();
  const { cache, learning } = known(fetch);
  const underWay = learning.get(storageUrl);
  if (underWay) await settled(underWay, signal);
  const opening = createPodClient({
    fetch: send,
    storage: storageUrl,
    capabilities: cache,
    ...(signal ? { signal } : {}),
  });
  if (!learning.has(storageUrl)) {
    learning.set(storageUrl, opening);
    const done = () => learning.delete(storageUrl);
    opening.then(done, done);
  }
  return await opening;
}
