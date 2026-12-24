// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import { highlights } from "../src/apps/health/lib/data/highlights";
import {
  addWorkout,
  deleteOwnWorkout,
  editWorkout,
  isTooFast,
  kindOf,
  ownWorkoutId,
  SOMETHING_ELSE,
  WORKOUT_KINDS,
  WorkoutChangedError,
  type WorkoutDraft,
  type WorkoutKind,
} from "../src/apps/health/lib/data/own-workouts";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { speedOf, weeklyTotals, workoutName } from "../src/apps/health/lib/data/workout-stats";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://own-workouts.test/";
const OWNER = `${ROOT}profile#me`;
const FILE = `${ROOT}health/workouts/mine.ttl`;
const kind = (label: string) => WORKOUT_KINDS.find((entry) => entry.label === label) as WorkoutKind;
const draft = (change: Partial<WorkoutDraft> = {}): WorkoutDraft => ({
  kind: kind("Run"),
  name: "Lunch run",
  start: new Date("2026-10-28T12:00:00Z"),
  seconds: 1800,
  metres: 5250,
  note: "Windy",
  ...change,
});
type Fetch = typeof globalThis.fetch;
function setup(wrap: (fetch: Fetch) => Fetch = (fetch) => fetch) {
  const pod = createDemoPod({ root: ROOT });
  const store = createHealthDataStore(wrap(pod.fetch), ROOT, OWNER);
  const only = async () => {
    const list = await store.loadWorkouts();
    expect(list).toHaveLength(1);
    return list[0] as WorkoutSummary;
  };
  const text = async () => (await pod.fetch(FILE)).text();
  return { pod, store, only, text };
}

it("keeps a workout in the shape an imported one has, without a route", async () => {
  const { store, only, text } = setup();
  await addWorkout(store, OWNER, "mine", draft({ name: " Lunch run ", note: " Windy " }));
  const saved = await only();
  expect(saved).toMatchObject({
    iri: `${FILE}#it`,
    name: "Lunch run",
    activity: "Run",
    start: new Date("2026-10-28T12:00:00Z"),
    end: new Date("2026-10-28T12:30:00Z"),
    distance: 5250,
    gpx: undefined,
    source: "Manual entry",
    note: "Windy",
  });
  expect(ownWorkoutId(store, saved)).toBe("mine");
  expect(await text()).toContain(OWNER);
  // It counts wherever an imported one does.
  const now = new Date("2026-10-30T12:00:00Z");
  expect(weeklyTotals([saved], now).at(-1)).toMatchObject({
    metres: 5250,
    seconds: 1800,
    count: 1,
  });
  expect(highlights([], {}, [saved], now)[0]?.text).toBe("1 workout in the last 7 days");
  const file = toFhirRecords([], [], [], [], [], [saved]);
  expect(JSON.stringify(file.records)).toContain(
    "Workout: Lunch run, Run\\nDistance: 5.25 km\\nWindy",
  );
});

it("stores a kind the model has no word for by its name", async () => {
  const { store, only } = setup();
  await addWorkout(
    store,
    OWNER,
    "mine",
    draft({ kind: kind("Yoga"), name: "", metres: null, note: "" }),
  );
  const yoga = await only();
  expect(yoga).toMatchObject({ activity: "Other", name: "Yoga" });
  expect(yoga.distance).toBeUndefined();
  expect(yoga.note).toBeUndefined();
  expect(kindOf(yoga)).toEqual({ kind: kind("Yoga"), name: "" });
  // "Other" says nothing to anybody.
  const file = JSON.stringify(toFhirRecords([], [], [], [], [], [yoga]).records);
  expect(file).toContain('"Workout: Yoga"');
  const now = new Date("2026-10-30T12:00:00Z");
  expect(highlights([], {}, [yoga], now)[0]?.detail).toBe("30 min in total.");
});

it("knows the kind of any workout", () => {
  expect(kindOf({ activity: "Run", name: undefined })).toEqual({ kind: kind("Run"), name: "" });
  expect(kindOf({ activity: "Ride", name: "Commute" })).toEqual({
    kind: kind("Ride"),
    name: "Commute",
  });
  expect(kindOf({ activity: "Other", name: "Padel" })).toEqual({
    kind: SOMETHING_ELSE,
    name: "Padel",
  });
  expect(workoutName({ activity: "Other", name: undefined })).toBe("Workout");
  expect(workoutName({ activity: "Run", name: undefined })).toBe("Run");
});

it("says how fast in the way that suits what was done", () => {
  const speed = (activity: string, distance: number | undefined, name?: string) =>
    speedOf({
      iri: "",
      gpx: undefined,
      source: undefined,
      name,
      activity,
      distance,
      start: new Date("2026-10-28T12:00:00Z"),
      end: new Date("2026-10-28T13:00:00Z"),
    });
  expect(speed("Run", 10_000)).toEqual({ label: "Average pace", text: "6:00 /km" });
  expect(speed("Ride", 24_300)).toEqual({ label: "Average speed", text: "24.3 km/h" });
  expect(speed("Other", 2000, "Swimming")).toEqual({
    label: "Average pace",
    text: "3:00 /100 m",
  });
  expect(speed("Run", undefined)).toBeNull();
});

it("asks about a speed nobody keeps up", () => {
  expect(isTooFast(draft())).toBe(false);
  expect(isTooFast(draft({ metres: 52_500 }))).toBe(true);
  expect(isTooFast(draft({ metres: null }))).toBe(false);
});

