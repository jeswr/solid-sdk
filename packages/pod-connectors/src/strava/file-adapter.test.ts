// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { STRAVA_CSV, zipOf } from "../../test/export-samples.js";
import { runFileImport } from "../core/file-import.js";
import {
  createStorageMemoryPod,
  demoImport,
  fileImport,
  streamedBytesFile,
  TEST_POD_ROOT,
  testPodWriter,
} from "../core/testing.js";
import { ExerciseAction, TravelAction } from "../core/vocab.js";
import { stravaAdapter } from "./adapter.js";
import { parseStravaDate, stravaFileAdapter } from "./file-adapter.js";

const WORKOUTS = `${TEST_POD_ROOT}integrations/strava/fitness/activities.ttl`;
const RIDES = `${TEST_POD_ROOT}integrations/strava/travel/rides.ttl`;
const file = (content: string | Uint8Array, name = "activities.csv") =>
  streamedBytesFile(name, content, 4096);
const HEADER = "Activity ID,Activity Date,Activity Name,Activity Type";

describe("the Strava export", () => {
  it.each([
    "file",
    "ZIP",
    "ZIP of the unpacked folder",
  ])("reads activities from the %s", async (kind) => {
    const { pod, report } = await fileImport(
      stravaFileAdapter,
      file(
        kind === "file"
          ? STRAVA_CSV
          : zipOf({ [kind === "ZIP" ? "activities.csv" : "export_1/activities.csv"]: STRAVA_CSV }),
      ),
    );
    expect(report.categories).toEqual(["health", "mobility"]);
    expect(report.skipped).toBeUndefined();
    const run = new ExerciseAction(`${WORKOUTS}#activity-9001`, pod.dataset(WORKOUTS), DataFactory);
    expect(run.name).toBe("Morning Run");
    expect(run.exerciseType).toBe("Run");
    expect(run.startTime?.toISOString()).toBe("2026-06-01T06:30:00.000Z");
    // The second Distance is metres and Moving Time is seconds.
    expect(run.distance).toBe("5.2 km");
    expect(run.duration).toBe("PT30M0S");
    expect(run.sourceUrl).toBe("https://www.strava.com/activities/9001");
    const ride = new TravelAction(`${RIDES}#activity-9002`, pod.dataset(RIDES), DataFactory);
    expect(ride.name).toBe("Ride home");
    expect(ride.startTime?.toISOString()).toBe("2026-06-02T17:15:00.000Z");
  });

  it("adds to what a live import stored, at the same addresses, and never removes it", async () => {
    const { pod } = await demoImport(stravaAdapter);
    const subjects = () => new Set([...pod.dataset(WORKOUTS)].map((quad) => quad.subject.value));
    const before = subjects();
    const again = STRAVA_CSV.replace("9001,", "11223344,");
    await runFileImport({
      adapter: stravaFileAdapter,
      file: file(again),
      podWriter: testPodWriter(pod, "strava"),
    });
    const after = subjects();
    for (const subject of before) expect(after).toContain(subject);
    // 11223344 is an activity of the live import: still one record, now from the file.
    expect([...after].filter((subject) => subject.endsWith("#activity-11223344"))).toHaveLength(1);
    await runFileImport({
      adapter: stravaFileAdapter,
      file: file(again),
      podWriter: testPodWriter(pod, "strava"),
    });
    expect(subjects()).toEqual(after);
  });

  it("keeps no distance when the unit is unknown, and falls back to elapsed time", async () => {
    const { pod } = await fileImport(
      stravaFileAdapter,
      file(
        `${HEADER},Elapsed Time,Distance\n1,"1 Jun 2026, 06:30:00",,Weight Training,90,3.1\n2,nonsense,Swim,Swim,-4,\n3,nonsense,Rest,,,\n`,
      ),
    );
    const at = (id: number) =>
      new ExerciseAction(`${WORKOUTS}#activity-${id}`, pod.dataset(WORKOUTS), DataFactory);
    expect(at(1)).toMatchObject({
      name: undefined,
      exerciseType: "WeightTraining",
      duration: "PT1M30S",
    });
    expect(at(1).distance).toBeUndefined();
    expect(at(2).startTime).toBeUndefined();
    expect(at(2).duration).toBeUndefined();
    expect(at(3).exerciseType).toBeUndefined();
    expect(pod.dataset(RIDES).size).toBe(0);
  });

  it("counts rows without a usable activity number", async () => {
    const wide = `,${"x,".repeat(20)}`;
    const { report } = await fileImport(
      stravaFileAdapter,
      file(`${HEADER}\n1,,Run,Ride\nabc,,Run,Run\n-1,,Run,Run\n,,,\n"../x",,Run,Run\n2${wide}\n`),
    );
    expect(report.skipped).toBe(5);
    expect(report.written.map(({ url }) => url)).toEqual([RIDES]);
  });

  it("skips a row that ends before the activity's number", async () => {
    const { report } = await fileImport(
      stravaFileAdapter,
      file("Activity Date,Activity Type,Activity ID\n,Run\n,Run,7\n"),
    );
    expect(report.skipped).toBe(1);
    expect(report.written.map(({ url }) => url)).toEqual([WORKOUTS]);
  });

  it("explains a file or ZIP that is not the export", async () => {
    await expect(fileImport(stravaFileAdapter, file("ID,Date\n1,2\n"))).rejects.toThrow(
      "English column names",
    );
    await expect(fileImport(stravaFileAdapter, file(zipOf({ "a.csv": "x" })))).rejects.toThrow(
      "no activities.csv",
    );
    await expect(fileImport(stravaFileAdapter, file(HEADER))).rejects.toThrow("No importable");
  });

  it("stops at the row limit and says so", async () => {
    const pod = await createStorageMemoryPod();
    const report = await runFileImport({
      adapter: {
        ...stravaFileAdapter,
        importFile: (input, ctx) => stravaFileAdapter.importFile(input, { ...ctx, maxRows: 1 }),
      },
      file: file(STRAVA_CSV),
      podWriter: testPodWriter(pod, "strava"),
    });
    expect(report.warnings).toEqual(["Only the first 1 activities were added."]);
    expect(report.written).toHaveLength(1);
  });

  it("reads both date orders as UTC and refuses anything else", () => {
    const iso = (raw?: string) => parseStravaDate(raw)?.toISOString();
    expect(iso("Oct 5, 2023, 12:12:33 AM")).toBe("2023-10-05T00:12:33.000Z");
    expect(iso("Oct 5, 2023, 12:12:33 PM")).toBe("2023-10-05T12:12:33.000Z");
    // Newer browsers and exports put a narrow no-break space before AM.
    expect(iso("Oct 5, 2023, 6:12:33\u202fPM")).toBe("2023-10-05T18:12:33.000Z");
    expect(iso("5 Oct 2023, 18:12:33")).toBe("2023-10-05T18:12:33.000Z");
    for (const bad of [
      undefined,
      "",
      "2023-10-05",
      "Oct 5, 2023, 13:12:33 PM",
      "Oct 5, 2023, 0:12:33 AM",
      "Okt 5, 2023, 6:12:33 AM",
      "Feb 30, 2023, 6:12:33 AM",
      "Oct 5, 1900, 6:12:33 AM",
    ])
      expect(iso(bad), bad).toBeUndefined();
  });
});
