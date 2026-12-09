// AUTHORED-BY Claude Fable 5.2
/**
 * Garmin account-archive edges: signature sniffing of short and non-ZIP streams, invalid and
 * directory entries, observation and record caps across entries, and sparse metric rows.
 * Archives are synthetic and built in memory.
 */
import { HEALTH, HealthObservation } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import { strToU8, zipSync } from "fflate";
import { DataFactory, type Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { ImportFile } from "../core/file-import.js";
import { fileImport, sparseImport, streamedBytesFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, ExerciseAction, TravelAction } from "../core/vocab.js";
import { garminAdapter } from "./adapter.js";
import { GARMIN_ARCHIVE_LIMITS, garminInput, importGarminArchive } from "./archive.js";
import { createGarminFileAdapter, garminFileAdapter } from "./file-adapter.js";
import { vocabMap } from "./vocab-map.js";

const ROOT = `${TEST_POD_ROOT}integrations/garmin/`;
const EX_DOC = `${ROOT}health/activities.ttl`;
const FITNESS = "DI_CONNECT/DI-Connect-Fitness/";
const ACTIVITY = `${FITNESS}1_summarizedActivities.json`;
const DAILY = "DI_CONNECT/DI-Connect-Aggregator/UDSFile_2026-06.json";
const WELLNESS = "DI_CONNECT/DI-Connect-Wellness/";
const METRICS_FILE = "DI_CONNECT/DI-Connect-Metrics/1_MetricsMaxMetData.json";
const run = {
  activityId: 123,
  activityType: "running",
  name: "Morning run",
  beginTimestamp: Date.parse("2026-06-01T06:30:00Z"),
};

function zip(files: Record<string, unknown>, level: 0 | 6 = 6): ImportFile {
  const bytes = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [
        name,
        strToU8(typeof value === "string" ? value : JSON.stringify(value)),
      ]),
    ),
    { level },
  );
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  return {
    name: "export.bin",
    type: "application/octet-stream",
    size: bytes.length,
    text: async () => {
      throw new Error("Archive text() forbidden");
    },
    stream: () => blob.stream(),
    slice: (a, b) => blob.slice(a, b),
  };
}
const metricUrl = (metric: string) => `${ROOT}health/observations/${metric}/2026-06.ttl`;
function observations(store: Store): HealthObservation[] {
  return [
    ...store.match(
      null,
      DataFactory.namedNode(`${NS.RDF}type`),
      DataFactory.namedNode(HEALTH.Observation),
    ),
  ].map((q) => new HealthObservation(q.subject.value, store, DataFactory));
}
const actions = (store: Store) =>
  [
    ...store.match(
      null,
      DataFactory.namedNode(`${NS.RDF}type`),
      DataFactory.namedNode(CLASSES.ExerciseAction),
    ),
  ]
    .map((q) => new ExerciseAction(q.subject.value, store, DataFactory))
    .sort((a, b) => (a.identifier ?? "").localeCompare(b.identifier ?? ""));

describe("Garmin input sniffing", () => {
  it("reads a streamed file shorter than a ZIP signature as text", async () => {
    await expect(garminInput(streamedBytesFile("tiny.csv", "PK", 1))).resolves.toEqual({
      zip: false,
      text: "PK",
    });
    await expect(garminInput(streamedBytesFile("empty.csv", ""))).resolves.toEqual({
      zip: false,
      text: "",
    });
  });

  it("imports a streamed, sliceable CSV without treating it as an archive", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      streamedBytesFile("Activities.csv", "Activity Type,Title\nRunning,Streamed run", 5),
    );
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.name)).toEqual(["Streamed run"]);
  });
});

describe("Garmin archive entries", () => {
  it("skips unsafe entry paths and directories while importing the valid entries", async () => {
    const { pod, report } = await fileImport(
      garminFileAdapter,
      zip({
        "../DI_CONNECT/DI-Connect-Fitness/9_summarizedActivities.json": [
          { ...run, activityId: 999 },
        ],
        "../DI_CONNECT/escape/": "",
        "DI_CONNECT/DI-Connect-Fitness/": "",
        [ACTIVITY]: [run],
      }),
    );
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.identifier)).toEqual(["123"]);
    expect(report.skipped).toBe(2);
    expect(report.unsupported).toContain("Garmin invalid-zip-entry: 2 skipped.");
    expect(report.unsupported).toContain("Garmin unrecognized-file: 1 unrecognized.");
  });

  it("does not recognise an archive from its invalid entries alone", async () => {
    await expect(
      fileImport(
        garminFileAdapter,
        zip({ "../DI_CONNECT/DI-Connect-Fitness/9_summarizedActivities.json": [run] }),
      ),
    ).rejects.toThrow(/not a recognized Garmin account export/);
  });

  it("reports invalid entries beyond the entry cap as invalid, not as capped", async () => {
    const { report } = await fileImport(
      createGarminFileAdapter({ maxEntries: 1 }),
      zip({
        [ACTIVITY]: [run],
        "../DI_CONNECT/DI-Connect-Fitness/9_summarizedActivities.json": [run],
        [DAILY]: [{ calendarDate: "2026-06-01", totalSteps: 1 }],
      }),
    );
    expect(report.unsupported).toContain("Garmin invalid-zip-entry: 1 skipped.");
    expect(report.unsupported).toContain("Garmin entry-count-cap-exceeded: 1 skipped.");
    expect(report.skipped).toBe(2);
  });
});

