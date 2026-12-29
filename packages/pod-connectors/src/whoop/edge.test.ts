// AUTHORED-BY Claude Fable 5.2
/** WHOOP edges: impossible CSV rows, mismatched headers, partial API scores, hostile cursors
 * and tampered stored shards. Synthetic records only. */
import { HEALTH, HealthObservation } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import { strToU8, zipSync } from "fflate";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { runImport } from "../core/import-runner.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  demoImport,
  fileImport,
  type MemoryPod,
  memoryFile,
  sparseImport,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import type { FixtureRoute } from "../core/types.js";
import { CLASSES, ExerciseAction } from "../core/vocab.js";
import { whoopAdapter } from "./adapter.js";
import { createWhoopFileAdapter, whoopFileAdapter } from "./file-adapter.js";
import { RECOVERY, SLEEP, WHOOP_FIXTURES } from "./fixtures.js";
import {
  API,
  MAX_STORED_OBSERVATIONS,
  MAX_STORED_QUADS,
  timestamp,
  type WhoopRecord,
  writeRecords,
} from "./model.js";

const ROOT = `${TEST_POD_ROOT}integrations/whoop/`;
const MONTH = `${ROOT}health/observations/2026-06.ttl`;
const WORKOUTS = `${ROOT}health/workouts/2026-06.ttl`;
const SLEEP_HEAD =
  "Sleep onset,Wake onset,Cycle timezone,Asleep duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Respiratory rate (rpm)";
const SLEEP_ROW = "2026-06-07 22:00:00,2026-06-08 06:00:00,+0000,450,240,120,90,14";
const CYCLE_HEAD =
  "Cycle start time,Cycle end time,Cycle timezone,Resting heart rate (bpm),Heart rate variability (ms),Energy burned (cal),Average HR (bpm)";
const WORKOUT_HEAD =
  "Workout start time,Workout end time,Workout timezone,Activity name,Average HR (bpm),Energy burned (cal)";
const typed = (pod: MemoryPod, url: string, type: string) =>
  [...pod.dataset(url)]
    .filter((quad) => quad.predicate.value === `${NS.RDF}type` && quad.object.value === type)
    .map((quad) => quad.subject.value);
const csv = (text: string, name = "sleeps.csv", pod?: MemoryPod) =>
  fileImport(whoopFileAdapter, memoryFile(name, text, "text/csv"), pod ? { pod } : undefined);
const routes = (kind: string, json: unknown): FixtureRoute[] =>
  WHOOP_FIXTURES.map((route) => (route.url === `${API}/${kind}` ? { ...route, json } : route));
const metric = (pod: MemoryPod, root: string, name: string) =>
  new HealthObservation(`${MONTH}#${root}/metric/${name}`, pod.dataset(MONTH), DataFactory)
    .measuredValue;

