// AUTHORED-BY Claude Opus 5.6
/** A seeded demo pod behind a counted transport, joined the way the shell joins app reads. */
import { act } from "react";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { coalesceReads } from "../src/lib/session/coalesce-reads";
import type { PodSession } from "../src/lib/session/pod-session";
import { countRoundTrips } from "./round-trips";

export async function countedPod(now = Date.parse("2026-11-11T12:00:00Z")) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(now, { calendar: false }),
    now: () => now,
  });
  const counted = countRoundTrips(pod.fetch);
  /** Each session has its own fetch, so a reopened app shares no memory with an earlier one. */
  const session = (mode: "demo" | "solid" = "demo", fetch = counted.fetch): PodSession =>
    ({
      mode,
      webId: DEMO_WEBID,
      displayName: DEMO_NAME,
      storageUrl: DEMO_ROOT,
      fetch: coalesceReads(fetch),
      publicFetch: fetch,
      subscribe: pod.subscribe,
      reset: async () => {},
    }) as unknown as PodSession;
  return { pod, counted, session };
}

/** Pod documents read more than once, as "GET url". */
export function repeatedReads(trips: readonly (readonly string[])[]): string[] {
  const reads = trips.flat().filter((request) => request.startsWith("GET "));
  return [...new Set(reads.filter((request, index) => reads.indexOf(request) !== index))];
}

/** Let React commit and requests travel until `ready` holds. */
export async function until(ready: () => boolean): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("The app did not finish opening");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}
