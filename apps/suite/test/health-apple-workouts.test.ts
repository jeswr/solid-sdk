// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createHash } from "node:crypto";
import { NS } from "@jeswr/suite-vocab";
import { LiteralFrom, OptionalAs } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import { healthHref } from "../src/apps/health/lib/address";
import {
  deleteAppleWorkout,
  MOST_IN_A_YEAR,
  saveAppleWorkouts,
  undoAppleWorkouts,
} from "../src/apps/health/lib/data/apple-workouts";
import { importHealth, PartialImportError } from "../src/apps/health/lib/data/import";
import {
  kindOf,
  labelImportedWorkout,
  SOMETHING_ELSE,
} from "../src/apps/health/lib/data/own-workouts";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { UnansweredDeleteError } from "../src/apps/health/lib/data/unanswered-delete";
import { countedWorkouts, secondsOf, workoutName } from "../src/apps/health/lib/data/workout-stats";
import { deleteWorkout, importedId, restoreWorkout } from "../src/apps/health/lib/data/workouts";
import {
  type AppleAttributes,
  type AppleWorkout,
  appleWorkout,
  importAppleHealth,
  WorkoutEnergy,
  type WorkoutSummary,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://apple.test/";
const OWNER = `${ROOT}profile#me`;
const YEAR = `${ROOT}health/workouts/apple-2026.ttl`;
const fingerprint = async (text: string) => createHash("sha256").update(text).digest("hex");

const RUN: AppleAttributes = {
  workoutActivityType: "HKWorkoutActivityTypeRunning",
  duration: "30.5",
  durationUnit: "min",
  sourceName: "Alice's Watch",
  startDate: "2026-12-20 08:01:02 +0000",
  endDate: "2026-12-20 08:41:02 +0000",
};
const element = (name: string, attributes: AppleAttributes, inside = "") =>
  `<${name} ${Object.entries(attributes)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ")}>${inside}</${name}>`;
const travelled = (type: string, sum: string, unit: string) => ({
  type: `HKQuantityTypeIdentifierDistance${type}`,
  sum,
  unit,
});
const READING = `<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Phone" unit="count" value="9" startDate="2026-12-20 08:00:00 +0000"/>`;
/** A run on the watch, the same one on the phone, and a swim the year before. */
const EXPORT = `<HealthData>${READING}${element(
  "Workout",
  RUN,
  // What each part of a workout covered is counted in the whole already.
  `<WorkoutActivity>${element("WorkoutStatistics", travelled("WalkingRunning", "1", "km"))}</WorkoutActivity>` +
    element("WorkoutStatistics", travelled("WalkingRunning", "5.1", "km")) +
    '<WorkoutRoute><FileReference path="/workout-routes/route_1.gpx"/></WorkoutRoute>',
)}${element("Workout", {
  ...RUN,
  sourceName: "Alice's Phone",
  startDate: "2026-12-20 08:02:00 +0000",
  totalDistance: "3.2",
  totalDistanceUnit: "mi",
})}${element("Workout", {
  workoutActivityType: "HKWorkoutActivityTypeSwimming",
  duration: "20",
  durationUnit: "min",
  startDate: "2025-12-31 20:30:00 -0500",
  endDate: "2025-12-31 20:50:00 -0500",
  totalDistance: "1000",
  totalDistanceUnit: "yd",
})}${element("Workout", { ...RUN, startDate: "yesterday" })}</HealthData>`;

async function* chunks(xml: string, size = 40) {
  for (let i = 0; i < xml.length; i += size) yield xml.slice(i, i + size);
}
it("keeps only a workout's own direct route references in file order, outside its identity", async () => {
  const paths = [
    '<FileReference path="/not-a-route.gpx"/>',
    '<WorkoutActivity><WorkoutRoute><FileReference path="/part.gpx"/></WorkoutRoute></WorkoutActivity>',
    '<WorkoutRoute><Other><FileReference path="/nested.gpx"/></Other><FileReference path="/workout-routes/one.gpx"/></WorkoutRoute>',
    '<Other><FileReference path="/another.gpx"/></Other>',
    '<WorkoutRoute><FileReference path="workout-routes/two.gpx"/><FileReference/></WorkoutRoute>',
  ].join("");
  const xml = `<HealthData>${element("Workout", RUN, paths)}${element("Workout", RUN)}</HealthData>`;
  const read: AppleWorkout[] = [];
  await Array.fromAsync(
    importAppleHealth(
      chunks(xml, 3),
      () => "",
      (workout) => {
        if (workout) read.push(workout);
      },
    ),
  );
  expect(read.map((item) => item.routes)).toEqual([
    ["/workout-routes/one.gpx", "/workout-routes/two.gpx", ""],
    [],
  ]);
  expect(read[0]?.identity).toBe(read[1]?.identity);
});
function setup(
  answer: (url: string, method: string) => "refuse" | "lose" | undefined = () => undefined,
) {
  const pod = createDemoPod({ root: ROOT });
  const puts: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const [url, method] = [String(input), init?.method ?? "GET"];
    const what = answer(url, method);
    if (what === "refuse") return new Response(null, { status: 503 });
    if (method === "PUT" && !url.endsWith("/")) puts.push(url);
    const response = await pod.fetch(input, init);
    if (what === "lose") throw new TypeError("Connection lost");
    return response;
  };
  const store = createHealthDataStore(fetch, ROOT, OWNER);
  const run = (options: { preview?: boolean; workouts?: boolean; xml?: string } = {}) =>
    importHealth(store, OWNER, chunks(options.xml ?? EXPORT), {
      preview: options.preview ?? false,
      fingerprint,
      ...(options.workouts === undefined ? {} : { workouts: options.workouts }),
    });
  const all = async () =>
    (await store.loadWorkouts()).sort((a, b) => Number(a.start) - Number(b.start));
  return { store, puts, fetch, run, all };
}

