// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample, sampleEntries } from "../src/apps/journal/demo/sample";
import { openJournalData } from "../src/apps/journal/lib/data/store";
import { JournalController } from "../src/apps/journal/state/journal-controller";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { countRoundTrips } from "./round-trips";

const NOW = new Date("2026-11-11T12:00:00Z");

it("reopens a journal of 48 entries in ten round trips, reading nothing twice", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(NOW.getTime(), { calendar: false }),
  });
  const session: PodSession = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: "Fictional journal writer",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const seeded = await openJournalData(session);
  await seeded.initialize();
  await ensureSample(session, seeded, NOW);

  const counter = countRoundTrips(pod.fetch);
  const store = await openJournalData({ ...session, fetch: counter.fetch });
  await store.initialize({ opening: true });
  const controller = new JournalController(store, () => {});
  await controller.load();

  expect(controller.getSnapshot()).toMatchObject({ loading: false, error: false, skipped: 0 });
  expect(controller.getSnapshot().entries).toHaveLength(sampleEntries(NOW).length);
  expect(counter.trips.length).toBeLessThanOrEqual(10);
  const reads = counter.trips.flat().filter((request) => request.startsWith("GET "));
  expect(new Set(reads).size).toBe(reads.length);
});
