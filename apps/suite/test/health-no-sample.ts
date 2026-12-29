// AUTHORED-BY Claude Opus 5.5
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { emptyHealthDocument } from "../src/apps/health/lib/model";

/**
 * Mark a demo pod's Health sample as already seeded, so a test that mounts Health in a demo
 * session starts from its own data only (the seed's completion marker, sst-sljm F16).
 */
export async function withoutHealthSample(
  fetch: typeof globalThis.fetch,
  root: string,
  owner: string,
) {
  const store = createHealthDataStore(fetch, root, owner);
  await store.initialize();
  await store.write(".sample-complete.ttl", emptyHealthDocument(), { create: true });
  return store;
}
