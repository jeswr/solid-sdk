// AUTHORED-BY Claude Opus 5.6
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { coalesceReads } from "../src/lib/session/coalesce-reads";
import type { PodSession } from "../src/lib/session/pod-session";
import { countRoundTrips } from "./round-trips";

export { repeatedReads } from "./open-round-trips";

type Intercept = (method: string, url: string) => Response | Promise<Response> | undefined;

/**
 * A demo pod behind a session that counts round trips, joined as the real session joins them.
 * Each `session()` is a new visit: call it once to provision, then again to measure a reopen.
 */
export async function openSession({ seeded = true } = {}) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: seeded ? await buildDemoSeed(Date.now()) : [],
  });
  const hooks: { intercept?: Intercept | undefined } = {};
  const visit = () => {
    const counted = countRoundTrips(async (input, init) => {
      const method = init?.method ?? "GET";
      return hooks.intercept?.(method, String(input)) ?? pod.fetch(input, init);
    });
    const session: PodSession = {
      mode: "demo",
      webId: DEMO_WEBID,
      displayName: DEMO_NAME,
      storageUrl: DEMO_ROOT,
      fetch: coalesceReads(counted.fetch),
      subscribe: (listener) => pod.subscribe(listener),
      reset: async () => {},
    };
    return { session, counted };
  };
  return { pod, visit, hooks };
}

/** Wait until no request has been sent for a while: later effects and refreshes count too. */
export async function settled(counted: ReturnType<typeof countRoundTrips>) {
  for (let requests = -1; requests !== counted.requests; ) {
    requests = counted.requests;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