describe("Garmin archive caps across entries", () => {
  it("skips later entries and later rows once the observation cap is reached", async () => {
    const rows = await fileImport(
      createGarminFileAdapter({ maxObservations: 1 }),
      zip({
        [ACTIVITY]: [run, { ...run, activityId: 124 }, { ...run, activityId: 125 }],
        [DAILY]: [{ calendarDate: "2026-06-01", totalSteps: 1 }],
      }),
    );
    expect(actions(rows.pod.dataset(EX_DOC)).map((a) => a.identifier)).toEqual(["123"]);
    expect(rows.pod.get(metricUrl("steps"))).toBeUndefined();
    // One note for the rest of the first entry, one for the whole second entry.
    expect(rows.report.unsupported).toContain("Garmin total-observation-cap-exceeded: 2 skipped.");
    expect(rows.report.skipped).toBe(2);
  });

  it("ends an entry when an oversized record inside a wrapper passes the per-file record cap", async () => {
    const { pod, report } = await fileImport(
      createGarminFileAdapter({ maxRecordsPerFile: 1 }),
      zip(
        {
          [ACTIVITY]: [
            {
              summarizedActivitiesExport: [
                run,
                { ...run, activityId: 124, ignored: "x".repeat(1024 * 1024 + 1) },
                { ...run, activityId: 125 },
              ],
            },
          ],
        },
        0,
      ),
    );
    expect(report.unsupported).toContain("Garmin records-per-file-cap-exceeded: 1 skipped.");
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.identifier)).toEqual(["123"]);
  });

  it("discards the rows of a wrapper that turns malformed after yielding them", async () => {
    const { report } = await fileImport(
      garminFileAdapter,
      zip({
        [ACTIVITY]: `[{"summarizedActivitiesExport":[${JSON.stringify(run)}]},{"broken":]`,
      }),
    );
    expect(report.written).toEqual([]);
    expect(report.unsupported).toContain("Garmin invalid-or-too-deep-JSON: 1 skipped.");
    expect(report.unsupported).toContain(
      "Garmin records-discarded-with-malformed-entry: 1 skipped.",
    );
  });
});

describe("Garmin archive rows", () => {
  it("names an activity from activityName, then from its type", async () => {
    const { name: _, ...unnamed } = run;
    const { pod } = await fileImport(
      garminFileAdapter,
      zip({
        [ACTIVITY]: [
          { ...unnamed, activityName: "From activityName" },
          { ...unnamed, activityId: 124, name: "  " },
        ],
      }),
    );
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.name)).toEqual([
      "From activityName",
      "running",
    ]);
  });

  it.each([
    "1899-12-31 23:59:59",
    "2200-01-01",
    "2026-06-01 25:00:00",
    "2026-02-30",
  ])("refuses an activity starting at %s", async (startTimeGmt) => {
    const { beginTimestamp: _, ...undated } = run;
    const { report } = await fileImport(
      garminFileAdapter,
      zip({ [ACTIVITY]: [{ ...undated, startTimeGmt }] }),
    );
    expect(report.written).toEqual([]);
    expect(report.unsupported).toContain("Garmin unrecognized-or-invalid-record: 1 skipped.");
  });

  it("accepts calendar starts at both ends of the supported range", async () => {
    const { beginTimestamp: _, ...undated } = run;
    const { pod } = await fileImport(
      garminFileAdapter,
      zip({
        [ACTIVITY]: [
          { ...undated, startTimeGmt: "1900-01-01" },
          { ...undated, activityId: 124, startTimeGmt: "2199-12-31 23:59:59" },
        ],
      }),
    );
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.startTime?.toISOString())).toEqual([
      "1900-01-01T00:00:00.000Z",
      "2199-12-31T23:59:59.000Z",
    ]);
  });

  it("reads sleep rows nested in a sleepData wrapper through their dailySleepDTO", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      zip({
        [`${WELLNESS}1_sleepData.json`]: {
          sleepData: [
            { dailySleepDTO: { calendarDate: "2026-06-01", deepSleepSeconds: 100 } },
            { dailySleepDTO: {}, calendarDate: "2026-06-02", remSleepSeconds: 60 },
          ],
        },
      }),
    );
    expect(
      observations(pod.dataset(metricUrl("sleep")))
        .map((o) => o.measuredValue)
        .sort(),
    ).toEqual([100, 60]);
  });

  it("reads the nested hrv value and the bare vo2Max field as last-resort sources", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      zip({
        [`${WELLNESS}1_hrv.json`]: [{ calendarDate: "2026-06-01", hrv: { value: 48 } }],
        [METRICS_FILE]: [{ calendarDate: "2026-06-01", vo2Max: 49.5 }],
      }),
    );
    expect(observations(pod.dataset(metricUrl("hrv"))).map((o) => o.measuredValue)).toEqual([48]);
    expect(
      observations(pod.dataset(metricUrl("vo2max-running"))).map((o) => o.measuredValue),
    ).toEqual([49.5]);
  });
});

