// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { sampleGpx } from "../src/apps/health/demo/sample";
import { saveAppleWorkouts } from "../src/apps/health/lib/data/apple-workouts";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import { highlights } from "../src/apps/health/lib/data/highlights";
import {
  addWorkout,
  deleteOwnWorkout,
  editWorkout,
  isTooFast,
  kindOf,
  labelImportedWorkout,
  ownWorkoutId,
  SOMETHING_ELSE,
  UnansweredDeleteError,
  WORKOUT_KINDS,
  WorkoutChangedError,
  type WorkoutDraft,
  type WorkoutKind,
} from "../src/apps/health/lib/data/own-workouts";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  countedWorkouts,
  speedOf,
  twins,
  weeklyTotals,
  workoutName,
} from "../src/apps/health/lib/data/workout-stats";
import { importGpx } from "../src/apps/health/lib/data/workouts";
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
  expect(file.records.observations).toMatchObject([
    {
      metric: "exerciseDuration",
      unit: "min",
      value: 30,
      detail: "Workout: Lunch run, Run\nDistance: 5.25 km",
      source: "Manual entry",
    },
  ]);
  // The note belongs to the saved workout and stays out of the shared file.
  expect(JSON.stringify(file.records)).not.toContain("Windy");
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

const INDEX = `${ROOT}health/workouts/run/index.ttl`;
const words = { kind: kind("Hike"), name: " Up the hill ", note: " Muddy " };
async function imported() {
  const made = setup();
  const xml = sampleGpx(new Date("2026-10-28T09:00:00Z"));
  await importGpx(made.store, "run", xml);
  return { ...made, xml, seen: await made.only() };
}
it("changes what an imported workout is called, and nothing that was measured", async () => {
  const { pod, store, only, xml, seen } = await imported();
  const points = async () =>
    (await (await pod.fetch(INDEX)).text()).split("\n").filter((line) => line.includes("sequence"));
  const before = await points();
  expect(before.length).toBeGreaterThan(10);
  await labelImportedWorkout(store, seen, words);
  expect(await only()).toEqual({
    ...seen,
    activity: "Hike",
    name: "Up the hill",
    note: "Muddy",
  });
  expect(await points()).toEqual(before);
  expect(await (await pod.fetch(seen.gpx as string)).text()).toBe(xml);
  // A kind the model has no word for, and nothing said about it.
  await labelImportedWorkout(store, await only(), { kind: kind("Dancing"), name: "x", note: "" });
  const dance = await only();
  expect(dance).toMatchObject({ activity: "Other", name: "Dancing", source: "GPX" });
  expect(dance.note).toBeUndefined();
  // The totals go by what it is now.
  expect(kindOf(dance)).toEqual({ kind: kind("Dancing"), name: "" });
});

it("changes one workout of an Apple Health export, and no other of its year", async () => {
  const { store } = setup();
  const save = async () => {
    let known = 0;
    await saveAppleWorkouts(
      store,
      OWNER,
      ["09", "12"].map((hour) => ({
        identity: hour,
        routes: [],
        activity: "Run" as const,
        name: undefined,
        start: new Date(`2026-10-28T${hour}:00:00Z`),
        end: new Date(`2026-10-28T${hour}:30:00Z`),
        distance: 5000,
        calories: undefined,
        source: "Watch",
      })),
      async (identity) => identity,
      (year) => {
        known += year.known;
      },
    );
    return known;
  };
  expect(await save()).toBe(0);
  const [first, second] = (await store.loadWorkouts()) as [WorkoutSummary, WorkoutSummary];
  await labelImportedWorkout(store, first, words);
  // The same export again leaves what somebody said about it.
  expect(await save()).toBe(2);
  expect(await store.loadWorkouts()).toEqual([
    { ...first, activity: "Hike", name: "Up the hill", note: "Muddy" },
    second,
  ]);
});

it("doesn't replace an imported workout that changed since it was opened", async () => {
  const { store, only, seen } = await imported();
  await labelImportedWorkout(store, seen, words);
  await expect(labelImportedWorkout(store, seen, words)).rejects.toBeInstanceOf(
    WorkoutChangedError,
  );
  const now = await only();
  // Somebody else saves between the check and the save.
  const racing = {
    ...store,
    write: async (...args: Parameters<typeof store.write>) => {
      await labelImportedWorkout(store, now, { ...words, note: "From my phone" });
      return store.write(...args);
    },
  };
  await expect(labelImportedWorkout(racing, now, words)).rejects.toMatchObject({ status: 412 });
  expect((await only()).note).toBe("From my phone");
});

it("refuses words that can't be kept, and workouts Health didn't import", async () => {
  const { pod, store, seen } = await imported();
  const before = await (await pod.fetch(INDEX)).text();
  for (const change of [
    { kind: SOMETHING_ELSE, name: " " },
    { name: "x".repeat(201) },
    { note: "x".repeat(2001) },
  ])
    await expect(labelImportedWorkout(store, seen, { ...words, ...change })).rejects.toThrow(
      "Invalid workout",
    );
  await expect(
    labelImportedWorkout(store, { ...seen, iri: `${ROOT}health/workouts.ttl#a` }, words),
  ).rejects.toThrow("can't be changed here");
  await expect(editWorkout(store, seen, draft())).rejects.toThrow("can't be changed here");
  expect(await (await pod.fetch(INDEX)).text()).toBe(before);
});

