// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { sampleWeek } from "../src/apps/places/demo/sample";
import { openPlaces } from "../src/apps/places/lib/data";
import { placesController } from "../src/apps/places/state/controller";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { countRoundTrips } from "./round-trips";

it("reopens a week of places in ten round trips", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
  } as unknown as PodSession;
  const warn = vi.fn();
  const seeded = await openPlaces(session, warn);
  await seeded.initialize();
  await seeded.importTimeline(sampleWeek());

  const counter = countRoundTrips(pod.fetch);
  const repository = await openPlaces({ ...session, fetch: counter.fetch }, warn);
  // The demo's own sample import is not part of what a real account opens.
  const controller = placesController(repository, false, () => {}, warn);
  await controller.open();

  const { status, snapshot } = controller.getSnapshot();
  expect(status).toBe("ready");
  expect(snapshot.skipped).toBe(0);
  expect(snapshot.places).toHaveLength(sampleWeek().places.length);
  expect(snapshot.visits).toHaveLength(sampleWeek().visits.length);
  expect(warn).not.toHaveBeenCalled();
  // Storage discovery is not counted: the first open above already cached it for this process.
  expect(counter.trips.length).toBeLessThanOrEqual(10);
  const reads = counter.trips
    .flat()
    .filter((request) => request.startsWith(`GET ${DEMO_ROOT}places/`));
  expect(new Set(reads).size).toBe(reads.length);
});
