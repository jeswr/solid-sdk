// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import { buildDashboard, dashboardRange } from "../src/apps/health/lib/data/dashboard";
import { createDiaryStore } from "../src/apps/health/lib/data/diary";
import { doseRange, loadDoses } from "../src/apps/health/lib/data/doses";
import { createGoalStore } from "../src/apps/health/lib/data/goals";
import { loadMeasurements } from "../src/apps/health/lib/data/metrics";
import { loadRecords } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { countedPod, repeatedReads } from "./open-round-trips";

const NOW = new Date("2026-11-11T12:00:00Z");

it("reopens the Health summary in nine round trips and one for each dozen diary entries", async () => {
  const { pod, counted, session } = await countedPod(NOW.getTime());
  await ensureSample(session("demo", pod.fetch), NOW);
  counted.reset();

  const { fetch } = session("solid");
  const store = createHealthDataStore(fetch, DEMO_ROOT, DEMO_WEBID);
  await store.initialize();
  // What the summary shows once the folders are confirmed private: metrics, medication, doses, goals and diary.
  const [entries, medications, logged, goals, diary] = await Promise.all([
    loadMeasurements(store, dashboardRange(NOW)),
    loadRecords(store, "medications"),
    loadDoses(store, doseRange(NOW)),
    createGoalStore(store).read(),
    createDiaryStore(fetch, DEMO_ROOT, DEMO_WEBID).list(
      { start: new Date("2026-11-05T00:00:00Z"), end: new Date("2026-11-12T00:00:00Z") },
      { cached: true },
    ),
  ]);

  const cards = buildDashboard(entries, NOW);
  expect(cards.find((card) => card.id === "steps")?.latest).toBeDefined();
  expect(medications).toHaveLength(4);
  expect(logged.length).toBeGreaterThan(30);
  expect(goals.steps).toBeGreaterThan(0);
  expect(diary.length).toBeGreaterThan(0);
  // The diary keeps one document per entry; only their number may add trips.
  const isEntry = (request: string) => /\/diary\/\d{4}-\d{2}\/[^/]+\.ttl$/.test(request);
  const entryReads = counted.trips.flat().filter(isEntry).length;
  const other = counted.trips.filter((trip) => !trip.every(isEntry));
  expect(other.length).toBeLessThanOrEqual(9);
  expect(counted.trips.length - other.length).toBeLessThanOrEqual(Math.ceil(entryReads / 12));
  expect(repeatedReads(counted.trips)).toEqual([]);
  // Folders that are already there and private are only checked.
  expect(counted.trips.flat().filter((request) => request.startsWith("PUT "))).toEqual([]);
});
