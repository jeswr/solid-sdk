// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { capabilities } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import type { PodSession } from "./pod-session";

type Session = Pick<PodSession, "fetch" | "mode" | "storageUrl" | "webId">;
type Cache = ReturnType<typeof createMemoryCache>;

/** What each pod said it supports, for every part of the suite that uses the same transport. */
const known = new WeakMap<typeof globalThis.fetch, Map<string, Promise<Cache>>>();

/**
 * A capabilities cache for `createPodClient`. The pod is asked what it supports once: whoever is
 * first asks, anyone else waits for that answer instead of putting the same questions again. An
 * answer that never came is not kept, and each caller then meets the failure for itself.
 */
export function sessionCapabilitiesCache(session: Session): Promise<Cache> {
  let byRoot = known.get(session.fetch);
  if (!byRoot) {
    byRoot = new Map();
    known.set(session.fetch, byRoot);
  }
  const key = JSON.stringify([session.storageUrl, session.mode === "demo" && session.webId]);
  const shared = byRoot.get(key);
  if (shared) return shared;
  const roots = byRoot;
  const cache = filled(session, () => roots.delete(key));
  roots.set(key, cache);
  return cache;
}

async function filled(session: Session, forget: () => void): Promise<Cache> {
  const cache = createMemoryCache();
  // The trusted demo fixture has no storage-description service. Seed only that
  // fixture's discovery cache; real pods still require advertised discovery.
  if (session.mode === "demo") {
    await cache.set(session.storageUrl, {
      // Must equal storage-capabilities' parsed-cache version, or the resolver drops the
      // seed and rediscovers the fixture (version 4 since sst-2c9b).
      version: 4,
      // The built-in demo pod advertises these WAC links on HEAD; its OPTIONS
      // response has no discovery headers. This is feature metadata only:
      // checkOwnerOnly still reads and validates every governing ACL.
      probe: {
        url: session.storageUrl,
        observedAt: Date.now(),
        aclLink: new URL(".acl", session.storageUrl).href,
        evidence: [],
      },
      description: {
        protocol: "solid",
        id: session.storageUrl,
        root: session.storageUrl,
        owner: session.webId,
        descriptionUrl: null,
        services: [],
        capabilities: [],
        sources: ["probe"],
        fetchedAt: Date.now(),
        etag: null,
        maxAgeMs: 3_600_000,
        verificationMethods: [],
      },
    });
    await cache.rememberPrefix(session.storageUrl, session.storageUrl);
    return cache;
  }
  // Kept for as long as the session, so never taken from the browser's own cache.
  const fetch: typeof globalThis.fetch = (input, init) =>
    session.fetch(input, { ...init, cache: "no-store" });
  await capabilities(session.storageUrl, { fetch, cache }).catch(forget);
  return cache;
}
