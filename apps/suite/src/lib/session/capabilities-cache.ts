// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { podCapabilities } from "./pod-client";
import type { PodSession } from "./pod-session";

/** The account's capabilities, or for the built-in demo pod a cache seeded with its own. */
export async function sessionCapabilitiesCache(
  session: Pick<PodSession, "fetch" | "mode" | "storageUrl" | "webId">,
) {
  if (session.mode !== "demo") return podCapabilities(session.fetch);
  const cache = createMemoryCache();
  // The trusted demo fixture has no storage-description service. Seed only that
  // fixture's discovery cache; real pods still require advertised discovery.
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
