// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { DataFactory } from "n3";
import { createGoalStore, type Goals } from "@/apps/health/lib/data/goals";
import { loadMeasurements } from "@/apps/health/lib/data/metrics";
import { createHealthDataStore as createStore } from "@/apps/health/lib/data/store";
import { loadUnits } from "@/apps/health/lib/data/unit-settings";
import { HealthDocument } from "@/apps/health/lib/model";
import type { PodSession } from "@/lib/session/pod-session";

/** Health resets its in-memory units when it closes. Use the same account's saved choice. */
export async function readWeightUnit(session: PodSession, signal?: AbortSignal) {
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId, signal);
  return loadUnits(store).then(
    (units) => units.weight,
    () => undefined,
  );
}

/** A goal can be missing or unavailable without taking away the recorded days. */
export async function readHealthGoals(session: PodSession, signal?: AbortSignal): Promise<Goals> {
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId, signal);
  return createGoalStore(store)
    .read()
    .catch(() => ({}));
}

export function readHealthMeasurements(
  session: PodSession,
  range: { start: Date; end: Date },
  signal?: AbortSignal,
) {
  return loadMeasurements(
    createHealthDataStore(session.fetch, session.storageUrl, session.webId, signal),
    range,
  );
}

export function createHealthDataStore(
  fetch: typeof globalThis.fetch,
  root: string,
  owner: string,
  signal?: AbortSignal,
) {
  const store = createStore(fetch, root, owner);
  const scoped = createPodScopedFetch(store.base, { fetch: refuseRedirects(fetch) });
  return {
    ...store,
    async read(path: string) {
      const { dataset, etag, url } = await fetchRdf(assertWithinPodScope(store.base, path), {
        fetch: scoped,
        ...(signal && { signal }),
      });
      return { document: new HealthDocument(dataset, DataFactory), etag, url };
    },
  };
}
// Demo only: Health fills its own sample.
export { ensureSample as seedHealth } from "@/apps/health/demo/sample";