describe("WHOOP CSV row refusals", () => {
  it.each([1, 0, 10_001, 2.5])("refuses a file record budget of %s", (budget) => {
    expect(() => createWhoopFileAdapter(budget)).toThrow(RangeError);
  });
  it("skips sleeps that end before they start, run over seven days or never end", async () => {
    const { pod, report } = await csv(
      [
        SLEEP_HEAD,
        SLEEP_ROW.replace("2026-06-08 06:00:00", "2026-06-07 21:00:00"),
        SLEEP_ROW.replace("2026-06-08 06:00:00", "2026-06-07 22:00:00"),
        SLEEP_ROW.replace("2026-06-08 06:00:00", "2026-06-15 22:00:01"),
        SLEEP_ROW.replace("2026-06-08 06:00:00", ""),
        SLEEP_ROW.replaceAll("2026-06-0", "2026-06-1"),
      ].join("\n"),
    );
    expect(report.skipped).toBe(4);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toHaveLength(1);
  });
  it("skips a row with a non-numeric measurement and a sleep with no measurements", async () => {
    const { pod, report } = await csv(
      [
        SLEEP_HEAD,
        SLEEP_ROW.replace(",14", ",fourteen"),
        SLEEP_ROW.replace(",450,", ",0x1C2,"),
        "2026-06-09 22:00:00,2026-06-10 06:00:00,+0000,,,,,",
        SLEEP_ROW.replaceAll("2026-06-0", "2026-06-1"),
      ].join("\n"),
    );
    expect(report.skipped).toBe(3);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toHaveLength(1);
  });
  it("keeps a cycle's recovery half alone and drops an empty cycle without counting a skip", async () => {
    const { pod, report } = await csv(
      [
        CYCLE_HEAD,
        "2026-06-08 06:00:00,2026-06-09 06:00:00,+0000,52,65,,",
        "2026-06-09 06:00:00,2026-06-10 06:00:00,+0000,,,,",
      ].join("\n"),
      "physiological_cycles.csv",
    );
    expect(report.skipped ?? 0).toBe(0);
    expect(typed(pod, MONTH, CLASSES.Dataset).map((iri) => iri.split("#")[1])).toEqual([
      "recovery-csv-2026-06-08T06%3A00%3A00.000Z",
    ]);
    expect(typed(pod, MONTH, HEALTH.Observation)).toHaveLength(2);
  });
  it("keeps a workout with no name and no measurements, under a generic name", async () => {
    const { pod } = await csv(
      `${WORKOUT_HEAD}\n2026-06-08 08:00:00,2026-06-08 08:30:00,+0000,,,`,
      "workouts.csv",
    );
    const [iri] = typed(pod, WORKOUTS, CLASSES.ExerciseAction) as [string];
    const action = new ExerciseAction(iri, pod.dataset(WORKOUTS), DataFactory);
    expect(action.name).toBe("WHOOP workout");
    expect(action.exerciseType).toBeUndefined();
    expect(action.duration).toBe("PT1800S");
    expect(action.calories).toBeUndefined();
    expect(typed(pod, WORKOUTS, HEALTH.Observation)).toEqual([]);
  });
  it("classifies a generically named CSV by its cycle header", async () => {
    const { pod } = await csv(
      `${CYCLE_HEAD}\n2026-06-08 06:00:00,2026-06-09 06:00:00,+0000,52,65,1000,70`,
      "export.csv",
    );
    expect(
      typed(pod, MONTH, CLASSES.Dataset)
        .map((iri) => (iri.split("#")[1] as string).split("-")[0])
        .sort(),
    ).toEqual(["cycle", "recovery"]);
  });
  it("refuses a workouts file whose header belongs to another export", async () => {
    const pod = createMemoryPod();
    await expect(csv(`${SLEEP_HEAD}\n${SLEEP_ROW}`, "workouts.csv", pod)).rejects.toThrow(
      /^Unrecognised WHOOP CSV headers\.$/,
    );
    expect(pod.get(MONTH)).toBeUndefined();
    expect(pod.get(WORKOUTS)).toBeUndefined();
  });
  it("reports a standalone journal file as unsupported without reading it", async () => {
    const file = memoryFile("journal_entries.csv", "Question,Answer\nSynthetic,Yes", "text/csv");
    const { report } = await fileImport(whoopFileAdapter, {
      ...file,
      text: async () => {
        throw new Error("journal text must not be read");
      },
    });
    expect(report.unsupported).toEqual(["journal_entries.csv"]);
    expect(report.written).toHaveLength(0);
  });
  it.each([
    ["", /^Missing WHOOP CSV header\.$/],
    ["PK", /^Unrecognised WHOOP CSV headers\.$/],
  ])("reads a stream shorter than a ZIP signature (%j) as CSV", async (content, error) => {
    await expect(fileImport(whoopFileAdapter, new File([content], "sleeps.csv"))).rejects.toThrow(
      error,
    );
  });
  it("ignores directory entries in an archive", async () => {
    const zip = zipSync({
      "export/": new Uint8Array(0),
      "export/sleeps.csv": strToU8(`${SLEEP_HEAD}\n${SLEEP_ROW}`),
    });
    const { pod, report } = await fileImport(
      whoopFileAdapter,
      new File([zip], "my_whoop_data.zip"),
    );
    expect(report.unsupported ?? []).toEqual([]);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toHaveLength(1);
  });
  it("imports the newest rows first when the export lists them newest first", async () => {
    const days = [15, 14, 13, 12, 11];
    const text = [
      SLEEP_HEAD,
      ...days.map((day) =>
        SLEEP_ROW.replace("2026-06-07", `2026-06-${day}`).replace(
          "2026-06-08",
          `2026-06-${day + 1}`,
        ),
      ),
    ].join("\n");
    const { pod, report } = await fileImport(
      createWhoopFileAdapter(2),
      memoryFile("sleeps.csv", text, "text/csv"),
    );
    expect(report.warnings).toEqual(["WHOOP import partial, re-run to continue."]);
    expect(
      typed(pod, MONTH, HEALTH.Sleep)
        .map((iri) => decodeURIComponent(iri).slice(MONTH.length + 11, MONTH.length + 21))
        .sort(),
    ).toEqual(["2026-06-14", "2026-06-15"]);
  });
});

