// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import { openWallet } from "@/apps/wallet/lib/data/client";
import { createWalletState } from "@/apps/wallet/state/wallet-state";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import type { PodSession } from "@/lib/session/pod-session";
import { countRoundTrips } from "./round-trips";

it("reopens a wallet in four round trips, reading nothing twice", async () => {
  const now = new Date("2026-11-11T12:00:00Z");
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(now.getTime()),
    now: () => now.getTime(),
    latency: 0,
  });
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  await ensureWalletSample(session, now);

  const counter = countRoundTrips(pod.fetch);
  const { repository } = await openWallet({ ...session, fetch: counter.fetch });
  await repository.initialise({ opening: true });
  const state = createWalletState(repository, () => {});
  await state.refresh();

  expect(state.getSnapshot()).toMatchObject({ phase: "ready", skippedRecords: 0 });
  expect(state.getSnapshot().items).toHaveLength(9);
  expect(counter.trips.length).toBeLessThanOrEqual(4);
  const reads = counter.trips.flat().filter((request) => request.startsWith("GET "));
  expect(new Set(reads).size).toBe(reads.length);
});