describe("Garmin live adapter and vocabulary map", () => {
  it("omits an absent distance and renders hour-long and zero-length durations", async () => {
    const base = { activityName: "Session", startTimeGMT: "2026-06-08 06:30:00" };
    const { pod } = await sparseImport(garminAdapter, [
      {
        url: "https://apis.garmin.com/activity-service/activities",
        json: [
          { ...base, activityId: 1, activityType: { typeKey: "running" }, durationInSeconds: 3661 },
          { ...base, activityId: 2, activityType: { typeKey: "commuting" }, durationInSeconds: 0 },
          { ...base, activityId: 3, activityType: { typeKey: "yoga" }, durationInSeconds: 3600 },
        ],
      },
    ]);
    const ex = pod.dataset(EX_DOC);
    const long = new ExerciseAction(`${EX_DOC}#activity-1`, ex, DataFactory);
    expect(long.duration).toBe("PT1H1M1S");
    expect(long.distance).toBeUndefined();
    expect(new ExerciseAction(`${EX_DOC}#activity-3`, ex, DataFactory).duration).toBe("PT1H");
    const journeys = `${ROOT}mobility/journeys.ttl`;
    const commute = new TravelAction(`${journeys}#journey-2`, pod.dataset(journeys), DataFactory);
    expect(commute.duration).toBe("PT0S");
    expect(commute.distance).toBeUndefined();
  });

  it("adds helper nodes only to observations whose id names a known metric and day", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      zip({ [DAILY]: [{ calendarDate: "2026-06-01", totalSteps: 10 }] }),
    );
    const stored = pod.dataset(metricUrl("steps"));
    const doc = metricUrl("steps");
    const type = DataFactory.namedNode(`${NS.RDF}type`);
    const foreign = [`${doc}#garmin-unknown-metric-2026-06-01`, `${doc}#other-observation`];
    for (const iri of foreign)
      stored.addQuad(DataFactory.namedNode(iri), type, DataFactory.namedNode(HEALTH.Observation));
    const mapped = vocabMap({
      slug: "health/observations/steps/2026-06.ttl",
      category: "health",
      forClass: HEALTH.Observation,
      dataset: stored,
    });
    const subjects = new Set([...mapped.dataset].map((q) => q.subject.value));
    expect(subjects.has(`${doc}#garmin-steps-2026-06-01-code`)).toBe(true);
    for (const iri of foreign) {
      expect(subjects.has(`${iri}-code`)).toBe(false);
      expect(subjects.has(`${iri}-time`)).toBe(false);
    }
  });
});

describe("Garmin archive shapes outside the documented exports", () => {
  it("counts a nested array beside a wrapper once, not once per member of it", async () => {
    const { pod, report } = await fileImport(
      garminFileAdapter,
      zip({
        [ACTIVITY]: [
          { summarizedActivitiesExport: [run] },
          // Not a wrapper: an array where Garmin writes an object. Its three members are not
          // root members, so the file reports one unrecognised record, not three more.
          [{ ...run, activityId: 124 }, { ...run, activityId: 125 }, 3],
        ],
      }),
    );
    expect(actions(pod.dataset(EX_DOC)).map((a) => a.identifier)).toEqual(["123"]);
    expect(report.unsupported).toEqual(["Garmin unrecognized-or-invalid-record: 1 skipped."]);
    expect(report.skipped).toBe(1);
  });

  it("requires a sliceable file for a direct archive import", async () => {
    const ctx = { progress: vi.fn(), skip: vi.fn(), write: vi.fn() };
    await expect(
      importGarminArchive(
        { name: "export.zip", type: "application/zip", size: 100, text: async () => "" },
        ctx as unknown as Parameters<typeof importGarminArchive>[1],
        GARMIN_ARCHIVE_LIMITS,
      ),
    ).rejects.toThrow("Garmin ZIP imports require file.slice().");
    expect(ctx.write).not.toHaveBeenCalled();
  });
});