describe("WHOOP API partial scores and cursors", () => {
  it("keeps the sleep stages that are present without inventing a total", async () => {
    const stages = (summary: Record<string, number>, id: string, day: number) => ({
      ...SLEEP,
      id,
      start: `2026-06-${day}T22:00:00Z`,
      end: `2026-06-${day + 1}T06:00:00Z`,
      score: { respiratory_rate: 14, stage_summary: summary },
    });
    const { pod, report } = await sparseImport(
      whoopAdapter,
      routes("activity/sleep", {
        records: [
          stages({ total_light_sleep_time_milli: 14_400_000 }, "light-only", 10),
          stages({ total_slow_wave_sleep_time_milli: 7_200_000 }, "deep-only", 12),
          stages({ total_rem_sleep_time_milli: 5_400_000 }, "rem-only", 14),
        ],
      }),
    );
    expect(report.skipped ?? 0).toBe(0);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toEqual([]);
    expect(metric(pod, "sleep-light-only", "light")).toBe(14_400);
    expect(metric(pod, "sleep-light-only", "deep")).toBeUndefined();
    expect(metric(pod, "sleep-deep-only", "deep")).toBe(7200);
    expect(metric(pod, "sleep-deep-only", "rem")).toBeUndefined();
    expect(metric(pod, "sleep-rem-only", "rem")).toBe(5400);
    expect(metric(pod, "sleep-rem-only", "light")).toBeUndefined();
    expect(metric(pod, "sleep-rem-only", "respiratory")).toBe(14);
  });
  it("skips a scored recovery that carries no usable measurement", async () => {
    const { pod, report } = await sparseImport(
      whoopAdapter,
      routes("recovery", {
        records: [{ ...RECOVERY, score: { recovery_score: 80, resting_heart_rate: "52" } }],
      }),
    );
    expect(report.skipped).toBe(1);
    expect(typed(pod, MONTH, HEALTH.HeartRate)).toEqual([]);
  });
  it("fails the run when a recovery's cycle lookup is refused", async () => {
    const pod = createMemoryPod();
    await expect(
      runImport({
        adapter: whoopAdapter,
        mode: "live",
        podWriter: createFetchPodWriter({
          adapterId: "whoop",
          webId: TEST_WEBID,
          profileDocumentUrl: TEST_PROFILE_DOC,
          podRoot: TEST_POD_ROOT,
          fetch: pod.fetch,
          verifyPrivateDestination: async () => true,
          confirmPrivateWrite: async () => true,
        }),
        cursor: JSON.stringify({ v: 1, position: { index: 1, offset: 0 } }),
        sourceAuth: {
          fetch: async (input) => {
            const path = new URL(String(input)).pathname;
            if (path.endsWith("/cycle/101")) return new Response(null, { status: 403 });
            return Response.json({ records: path.endsWith("/recovery") ? [RECOVERY] : [] });
          },
        },
      }),
    ).rejects.toThrow();
    expect(pod.get(MONTH)).toBeUndefined();
  });
  it.each([
    [
      "an over-long cursor",
      JSON.stringify({ v: 1, position: { index: 0, offset: 0 }, pad: "x".repeat(4096) }),
    ],
    [
      "an invalid start",
      JSON.stringify({ v: 1, position: { index: 0, offset: 0 }, start: "yesterday" }),
    ],
    [
      "an invalid newest",
      JSON.stringify({ v: 1, position: { index: 0, offset: 0 }, newest: "2026-02-30T00:00:00Z" }),
    ],
    ["an invalid base", JSON.stringify({ v: 1, position: { index: 0, offset: 0 }, base: 7 })],
  ])("rejects %s before any source request", async (_name, cursor) => {
    await expect(demoImport(whoopAdapter, { cursor })).rejects.toThrow(/^Invalid WHOOP cursor\.$/);
  });
});

