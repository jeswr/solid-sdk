// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5

import { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";

/**
 * The shared owner-only check, bound to one session. It verifies and never rewrites a
 * container (`created: false`), so a folder the owner shared on purpose keeps its collaborators.
 * Any uncertainty (discovery, transport, an unreadable policy) is a refusal.
 */
export function destinationGuard(session: PodSession): (container: string) => Promise<boolean> {
  let client: Promise<StorageClient> | undefined;
  return async (container) => {
    try {
      if (session.mode === "demo")
        return await verifyPrivateDemoAccess(session, container, session.webId);
      client ??= createPodClient({
        fetch: session.fetch,
        storage: session.storageUrl,
        capabilities: createMemoryCache(),
      }).then((opened) => opened.storage);
      const storage = await client.catch((error: unknown) => {
        client = undefined;
        throw error;
      });
      return (await ensurePrivateContainerAccess(session, container, { created: false, storage }))
        .private;
    } catch {
      return false;
    }
  };
}

/** How long a positive owner-only result is reused across the upload panel's per-file batches. */
export const VERIFIED_DESTINATION_TTL_MS = 30_000;

/**
 * Reuse a positive owner-only result for a short window. The upload panel uploads each file as
 * its own batch, so without this every file repeats the three-container walk (N12). Only a
 * positive result is cached and only briefly, so a policy change is seen within the window;
 * a refusal or a throw is never remembered.
 */
export function rememberVerifiedDestinations(
  verify: (container: string) => Promise<boolean>,
  ttl = VERIFIED_DESTINATION_TTL_MS,
  now: () => number = Date.now,
): (container: string) => Promise<boolean> {
  const verified = new Map<string, { at: number; result: Promise<boolean> }>();
  return (container) => {
    const known = verified.get(container);
    if (known && now() - known.at < ttl) return known.result;
    const result = verify(container).then(
      // Forgetting a refusal at worst forgets a newer entry too, which only costs a re-check.
      (ok) => {
        if (!ok) verified.delete(container);
        return ok;
      },
      (error: unknown) => {
        verified.delete(container);
        throw error;
      },
    );
    verified.set(container, { at: now(), result });
    return result;
  };
}
