// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { sampleGpx } from "../src/apps/health/demo/sample";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  deleteWorkout,
  hasWorkout,
  importedId,
  importGpx,
  RouteRemovedError,
  restoreWorkout,
} from "../src/apps/health/lib/data/workouts";
import { HealthIoError, type WorkoutSummary } from "../src/apps/health/lib/model";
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
  expect(gone).toMatchObject({ id: "run", xml });
  expect(await store.loadWorkouts()).toEqual([]);
  // The route says where somebody was, so it must not be left behind.
  expect(pod.has(ROUTE)).toBe(false);
  await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
  expect(await store.loadWorkouts()).toEqual([workout]);
});

it("deletes a workout whose route is already gone", async () => {
  const { pod, store, workout } = await setup();
  await pod.fetch(ROUTE, { method: "DELETE" });
  expect(await deleteWorkout(store, workout, pod.fetch)).toMatchObject({ id: "run", xml: null });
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

const INDEX = `${ROOT}health/workouts/run/index.ttl`;
/** The same pod, where some requests get another answer. */
function failing(
  pod: Awaited<ReturnType<typeof setup>>["pod"],
  answer: (method: string, url: string) => Response | undefined | Promise<Response | undefined>,
) {
  const fetch: typeof globalThis.fetch = async (input, init) =>
    (await answer(init?.method ?? "GET", String(input))) ?? pod.fetch(input, init);
  return { fetch, store: createHealthDataStore(fetch, ROOT, `${ROOT}profile#me`) };
}

// The route went first, and was lost for good when deleting the rest then failed.
it("puts the route back when the rest of the workout can't be deleted", async () => {
  const { pod, xml, workout } = await setup();
  const { store, fetch } = failing(pod, (method, url) =>
    method === "DELETE" && url === INDEX ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(deleteWorkout(store, workout, fetch)).rejects.toMatchObject({ status: 503 });
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
  expect(await store.loadWorkouts()).toEqual([workout]);
});

it("puts the route back beside a workout that was changed elsewhere", async () => {
  const { pod, xml, workout } = await setup();
  const { store, fetch } = failing(pod, async (method, url) => {
    if (method === "DELETE" && url === INDEX)
      await pod.fetch(INDEX, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `<${INDEX}#it> <http://schema.org/name> "Changed" .`,
      });
    return undefined;
  });
  await expect(deleteWorkout(store, workout, fetch)).rejects.toMatchObject({ status: 412 });
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
  expect(await (await pod.fetch(INDEX)).text()).toContain("Changed");
});

it("puts the route back when the answer to deleting it was lost", async () => {
  const { pod, xml, workout } = await setup();
  const { store, fetch } = failing(pod, async (method, url) => {
    if (method !== "DELETE" || url !== ROUTE) return undefined;
    await pod.fetch(ROUTE, { method });
    throw new TypeError("Failed to fetch");
  });
  await expect(deleteWorkout(store, workout, fetch)).rejects.toThrow("Failed to fetch");
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
});

it("deletes nothing when deleting the route is refused", async () => {
  const { pod, xml, workout } = await setup();
  const writes: string[] = [];
  const { store, fetch } = failing(pod, (method, url) => {
    if (method === "PUT") writes.push(url);
    return method === "DELETE" ? new Response(null, { status: 403 }) : undefined;
  });
  await expect(deleteWorkout(store, workout, fetch)).rejects.toBeInstanceOf(HealthIoError);
  expect(writes).toEqual([]);
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
});

it("hands over the route when it can't be put back, and restores it later", async () => {
  const { pod, store: working, xml, workout } = await setup();
  let offline = false;
  const { store, fetch } = failing(pod, (method, url) => {
    if (method === "DELETE" && url === INDEX) offline = true;
    if (offline) throw new TypeError("Failed to fetch");
    return undefined;
  });
  const error = await deleteWorkout(store, workout, fetch).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(RouteRemovedError);
  expect(error).toMatchObject({ id: "run", xml });
  expect(pod.has(ROUTE)).toBe(false);
  await restoreWorkout(working, "run", xml, (error as RouteRemovedError).index);
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
  expect(await working.loadWorkouts()).toEqual([workout]);
});

// Undo made the entry from the file again, which took back the name and note somebody gave it.
it("brings a workout back with the name, kind and note it was given", async () => {
  const { pod, store, xml, workout } = await setup();
  const { labelImportedWorkout, WORKOUT_KINDS } = await import(
    "../src/apps/health/lib/data/own-workouts"
  );
  const kind = WORKOUT_KINDS.find(({ label }) => label === "Walk");
  if (!kind) throw new Error("No walk");
  await labelImportedWorkout(store, workout, { kind, name: "With Sam", note: "Windy" });
  const [named] = (await store.loadWorkouts()) as [WorkoutSummary];
  const gone = await deleteWorkout(store, named, pod.fetch);
  expect(await store.loadWorkouts()).toEqual([]);
  await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
  expect(await store.loadWorkouts()).toEqual([
    { ...workout, name: "With Sam", activity: "Walk", note: "Windy" },
  ]);
  expect(await (await pod.fetch(ROUTE)).text()).toBe(xml);
});

it("says so when a workout without a route can't be deleted", async () => {
  const { pod, workout } = await setup();
  await pod.fetch(ROUTE, { method: "DELETE" });
  const { store, fetch } = failing(pod, (method) =>
    method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(deleteWorkout(store, workout, fetch)).rejects.toMatchObject({ status: 503 });
  expect(pod.has(ROUTE)).toBe(false);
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