describe("WHOOP timestamps", () => {
  it("requires seconds and a real UTC offset", () => {
    expect(timestamp("2026-06-07T22:00:00Z")).toEqual(new Date("2026-06-07T22:00:00Z"));
    expect(timestamp("2026-06-07T22:00Z")).toBeUndefined();
    expect(timestamp("2026-06-07T22:00:00+99:99")).toBeUndefined();
  });
});

describe("WHOOP stored shard handling", () => {
  it("reuses the adjacent month shard for several records at a month boundary", async () => {
    const row = (seconds: string) =>
      `2026-06-30 23:59:${seconds},2026-07-01 07:00:00,+0000,400,,,,14`;
    const { pod, report } = await csv([SLEEP_HEAD, row("30"), row("45")].join("\n"));
    expect(report.skipped ?? 0).toBe(0);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toHaveLength(2);
    expect(pod.get(MONTH.replace("2026-06", "2026-07"))).toBeUndefined();
  });
  it("never treats a foreign or unknown marker as its own duplicate", async () => {
    const pod = createMemoryPod();
    const start = '"2026-06-07T22:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>';
    const { pod: reference } = await csv(`${SLEEP_HEAD}\n${SLEEP_ROW}`);
    const marker = [...reference.dataset(MONTH)].filter((quad) =>
      quad.subject.value.endsWith("#sleep-csv-2026-06-07T22%3A00%3A00.000Z"),
    );
    const startPredicate = marker.find((quad) => quad.object.value.startsWith("2026-06-07T22"))
      ?.predicate.value;
    const sourcePredicate = marker.find((quad) => quad.object.value === "WHOOP")?.predicate.value;
    const kindPredicate = marker.find((quad) => quad.object.value === "sleep")?.predicate.value;
    expect([startPredicate, sourcePredicate, kindPredicate].every(Boolean)).toBe(true);
    const foreign = "https://elsewhere.example.test/health.ttl#sleep-csv-x";
    const seeded = (subject: string, kind?: string) =>
      [
        `<${subject}> a <${CLASSES.Dataset}> .`,
        `<${subject}> <${sourcePredicate}> "WHOOP" .`,
        ...(kind ? [`<${subject}> <${kindPredicate}> "${kind}" .`] : []),
        `<${subject}> <${startPredicate}> ${start} .`,
      ].join("\n");
    await pod.fetch(MONTH, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: [
        seeded(foreign, "sleep"),
        seeded(`${MONTH}#nap-1`, "nap"),
        seeded(`${MONTH}#untyped-1`),
        `[] <${kindPredicate}> "anonymous" .`,
      ].join("\n"),
    });
    await csv(`${SLEEP_HEAD}\n${SLEEP_ROW}`, "sleeps.csv", pod);
    const stored = pod.dataset(MONTH);
    expect(typed(pod, MONTH, HEALTH.Sleep)).toHaveLength(1);
    // Neither seeded marker was mistaken for this record's earlier CSV copy and removed.
    expect(stored.match(DataFactory.namedNode(foreign)).size).toBeGreaterThanOrEqual(4);
    expect(stored.match(DataFactory.namedNode(`${MONTH}#nap-1`)).size).toBeGreaterThanOrEqual(4);
    expect(stored.match(DataFactory.namedNode(`${MONTH}#untyped-1`)).size).toBeGreaterThanOrEqual(
      3,
    );
    expect([...stored].some((quad) => quad.object.value === "anonymous")).toBe(true);
  });
});

