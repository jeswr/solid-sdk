// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import { loadDashboard } from "../src/apps/health/lib/data/dashboard";
import { createDiaryStore } from "../src/apps/health/lib/data/diary";
import { loadRecords } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { countedPod, repeatedReads } from "./open-round-trips";

const NOW = new Date("2026-11-11T12:00:00Z");

it("reopens the Health summary in twelve round trips, storage discovery included", async () => {
  const { pod, counted, session } = await countedPod(NOW.getTime());
  await ensureSample(session("demo", pod.fetch), NOW);
  counted.reset();

  const { fetch } = session("solid");
  const store = createHealthDataStore(fetch, DEMO_ROOT, DEMO_WEBID);
  await store.initialize();
  // What the summary shows once the folders are confirmed private: metrics, doses, diary.
  const [cards, medications, diary] = await Promise.all([
    loadDashboard(store, NOW),
    loadRecords(store, "medications"),
    createDiaryStore(fetch, DEMO_ROOT, DEMO_WEBID).list(
      { start: new Date("2026-11-05T00:00:00Z"), end: new Date("2026-11-12T00:00:00Z") },
      { cached: true },
    ),
  ]);

  expect(cards.find((card) => card.id === "steps")?.latest).toBeDefined();
  expect(medications).toHaveLength(2);
  expect(diary.length).toBeGreaterThan(0);
  expect(counted.trips.length).toBeLessThanOrEqual(12);
  expect(repeatedReads(counted.trips)).toEqual([]);
  // Folders that are already there and private are only checked.
  expect(counted.trips.flat().filter((request) => request.startsWith("PUT "))).toEqual([]);
});