// The delete had gone through, but Health said it hadn't and offered no way to undo it.
it("deletes a workout whose answer was lost, and still puts it back", async () => {
  let lose: "none" | "answer" | "everything" | "delete" = "none";
  let status = 503;
  const { pod, store, only } = setup((fetch) => async (input, init) => {
    if (String(input) !== FILE || lose === "none") return fetch(input, init);
    if (init?.method === "DELETE") {
      if (lose === "delete") return new Response(null, { status });
      await fetch(input, init);
      throw new TypeError("Failed to fetch");
    }
    if (lose === "everything") throw new TypeError("Failed to fetch");
    return fetch(input, init);
  });
  await addWorkout(store, OWNER, "mine", draft());
  const seen = await only();
  // The server did nothing: it is still there, and deleting it failed.
  lose = "delete";
  await expect(deleteOwnWorkout(store, seen)).rejects.toMatchObject({ status: 503 });
  status = 403;
  await expect(deleteOwnWorkout(store, seen)).rejects.toMatchObject({ status: 403 });
  lose = "answer";
  const undo = await deleteOwnWorkout(store, seen);
  expect(pod.has(FILE)).toBe(false);
  await undo();
  expect(await only()).toEqual(seen);
  // Not even the check gets through, so nobody can say. What it was is kept all the same.
  const read = store.read;
  const failing = {
    ...store,
    read: async (path: string) => {
      const found = await read(path);
      lose = "everything";
      return found;
    },
  };
  const error = await deleteOwnWorkout(failing, seen).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(UnansweredDeleteError);
  lose = "none";
  expect(pod.has(FILE)).toBe(false);
  await (error as UnansweredDeleteError).restore();
  expect(await only()).toEqual(seen);
});

const recorded = (
  iri: string,
  from: string,
  to: string,
  change: Partial<WorkoutSummary> = {},
): WorkoutSummary => ({
  iri,
  name: undefined,
  activity: "Run",
  start: new Date(`2026-10-28T${from}:00Z`),
  end: new Date(`2026-10-28T${to}:00Z`),
  distance: undefined,
  gpx: undefined,
  source: "Manual entry",
  ...change,
});

it("counts a workout recorded twice once, by the record that says most", () => {
  const typed = recorded("typed", "12:00", "12:30", { distance: 5000 });
  const file = recorded("file", "12:03", "12:29", { distance: 5210, gpx: "route", source: "GPX" });
  const bare = recorded("bare", "12:01", "12:31");
  const now = new Date("2026-10-30T12:00:00Z");
  expect(countedWorkouts([typed, bare, file])).toEqual([file]);
  expect(weeklyTotals([typed, file], now).at(-1)).toMatchObject({ metres: 5210, count: 1 });
  expect(highlights([], {}, [typed, file], now)[0]?.text).toBe("1 workout in the last 7 days");
  expect(twins([typed, file]).get("typed")).toEqual({ other: file, once: true });
  expect(twins([typed, file]).get("file")).toEqual({ other: typed, once: true });
});

it("counts both when two workouts at once may be different ones", () => {
  const run = recorded("run", "12:00", "12:30");
  const both = (other: WorkoutSummary) => {
    expect(countedWorkouts([run, other])).toHaveLength(2);
    return twins([other, run]).get("run");
  };
  const different = [
    // Another kind, another start, and another length.
    recorded("other", "12:00", "12:30", { activity: "Ride" }),
    recorded("other", "12:10", "12:40"),
    recorded("other", "12:00", "13:30"),
    recorded("other", "12:00", "12:30", { activity: "Other", name: "Padel" }),
    recorded("other", "12:00", "12:30", { activity: "Other" }),
    recorded("other", "12:00", "12:30", { activity: undefined }),
  ];
  for (const other of different) expect(both(other)).toEqual({ other, once: false });
  // One after the other, barely together, or without a length: nothing to point out.
  expect(both(recorded("next", "12:30", "13:00"))).toBeUndefined();
  expect(both(recorded("late", "12:20", "12:50"))).toBeUndefined();
  expect(both({ ...run, iri: "open", end: undefined })).toBeUndefined();
  // Something without a kind of its own is known by its name.
  const padel = (iri: string, name: string) =>
    recorded(iri, "12:00", "12:30", { activity: "Other", name });
  expect(countedWorkouts([padel("a", "Padel"), padel("b", "padel ")])).toHaveLength(1);
  // The record of the same workout is pointed out before that of another one.
  const same = recorded("same", "12:01", "12:30");
  const ride = different[0] as WorkoutSummary;
  expect(twins([same, run, ride]).get("run")?.other).toBe(same);
  expect(twins([ride, run, same]).get("run")?.other).toBe(same);
});
