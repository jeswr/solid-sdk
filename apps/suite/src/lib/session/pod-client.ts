// AUTHORED-BY Claude Opus 5.6
import type { DescriptionCache } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type PodClient } from "@jeswr/storage-client";

const byFetch = new WeakMap<typeof globalThis.fetch, DescriptionCache>();
const byAccount = new WeakMap<object, DescriptionCache>();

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

/**
 * Let every app opened as `account` (the signed-in account object, so a new sign-in starts with
 * nothing) share what is known of its pod. Only the pod's public description and the features
 * read from its root's headers are shared: who can read something is asked of the pod each time.
 */
export function sharePodDescription(fetch: typeof globalThis.fetch, account: object): void {
  let shared = byAccount.get(account);
  if (!shared) {
    shared = conclusiveCache();
    byAccount.set(account, shared);
  }
  byFetch.set(fetch, shared);
}

/** Let the next session of `account` learn about its pod afresh, its saved answers being outdated. */
export function forgetPodDescription(account: object): void {
  byAccount.delete(account);
}

/** What is known of the pod that `fetch` reaches, in the account it belongs to. */
export function podCapabilities(fetch: typeof globalThis.fetch): DescriptionCache {
  let own = byFetch.get(fetch);
  if (!own) {
    own = conclusiveCache();
    byFetch.set(fetch, own);
  }
  return own;
}

/**
 * A storage client for a session's pod. Checks that start together ask the pod to describe itself
 * once: the others wait for that answer, for a moment at most, and make their own if it fails.
 *
 * `send` replaces the session's fetch for the requests, and still shares what is known. It must
 * not change what the pod answers: open a client on a transport that does (such as `wacView`) with
 * that transport as `fetch`.
 */
export async function openPodClient(
  { fetch, storageUrl }: { fetch: typeof globalThis.fetch; storageUrl: string },
  { send = fetch, signal }: { send?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<PodClient> {
  signal?.throwIfAborted();
  try {
    return await createPodClient({
      fetch: send,
      storage: storageUrl,
      capabilities: podCapabilities(fetch),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}