describe("reading a workout from an export", () => {
  const distance = (statistics: AppleAttributes[], over: AppleAttributes = {}) =>
    appleWorkout({ ...RUN, ...over }, statistics).distance;

  it("takes its kind, start, source and the length without the breaks", () => {
    const read = appleWorkout(RUN, []);
    expect(read).toMatchObject({ activity: "Run", name: undefined, source: "Alice's Watch" });
    expect(read.start.toISOString()).toBe("2026-12-20T08:01:02.000Z");
    expect(secondsOf(read)).toBe(30.5 * 60);
    expect(read.distance).toBeUndefined();
  });
  it.each([
    ["90", "s", 90],
    ["1.5", "hr", 5400],
    ["2", "h", 7200],
    // Without a usable length, the times say how long it was.
    ["0", "min", 2400],
    ["10", "fortnight", 2400],
  ])("reads a length of %s %s", (duration, durationUnit, seconds) => {
    expect(secondsOf(appleWorkout({ ...RUN, duration, durationUnit }, []))).toBe(seconds);
  });
  it.each([
    ["5.1", "km", 5100],
    ["1", "mi", 1609.344],
    ["1000", "yd", 914.4],
    ["100", "ft", 30.48],
    ["400", "m", 400],
    ["250", "cm", 2.5],
    ["0", "km", undefined],
    ["Infinity", "km", undefined],
    ["5", "league", undefined],
  ])("converts a distance of %s %s", (amount, unit, metres) => {
    expect(distance([], { totalDistance: amount, totalDistanceUnit: unit })).toBe(metres);
    expect(distance([travelled("WalkingRunning", amount, unit)])).toBe(metres);
  });
  it.each([
    ["312.5", "kcal", 312.5],
    ["312", "Cal", 312],
    ["1046", "kJ", 250],
    ["4184", "J", 1],
    ["0", "kcal", undefined],
    ["-5", "kcal", undefined],
    ["many", "kcal", undefined],
    // A small calorie, or a unit that Apple adds later, is no kilocalorie.
    ["300", "cal", undefined],
  ])("reads %s %s as calories, in an older and a newer export", (sum, unit, calories) => {
    const older = { ...RUN, totalEnergyBurned: sum, totalEnergyBurnedUnit: unit };
    expect(appleWorkout(older, []).calories).toBe(calories);
    const newer = [
      { type: "HKQuantityTypeIdentifierBasalEnergyBurned", sum: "50", unit: "kcal" },
      { type: "HKQuantityTypeIdentifierActiveEnergyBurned", sum, unit },
    ];
    const read = appleWorkout(RUN, newer);
    expect(read.calories).toBe(calories);
    expect(read.identity).toBe(appleWorkout(RUN, []).identity);
    expect(appleWorkout(older, []).identity).toBe(read.identity);
  });
  it("tells the distance that was meant from others beside it", () => {
    const both = [travelled("WalkingRunning", "0.4", "km"), travelled("Cycling", "20", "km")];
    const ride = { workoutActivityType: "HKWorkoutActivityTypeCycling" };
    expect(distance(both)).toBe(400);
    expect(distance(both, ride)).toBe(20_000);
    expect(distance(both, { workoutActivityType: "HKWorkoutActivityTypeSwimBikeRun" })).toBe(
      20_400,
    );
    expect(distance(both, { workoutActivityType: "HKWorkoutActivityTypeOther" })).toBe(20_000);
    expect(
      distance([{ type: "HKQuantityTypeIdentifierActiveEnergyBurned", sum: "9", unit: "km" }, {}]),
    ).toBeUndefined();
  });
  it.each([
    ["Running", "Run"],
    ["Walking", "Walk"],
    ["Hiking", "Hike"],
    ["Cycling", "Ride"],
    ["Soccer", "Football"],
    ["FunctionalStrengthTraining", "Strength training"],
    ["StairClimbing", "Stair climbing"],
    ["SomethingApple2030Added", "Something apple2030 added"],
    ["Other", "Workout"],
    ["(rawValue: 3000)", "Workout"],
  ])("names %s %s", (type, name) => {
    const read = appleWorkout({ ...RUN, workoutActivityType: `HKWorkoutActivityType${type}` }, []);
    expect(workoutName(read)).toBe(name);
  });
  it("uses Health's own kinds where it has them", () => {
    for (const type of ["Swimming", "Rowing", "Yoga", "Pilates", "Dance", "Soccer", "Tennis"])
      expect(
        kindOf(appleWorkout({ ...RUN, workoutActivityType: `HKWorkoutActivityType${type}` }, []))
          .kind,
      ).not.toBe(SOMETHING_ELSE);
  });
  it.each([
    [{ startDate: undefined }],
    [{ startDate: "20/12/2026" }],
    [{ endDate: "soon" }],
    [{ duration: undefined, endDate: undefined }],
    [{ duration: undefined, endDate: RUN.startDate }],
    [{ duration: "1e300" }],
    [{ duration: "1e11" }],
    [{ startDate: "-000001-01-01T00:00:00Z" }],
  ])("refuses one without a usable time: %o", (over) => {
    expect(() => appleWorkout({ ...RUN, ...over }, [])).toThrow(TypeError);
  });
  it("knows it again in another time zone, an older form and without a type or source", () => {
    const again = appleWorkout(
      {
        ...RUN,
        startDate: "2026-12-20 10:01:02 +0200",
        endDate: "2026-12-20 10:41:02 +0200",
        totalDistance: "5.1",
        totalDistanceUnit: "km",
        device: "<<HKDevice: 0x1>, name:Apple Watch>",
      },
      [],
    );
    expect(again.identity).toBe(appleWorkout(RUN, []).identity);
    const bare = { startDate: RUN.startDate, duration: "1", durationUnit: "min" };
    expect(appleWorkout(bare, [])).toMatchObject({ activity: "Other", source: "Apple Health" });
  });
  it("doesn't mind workouts when nobody asks for them", async () => {
    const readings = await Array.fromAsync(importAppleHealth(chunks(EXPORT), () => `${ROOT}#a`));
    expect(readings).toHaveLength(1);
  });
});

