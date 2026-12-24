// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { sampleGpx } from "../src/apps/health/demo/sample";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  deleteWorkout,
  hasWorkout,
  importedId,
  importGpx,
} from "../src/apps/health/lib/data/workouts";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://workouts.test/";
const ROUTE = `${ROOT}health/workouts/run/route.gpx`;
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  const store = createHealthDataStore(pod.fetch, ROOT, `${ROOT}profile#me`);
  const xml = sampleGpx(new Date("2026-11-01T09:00:00Z"));
  await importGpx(store, "run", xml);
  const workout = (await store.loadWorkouts())[0] as WorkoutSummary;
  return { pod, store, xml, workout };
}

it("deletes a workout with its route, and brings both back from the file", async () => {
  const { pod, store, xml, workout } = await setup();
  const gone = await deleteWorkout(store, workout, pod.fetch);
  expect(gone).toEqual({ id: "run", xml });
  expect(await store.loadWorkouts()).toEqual([]);
  // The route says where somebody was, so it must not be left behind.
  expect(pod.has(ROUTE)).toBe(false);
  await importGpx(store, gone.id, gone.xml as string);
  expect(await store.loadWorkouts()).toEqual([workout]);
});

it("deletes a workout whose route is already gone", async () => {
  const { pod, store, workout } = await setup();
  await pod.fetch(ROUTE, { method: "DELETE" });
  expect(await deleteWorkout(store, workout, pod.fetch)).toEqual({ id: "run", xml: null });
  expect(await hasWorkout(store, "run")).toBe(false);
});

it("deletes nothing it can't read, or can't tell the version of", async () => {
  const { pod, store, workout } = await setup();
  const answer = (response: () => Response) =>
    deleteWorkout(store, workout, async () => response());
  await expect(answer(() => new Response(null, { status: 500 }))).rejects.toThrow("read");
  await expect(answer(() => new Response("<gpx/>"))).rejects.toThrow("version");
  expect(pod.has(ROUTE)).toBe(true);
  expect(await hasWorkout(store, "run")).toBe(true);
});

it("leaves workouts that another app keeps alone", async () => {
  const { pod, store, workout } = await setup();
  const base = store.base;
  expect(importedId(store, workout)).toBe("run");
  for (const other of [
    { iri: `${base}workouts.ttl#one`, gpx: undefined },
    { iri: `${base}workouts/run/index.ttl#it`, gpx: undefined },
    { iri: `${base}workouts/run/other.ttl#it`, gpx: ROUTE },
    { iri: `${base}workouts/-run/index.ttl#it`, gpx: `${base}workouts/-run/route.gpx` },
  ])
    expect(importedId(store, other)).toBeUndefined();
  await expect(
    deleteWorkout(store, { ...workout, iri: `${base}workouts.ttl#one` }, pod.fetch),
  ).rejects.toThrow("can't be deleted here");
});