it("refuses what can't be a workout", async () => {
  const { pod, store } = setup();
  const bad: Partial<WorkoutDraft>[] = [
    { start: new Date(Number.NaN) },
    { seconds: 0 },
    { seconds: 25 * 3600 },
    { start: new Date(Date.now() - 60_000) },
    { metres: 0 },
    { metres: Number.NaN },
    { kind: SOMETHING_ELSE, name: "  " },
    { name: "x".repeat(201) },
    { note: "x".repeat(2001) },
  ];
  for (const change of bad)
    await expect(addWorkout(store, OWNER, "mine", draft(change))).rejects.toThrow(
      "Invalid workout",
    );
  expect(pod.has(FILE)).toBe(false);
});

it("saves a workout once when the answer to the first try was lost", async () => {
  let lose = true;
  const { store, only } = setup((fetch) => async (input, init) => {
    const answer = await fetch(input, init);
    if (init?.method === "PUT" && String(input) === FILE && lose) {
      lose = false;
      return new Response(null, { status: 503 });
    }
    return answer;
  });
  await expect(addWorkout(store, OWNER, "mine", draft())).rejects.toThrow();
  await addWorkout(store, OWNER, "mine", draft({ metres: 6000, name: "" }));
  expect(await only()).toMatchObject({ distance: 6000, name: undefined });
});

it("doesn't hide why a workout couldn't be saved", async () => {
  const { store } = setup((fetch) => async (input, init) => {
    if (init?.method === "PUT" && String(input) === FILE)
      return new Response(null, { status: 412 });
    return fetch(input, init);
  });
  await expect(addWorkout(store, OWNER, "mine", draft())).rejects.toMatchObject({ status: 412 });
});

it("changes a workout, and keeps what Health doesn't know about it", async () => {
  const { pod, store, only, text } = setup();
  await addWorkout(store, OWNER, "mine", draft());
  await pod.fetch(FILE, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${await text()}\n<${FILE}#it> <http://www.w3.org/2000/01/rdf-schema#seeAlso> <https://a.test/> .`,
  });
  await editWorkout(
    store,
    await only(),
    draft({ kind: kind("Pilates"), name: "ignored", metres: null, seconds: 3600, note: "" }),
  );
  const changed = await only();
  expect(changed).toMatchObject({
    name: "Pilates",
    activity: "Other",
    end: new Date("2026-10-28T13:00:00Z"),
  });
  expect(changed.distance).toBeUndefined();
  expect(changed.note).toBeUndefined();
  expect(await text()).toContain("https://a.test/");
});

it("doesn't replace or delete a workout that changed since it was opened", async () => {
  const { store, only } = setup();
  await addWorkout(store, OWNER, "mine", draft());
  const seen = await only();
  await editWorkout(store, seen, draft({ note: "From my phone" }));
  await expect(editWorkout(store, seen, draft())).rejects.toBeInstanceOf(WorkoutChangedError);
  await expect(deleteOwnWorkout(store, seen)).rejects.toMatchObject({ status: 412 });
  const now = await only();
  expect(now.note).toBe("From my phone");
  await deleteOwnWorkout(store, now);
  await expect(editWorkout(store, now, draft())).rejects.toBeInstanceOf(WorkoutChangedError);
});

it("deletes a workout and puts it back as it was, once", async () => {
  const { pod, store, only } = setup();
  await addWorkout(store, OWNER, "mine", draft());
  const seen = await only();
  const undo = await deleteOwnWorkout(store, seen);
  expect(pod.has(FILE)).toBe(false);
  expect(await store.loadWorkouts()).toEqual([]);
  await undo();
  expect(await only()).toEqual(seen);
  // Pressed again after the workout was changed.
  await editWorkout(store, seen, draft({ note: "Later" }));
  await undo();
  expect((await only()).note).toBe("Later");
});

it("says so when a deleted workout can't be put back", async () => {
  let offline = false;
  const { store, only } = setup((fetch) => async (input, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    return fetch(input, init);
  });
  await addWorkout(store, OWNER, "mine", draft());
  const undo = await deleteOwnWorkout(store, await only());
  offline = true;
  await expect(undo()).rejects.toThrow("Not saved");
});

it("needs a version to change a workout safely", async () => {
  let bare = false;
  const { store, only } = setup((fetch) => async (input, init) => {
    const answer = await fetch(input, init);
    if (!bare || String(input) !== FILE) return answer;
    const headers = new Headers(answer.headers);
    headers.delete("etag");
    return new Response(await answer.text(), { status: answer.status, headers });
  });
  await addWorkout(store, OWNER, "mine", draft());
  const seen = await only();
  bare = true;
  await expect(editWorkout(store, seen, draft())).rejects.toThrow("ETag");
});

it("leaves workouts from elsewhere alone", async () => {
  const { store } = setup();
  const own = { iri: `${FILE}#it`, gpx: undefined, source: "Manual entry" };
  expect(ownWorkoutId(store, own)).toBe("mine");
  for (const other of [
    { ...own, gpx: `${ROOT}health/workouts/mine/route.gpx` },
    { ...own, source: "Watch" },
    { ...own, iri: "https://other.test/health/workouts/mine.ttl#it" },
    { ...own, iri: `${ROOT}health/workouts/a/index.ttl#it` },
  ])
    expect(ownWorkoutId(store, other)).toBeUndefined();
  const theirs = { ...own, source: "Watch" } as WorkoutSummary;
  await expect(editWorkout(store, theirs, draft())).rejects.toThrow("can't be changed here");
});