describe("WHOOP records written directly through the shared model", () => {
  const { namedNode, literal, quad } = DataFactory;
  /** A host context over one stored shard: only the staged write is observed. */
  const context = (stored?: Store) => ({
    resolve: (slug: string) => `${ROOT}${slug}`,
    read: vi.fn(async (_slug: string) => stored),
    write: vi.fn(async (_doc: { slug: string; dataset: Store }) => undefined),
  });
  type Ctx = Parameters<typeof writeRecords>[1];
  const filler = (count: number, object = () => literal("x")) => {
    const store = new Store();
    for (let i = 0; i < count; i++)
      store.addQuad(quad(namedNode(`${MONTH}#other-${i}`), namedNode(`${NS.RDF}type`), object()));
    return store;
  };
  const recovery: WhoopRecord = {
    kind: "recovery",
    id: "r1",
    start: new Date("2026-06-07T06:00:00Z"),
    values: { restingHR: 50 },
  };

  it("writes a workout that has no end time without a duration", async () => {
    const ctx = context();
    await writeRecords(
      [{ kind: "workout", id: "w1", start: new Date("2026-06-07T06:00:00Z"), values: {} }],
      ctx as unknown as Ctx,
    );
    expect(ctx.write).toHaveBeenCalledTimes(1);
    const [doc] = ctx.write.mock.calls[0] as [{ slug: string; dataset: Store }];
    expect(doc.slug).toBe("health/workouts/2026-06.ttl");
    const action = new ExerciseAction(`${WORKOUTS}#workout-w1/action`, doc.dataset, DataFactory);
    expect(action.name).toBe("WHOOP workout");
    expect(action.startTime?.toISOString()).toBe("2026-06-07T06:00:00.000Z");
    expect(action.duration).toBeUndefined();
    expect(action.calories).toBeUndefined();
  });

  it("refuses a stored shard above the Health reader's quad limit before staging", async () => {
    const ctx = context(filler(MAX_STORED_QUADS + 1));
    await expect(writeRecords([recovery], ctx as unknown as Ctx)).rejects.toThrow(
      "Stored WHOOP document exceeds the Health reader limit.",
    );
    expect(ctx.write).not.toHaveBeenCalled();
  });

  it("stops staging as soon as a full shard would grow past the quad limit", async () => {
    // Exactly at the limit: readable as stored, but any new record no longer fits.
    const ctx = context(filler(MAX_STORED_QUADS));
    await expect(writeRecords([recovery], ctx as unknown as Ctx)).rejects.toThrow(
      "WHOOP document would exceed the Health reader limit.",
    );
    expect(ctx.write).not.toHaveBeenCalled();
  });

  it("refuses a shard that would hold more observations than the Health reader accepts", async () => {
    const observations = () => namedNode(HEALTH.Observation);
    const full = context(filler(MAX_STORED_OBSERVATIONS, observations));
    await expect(writeRecords([recovery], full as unknown as Ctx)).rejects.toThrow(
      "WHOOP document would exceed the Health reader limit.",
    );
    expect(full.write).not.toHaveBeenCalled();
    // One fewer stored observation leaves room for this record's single metric.
    const room = context(filler(MAX_STORED_OBSERVATIONS - 1, observations));
    await writeRecords([recovery], room as unknown as Ctx);
    expect(room.write).toHaveBeenCalledTimes(1);
  });
});
