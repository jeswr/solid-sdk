// AUTHORED-BY Claude Fable 5.2
/** Apple Health export edges: sparse workout attributes, duration units, dates and caps. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import { type FileImportAdapter, type ImportFile, MAX_FILE_BYTES } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, ExerciseAction } from "../core/vocab.js";
import { appleHealthFileAdapter, MAX_APPLE_HEALTH_BYTES, parseAppleDate } from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/apple-health/health/workouts.ttl`;
const xml = (body: string) => memoryFile("export.xml", `<HealthData>${body}</HealthData>`);
const workouts = async (body: string, adapter = appleHealthFileAdapter) => {
  const { pod } = await fileImport(adapter, xml(body));
  return things(pod.dataset(DOC), CLASSES.ExerciseAction, ExerciseAction)
    .map((w) => `${w.name}|${w.startTime?.toISOString() ?? "-"}|${w.duration ?? "-"}`)
    .sort();
};

describe("apple date parser", () => {
  it("accepts an hour-only offset and refuses impossible timestamps", () => {
    expect(parseAppleDate("2023-02-15 07:00:00 +01")?.toISOString()).toBe(
      "2023-02-15T06:00:00.000Z",
    );
    expect(parseAppleDate("2023-13-45 25:00:00 +0000")).toBeUndefined();
    expect(parseAppleDate("2023-02-15 07:00:00")).toBeUndefined();
    expect(parseAppleDate("")).toBeUndefined();
  });
});

describe("apple-health file import", () => {
  it("honours the duration unit and renders hours, minutes and seconds", async () => {
    expect(
      await workouts(
        `<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="3725" durationUnit="s"/>
         <Workout workoutActivityType="HKWorkoutActivityTypeYoga" duration="90" durationUnit="sec"/>
         <Workout workoutActivityType="HKWorkoutActivityTypeHiking" duration="120"/>
         <Workout workoutActivityType="HKWorkoutActivityTypeRowing" duration="0" durationUnit="min"/>`,
      ),
    ).toEqual(["Hiking|-|PT2H", "Rowing|-|PT0S", "Running|-|PT1H2M5S", "Yoga|-|PT1M30S"]);
  });

  it("keeps a workout with no attributes or an unreadable duration, inventing nothing", async () => {
    expect(
      await workouts(
        `<Workout/>
         <Workout workoutActivityType="HKWorkoutActivityTypeSwimming" duration="long" startDate="2023-02-14 09:00:00 +0000"/>`,
      ),
    ).toEqual(["Swimming|2023-02-14T09:00:00.000Z|-", "Workout|-|-"]);
  });

  it("ignores elements that only share the Workout prefix", async () => {
    expect(
      await workouts(
        `<WorkoutEvent type="HKWorkoutEventTypePause" date="2023-02-14 09:10:00 +0000"/>
         <WorkoutRoute sourceName="Watch"></WorkoutRoute>
         <Workout workoutActivityType="HKWorkoutActivityTypeRunning"/>`,
      ),
    ).toEqual(["Running|-|-"]);
    await expect(
      fileImport(appleHealthFileAdapter, xml(`<WorkoutEvent type="x"/><Record type="y"/>`)),
    ).rejects.toThrow(/No importable records/);
  });

  it("ignores a malformed self-closing Workout tag", async () => {
    expect(
      await workouts(
        `<Workout/ workoutActivityType="HKWorkoutActivityTypeYoga">
         <Workout workoutActivityType="HKWorkoutActivityTypeRunning"/>`,
      ),
    ).toEqual(["Running|-|-"]);
  });

  it("stops at the row cap", async () => {
    const adapter: FileImportAdapter = {
      ...appleHealthFileAdapter,
      importFile: (file, ctx) => appleHealthFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    expect(
      await workouts(
        `<Workout workoutActivityType="HKWorkoutActivityTypeRunning"/>
         <Workout workoutActivityType="HKWorkoutActivityTypeYoga"/>`,
        adapter,
      ),
    ).toEqual(["Running|-|-"]);
  });
});

// AUTHORED-BY Claude Opus 5.6
it("reads an Apple Health file above the shared limit, and refuses one above its own", async () => {
  const workout =
    '<Workout workoutActivityType="HKWorkoutActivityTypeYoga" duration="20" startDate="2026-06-01 07:00:00 +0100"/>';
  const filler = new TextEncoder().encode("<Record/>".repeat(116_508)); // about 1 MiB
  let sent = 0;
  const file: ImportFile = {
    name: "export.xml",
    type: "",
    size: MAX_FILE_BYTES + 1,
    text: () => Promise.reject(new Error("must stream")),
    stream: () =>
      new ReadableStream({
        pull(controller) {
          sent += filler.length;
          controller.enqueue(filler);
          if (sent > MAX_FILE_BYTES) {
            controller.enqueue(new TextEncoder().encode(workout));
            controller.close();
          }
        },
      }),
  };
  const { report } = await fileImport(appleHealthFileAdapter, file);
  expect(report.written).toHaveLength(1);
  await expect(
    fileImport(appleHealthFileAdapter, { ...file, size: MAX_APPLE_HEALTH_BYTES + 1 }),
  ).rejects.toThrow("2 GB");
}, 60_000);