it("previews how many workouts there are and when, without saving any", async () => {
  const { run, puts } = setup();
  expect(await run({ preview: true })).toMatchObject({
    samplesRead: 1,
    workouts: {
      read: 3,
      unreadable: 1,
      start: "2026-01-01T01:30:00.000Z",
      end: "2026-12-20T08:02:00.000Z",
      written: 0,
    },
  });
  expect(puts).toEqual([]);
});
it("finds the dates in any order, and counts a workout that is there twice once", async () => {
  const { run } = setup();
  const at = (startDate: string) =>
    element("Workout", { ...RUN, startDate, endDate: startDate.replace(" 08", " 09") });
  const xml = `<HealthData>${at("2026-05-01 08:00:00 +0000")}${at("2024-05-01 08:00:00 +0000")}${at("2026-05-01 08:00:00 +0000")}</HealthData>`;
  expect((await run({ preview: true, xml })).workouts).toMatchObject({
    read: 2,
    start: "2024-05-01T08:00:00.000Z",
    end: "2026-05-01T08:00:00.000Z",
  });
});
it("saves them a year to a document, once, and counts one recorded twice once", async () => {
  const { run, all, puts, store } = setup();
  const first = await run();
  expect(first.workouts).toMatchObject({ written: 3, known: 0, leftOut: 0, tooMany: 0 });
  // One document, and one write: the swim was the year before only where the phone was.
  expect(puts.filter((url) => /\/workouts\/apple/.test(url))).toEqual([YEAR]);
  const saved = await all();
  expect(
    saved.map(({ activity, name, distance, source }) => [activity, name, distance, source]),
  ).toEqual([
    ["Other", "Swimming", 914.4, "Apple Health"],
    ["Run", undefined, 5100, "Alice's Watch"],
    ["Run", undefined, 5149.9008, "Alice's Phone"],
  ]);
  expect(countedWorkouts(saved)).toHaveLength(2);
  expect(
    (await store.read("workouts/apple-2026.ttl")).document.workout(saved[0]?.iri as string).patient,
  ).toBe(OWNER);
  expect(healthHref(YEAR, `${ROOT}health/`)).toBe("/health/workouts");
  expect(healthHref(saved[0]?.iri as string, `${ROOT}health/`)).toMatch(/^\/health\/w\//);

  puts.length = 0;
  expect((await run()).workouts).toMatchObject({ written: 0, known: 3, saved: [] });
  expect(puts).toEqual([]);
});
it("leaves them out when asked to", async () => {
  const { run, all } = setup();
  expect(await run({ workouts: false })).toMatchObject({
    samplesWritten: 1,
    workouts: { read: 3, written: 0 },
  });
  expect(await all()).toEqual([]);
});
it("deletes one for good, brings it back as it was, and says when it had changed", async () => {
  const { run, all, store, fetch } = setup();
  await run();
  const [swim, watch] = (await all()) as [WorkoutSummary, WorkoutSummary];
  await labelImportedWorkout(store, watch, {
    kind: kindOf(watch).kind,
    name: "Frosty run",
    note: "Icy",
  });
  await expect(deleteWorkout(store, watch, fetch)).rejects.toMatchObject({ status: 412 });
  const named = (await all())[1] as WorkoutSummary;
  expect(named).toMatchObject({ iri: watch.iri, name: "Frosty run", note: "Icy" });

  const gone = await deleteWorkout(store, named, fetch);
  expect(gone.id).toBe(importedId(store, named));
  expect(await all()).toHaveLength(2);
  expect((await run()).workouts).toMatchObject({ written: 0, known: 2, leftOut: 1 });
  expect(await all()).toHaveLength(2);
  // Deleted already, there is nothing to undo.
  expect((await deleteWorkout(store, named, fetch)).xml).toBeNull();

  await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
  await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
  expect(await all()).toHaveLength(3);
  expect((await all())[1]).toEqual(named);
  expect((await run()).workouts).toMatchObject({ known: 3, leftOut: 0 });
  expect(swim.name).toBe("Swimming");
});
/** The same export from a phone that says what the run on the watch burned. */
const WITH_CALORIES = EXPORT.replace(
  "<WorkoutRoute>",
  '<WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="312.5" unit="kcal"/><WorkoutRoute>',
);
it("saves the calories as other imports write them, and keeps them", async () => {
  const { run, all, puts, store, fetch } = setup();
  await run({ xml: WITH_CALORIES });
  const watch = (await all())[1] as WorkoutSummary;
  expect((await all()).map(({ calories }) => calories)).toEqual([undefined, 312.5, undefined]);
  const { document } = await store.read("workouts/apple-2026.ttl");
  const said = [...document].filter(({ predicate }) => predicate.value.endsWith("/calories"));
  expect(said.map(({ subject, object }) => [subject.value, object.value])).toEqual([
    [watch.iri, "312.5 kcal"],
  ]);
  puts.length = 0;
  // Neither the same file nor one that doesn't have them writes anything.
  expect((await run({ xml: WITH_CALORIES })).workouts).toMatchObject({ written: 0, known: 3 });
  expect((await run()).workouts).toMatchObject({ written: 0, known: 3 });
  expect(puts).toEqual([]);
  const gone = await deleteWorkout(store, watch, fetch);
  await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
  expect((await all())[1]).toEqual(watch);
});
it("gives workouts that were saved without calories theirs, and changes nothing else", async () => {
  const { run, all, puts, store, fetch } = setup();
  const first = await run();
  const [, watch, phone] = (await all()) as [WorkoutSummary, WorkoutSummary, WorkoutSummary];
  await labelImportedWorkout(store, watch, {
    kind: kindOf(watch).kind,
    name: "Frosty run",
    note: "Icy",
  });
  await deleteWorkout(store, phone, fetch);
  const before = await all();
  puts.length = 0;
  const retry = (await run({ xml: WITH_CALORIES })).workouts;
  expect(retry).toMatchObject({
    written: 0,
    known: 2,
    leftOut: 1,
    saved: [],
  });
  expect(puts).toEqual([YEAR]);
  const [swim, run2] = before as [WorkoutSummary, WorkoutSummary];
  expect(await all()).toEqual([swim, { ...run2, calories: 312.5 }]);
  // Both passes belong to this import. Undo needs the receipt for the calorie fill too.
  await labelImportedWorkout(store, run2, { kind: kindOf(watch).kind, name: "", note: "" });
  expect(await undoAppleWorkouts(store, first.workouts.saved, retry.filled)).toBe(1);
  expect(await all()).toEqual([]);
});
it("never replaces another app's energy in an unfamiliar format", async () => {
  const { run, all, store, puts } = setup();
  const { workouts } = await run();
  const watch = (await all())[1] as WorkoutSummary;
  const { document, etag } = await store.read(YEAR);
  const energy = new WorkoutEnergy(watch.iri, document, DataFactory);
  OptionalAs.object(energy, `${NS.SCHEMA}calories`, "900 kJ", LiteralFrom.string);
  await store.write(YEAR, document, { etag: etag as string });
  puts.length = 0;
  expect((await run({ xml: WITH_CALORIES })).workouts.filled).toEqual([]);
  expect(puts).toEqual([]);
  expect(await undoAppleWorkouts(store, workouts.saved)).toBe(1);
  expect(await all()).toEqual([watch]);
  expect(
    new WorkoutEnergy(watch.iri, (await store.read(YEAR)).document, DataFactory).hasValue,
  ).toBe(true);
});

it("undoes calories added to an older workout without undoing the owner's later note", async () => {
  const { run, all, store, puts } = setup();
  await run();
  const progress = await run({ xml: WITH_CALORIES });
  const { workouts } = progress;
  expect(new PartialImportError(progress, new Error()).message).toContain(
    "Import stopped. 1 workout update saved.",
  );
  const watch = (await all())[1] as WorkoutSummary;
  expect(workouts.filled).toEqual([{ iri: watch.iri, calories: 312.5 }]);
  expect((await run({ xml: WITH_CALORIES })).workouts.filled).toEqual([]);
  await labelImportedWorkout(store, watch, {
    kind: kindOf(watch).kind,
    name: "Mine",
    note: "Windy",
  });
  const edited = await all();
  puts.length = 0;
  expect(await undoAppleWorkouts(store, workouts.saved, workouts.filled)).toBe(0);
  expect(await all()).toEqual(edited.map((item) => ({ ...item, calories: undefined })));
  expect(await undoAppleWorkouts(store, workouts.saved, workouts.filled)).toBe(0);
  expect(puts).toEqual([YEAR]);
});

it.each([
  true,
  false,
])("keeps a replacement calorie value or deletion after an update (lost reply: %s)", async (interrupted) => {
  let lost = false;
  const { run, all, store, fetch } = setup((url, method) =>
    lost && method === "PUT" && url === YEAR ? "lose" : undefined,
  );
  await run();
  lost = interrupted;
  const stopped = interrupted
    ? await run({ xml: WITH_CALORIES }).then(
        () => expect.fail("The response was lost"),
        (error: PartialImportError) => error.progress.workouts,
      )
    : (await run({ xml: WITH_CALORIES })).workouts;
  lost = false;
  const watch = (await all())[1] as WorkoutSummary;
  expect(watch.calories).toBe(312.5);
  expect(stopped.filled).toEqual(interrupted ? [] : [{ iri: watch.iri, calories: 312.5 }]);
  expect(stopped.updated).toBe(interrupted ? 0 : 1);
  const { document, etag } = await store.read(YEAR);
  new WorkoutEnergy(watch.iri, document, DataFactory).kilocalories = 99;
  await store.write(YEAR, document, { etag: etag as string });
  const undo = () => undoAppleWorkouts(store, stopped.saved, stopped.filled);
  expect(await undo()).toBe(interrupted ? 0 : 1);
  expect((await all())[1]?.calories).toBe(99);
  await deleteWorkout(store, watch, fetch);
  expect(await undo()).toBe(interrupted ? 0 : 1);
  expect(await all()).toHaveLength(2);
});

it("undoes an import, except what was changed or deleted since", async () => {
  const { run, all, store, fetch } = setup();
  const { workouts } = await run();
  const [swim, watch, phone] = (await all()) as [WorkoutSummary, WorkoutSummary, WorkoutSummary];
  await labelImportedWorkout(store, watch, { kind: kindOf(watch).kind, name: "Mine", note: "" });
  await deleteWorkout(store, phone, fetch);
  expect(await undoAppleWorkouts(store, workouts.saved)).toBe(2);
  expect((await all()).map(({ name }) => name)).toEqual(["Mine"]);
  // Again, as after an answer that got lost: the swim is gone and leaves no mark.
  expect(await undoAppleWorkouts(store, workouts.saved)).toBe(2);
  expect((await run()).workouts).toMatchObject({ written: 1, known: 1, leftOut: 1 });
  expect((await all())[0]).toEqual(swim);
});
it("keeps what it may have saved when the answer is lost, and says what was", async () => {
  let failing = true;
  const old = element("Workout", { ...RUN, startDate: "2024-05-01 08:00:00 +0000" });
  const { run, all, store } = setup((url, method) =>
    failing && method === "PUT" && url === YEAR ? "lose" : undefined,
  );
  const xml = EXPORT.replace("<Workout ", `${old}<Workout `);
  const stopped = await run({ xml }).then(
    () => expect.fail("It didn't stop"),
    (error: PartialImportError) => error,
  );
  expect(stopped).toBeInstanceOf(PartialImportError);
  expect(stopped.message).toContain("1 measurement and 1 workout saved.");
  const { workouts } = stopped.progress;
  expect(workouts).toMatchObject({ written: 1 });
  expect(workouts.saved).toHaveLength(1);
  expect(workouts.saved[0]?.start?.getUTCFullYear()).toBe(2024);
  const unconfirmed = (await all()).filter((w) => w.start?.getUTCFullYear() === 2026);
  expect(unconfirmed).toHaveLength(3);
  failing = false;
  expect(await undoAppleWorkouts(store, workouts.saved)).toBe(0);
  expect(await all()).toEqual(unconfirmed);
});

const many = (count: number): AppleWorkout[] =>
  Array.from({ length: count }, (_, index) => ({
    identity: `n${index}`,
    routes: [],
    activity: "Run",
    name: undefined,
    start: new Date(Date.UTC(2026, 0, 1) + index * 60_000),
    end: new Date(Date.UTC(2026, 0, 1) + (index + 1) * 60_000),
    distance: undefined,
    calories: undefined,
    source: "Watch",
  }));
it("stops at what a year's document can hold", { timeout: 60_000 }, async () => {
  const { store } = setup();
  const totals = { added: 0, tooMany: 0 };
  await saveAppleWorkouts(
    store,
    OWNER,
    many(MOST_IN_A_YEAR + 2),
    async (identity) => identity,
    ({ added, tooMany }) => {
      totals.added += added.length;
      totals.tooMany += tooMany;
    },
  );
  expect(totals).toEqual({ added: MOST_IN_A_YEAR, tooMany: 2 });
  expect(await store.loadWorkouts()).toHaveLength(MOST_IN_A_YEAR);
});
it("doesn't delete what an earlier try took, or a workout of another app", async () => {
  const { store } = setup();
  const [workout] = many(1).map((entry) => ({ ...entry, iri: `${YEAR}#apple-x`, gpx: undefined }));
  expect(
    await deleteAppleWorkout(store, "apple-2026.ttl#apple-x", workout as WorkoutSummary),
  ).toBeNull();
  for (const iri of [`${YEAR}#it`, `${ROOT}else/apple-2026.ttl#apple-x`])
    expect(importedId(store, { iri, gpx: undefined })).toBeUndefined();
});

describe("a delete whose answer is lost", () => {
  const imported = async () => {
    const fault: { put?: "refuse" | "lose" | undefined; get?: "refuse" } = {};
    const pod = setup((url, method) =>
      url !== YEAR
        ? undefined
        : method === "PUT"
          ? fault.put
          : method === "GET"
            ? fault.get
            : undefined,
    );
    await pod.run();
    const [, watch] = (await pod.all()) as [WorkoutSummary, WorkoutSummary];
    return { ...pod, fault, watch };
  };
  // It was gone, the message said that nothing had changed, and there was no Undo.
  it("counts as deleted when the workout is gone, and can be undone", async () => {
    const { all, store, fetch, fault, watch } = await imported();
    fault.put = "lose";
    const gone = await deleteWorkout(store, watch, fetch);
    fault.put = undefined;
    expect(await all()).toHaveLength(2);
    await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
    expect((await all())[1]).toEqual(watch);
  });
  it("is a failure when the workout is still there", async () => {
    const { all, store, fetch, fault, watch } = await imported();
    fault.put = "refuse";
    await expect(deleteWorkout(store, watch, fetch)).rejects.toMatchObject({ status: 503 });
    expect(await all()).toHaveLength(3);
  });
  it("hands back the copy when nobody can tell", async () => {
    const { all, store, fetch, fault, watch } = await imported();
    fault.put = "lose";
    const reading = store.read.bind(store);
    let reads = 0;
    vi.spyOn(store, "read").mockImplementation((path) =>
      ++reads > 1 ? Promise.reject(new TypeError("Offline")) : reading(path),
    );
    const error = await deleteWorkout(store, watch, fetch).catch((cause) => cause);
    expect(error).toBeInstanceOf(UnansweredDeleteError);
    vi.restoreAllMocks();
    fault.put = undefined;
    expect(await all()).toHaveLength(2);
    await error.restore();
    expect(await all()).toHaveLength(3);
  });
});
