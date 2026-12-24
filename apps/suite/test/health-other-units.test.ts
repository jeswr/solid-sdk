// AUTHORED-BY Claude Opus 5.6
// Another app may store a reading in pounds or kilopascals. One of those in a month used to stop
// the summary, the metric's page, the FHIR file and Insights, and nothing in it could be edited.
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import { buildDashboard, dashboardRange } from "../src/apps/health/lib/data/dashboard";
import { exportHealth } from "../src/apps/health/lib/data/export";
import { loadMeasurements, loadMetric, metricRange } from "../src/apps/health/lib/data/metrics";
import {
  changesTo,
  deleteReadings,
  editReadings,
  restoreReadings,
} from "../src/apps/health/lib/data/readings";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  addMeasurement,
  emptyHealthDocument,
  type Measurement,
  type MetricKind,
  measurements,
} from "../src/apps/health/lib/model";
import { Observation } from "../src/apps/health/lib/model/model";
import { readHealthMeasurements } from "../src/apps/insights/sources/adapters/health";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/types";

const ROOT = "https://units.test/";
const OWNER = `${ROOT}profile#me`;
const NOW = new Date("2026-11-20T12:00:00Z");
const SHARD = `${ROOT}health/observations/2026-11.ttl`;
const EVER = { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") };
type Stored = readonly [kind: MetricKind, value: number, unit: string, code: string];

function documentOf(readings: readonly Stored[]) {
  const document = emptyHealthDocument();
  for (const [index, [kind, value, unit, code]] of readings.entries()) {
    const iri = `${SHARD}#r${index}`;
    addMeasurement(document, {
      iri,
      kind,
      value: 1,
      at: new Date(`2026-11-1${index % 9}T08:00:00Z`),
      source: "Scales",
    });
    const observation = new Observation(iri, document, DataFactory);
    observation.measuredValue = value;
    observation.unit = `${NS.UNIT}${unit}`;
    observation.unitCode = code;
  }
  return document;
}
async function setup(readings: readonly Stored[]) {
  const pod = createDemoPod({ root: ROOT });
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  await store.initialize();
  await store.write("observations/2026-11.ttl", documentOf(readings), { create: true });
  const session: PodSession = {
    mode: "solid",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    subscribe: pod.subscribe,
  };
  return { store, session };
}

it.each<[...Stored, expected: number]>([
  ["weight", 180, "LB", "[lb_av]", 81.6466266],
  ["weight", 180, "LB_M", "lb", 81.6466266],
  ["weight", 11, "Stone_UK", "[stone_av]", 69.85322498],
  ["weight", 72_500, "GM", "g", 72.5],
  ["systolic", 16, "KiloPA", "kPa", 120.0098521],
  ["diastolic", 80, "MilliM_HG", "mmHg", 80],
  ["sleep", 7.5, "HR", "h", 27_000],
  ["sleep", 450, "MIN", "min", 27_000],
  ["heartRate", 61, "BEAT-PER-MIN", "{beats}/min", 61],
  ["heartRate", 61, "PER-MIN", "1/min", 61],
  ["steps", 5000, "NUM", "{steps}", 5000],
])("reads %s of %d %s (%s) in Health's own unit", (kind, value, unit, code, expected) => {
  const left: string[] = [];
  const [entry] = measurements(documentOf([[kind, value, unit, code]]), kind, EVER, (iri) =>
    left.push(iri),
  );
  expect(entry?.value).toBeCloseTo(expected, 6);
  expect(left).toEqual([]);
});

it.each<Stored>([
  // The two say different things, and nothing tells which is right.
  ["weight", 180, "KiloGM", "[lb_av]"],
  ["weight", 180, "LB", "kg"],
  ["weight", 180, "FURLONG", "[fur_us]"],
  ["weight", 180, "KiloPA", "kPa"],
  ["heartRate", 1, "HZ", "Hz"],
  ["heartRate", 70, "KiloGM", "kg"],
  ["steps", 5, "KiloM", "km"],
  ["weight", 180, "toString", "toString"],
])("leaves out %s of %d %s (%s)", (kind, value, unit, code) => {
  const left: string[] = [];
  const document = documentOf([[kind, value, unit, code]]);
  expect(measurements(document, kind, EVER, (iri) => left.push(iri))).toEqual([]);
  expect(left).toEqual([`${SHARD}#r0`]);
});

const MIXED: Stored[] = [
  ["weight", 180, "LB", "[lb_av]"],
  ["weight", 80, "KiloGM", "kg"],
  ["weight", 12, "FURLONG", "[fur_us]"],
];
it("shows the rest, and counts what it leaves out", async () => {
  const { store, session } = await setup(MIXED);
  const left: string[] = [];
  const entries = await loadMeasurements(store, dashboardRange(NOW), (iri) => left.push(iri));
  const weight = buildDashboard(entries, NOW).find(({ id }) => id === "weight");
  expect(weight?.entries.map(({ value }) => Math.round(value))).toEqual([82, 80]);
  expect(left).toEqual([`${SHARD}#r2`]);
  // Nobody has to ask about them for the others to be read.
  expect(await loadMeasurements(store, dashboardRange(NOW))).toEqual(entries);
  expect(await readHealthMeasurements(session, dashboardRange(NOW))).toEqual(entries);
  const metric = await loadMetric(store, "weight", metricRange("30d", NOW));
  expect(metric.entries).toHaveLength(2);
  expect(metric.leftOut).toEqual([`${SHARD}#r2`]);
  expect((await loadMetric(store, "sleep", metricRange("30d", NOW))).leftOut).toEqual([]);
  const { json, skipped } = await exportHealth(store, EVER, {
    clock: () => NOW,
    uuid: () => crypto.randomUUID(),
    unsaved: [],
  });
  expect(skipped.otherUnit).toBe(1);
  const quantities = JSON.parse(json).entry.map(
    ({ resource }: { resource: { valueQuantity: { value: number; code: string } } }) =>
      resource.valueQuantity,
  );
  expect(quantities).toEqual([
    expect.objectContaining({ value: 81.6466266, code: "kg" }),
    expect.objectContaining({ value: 80, code: "kg" }),
  ]);
});

it("leaves a night in a unit it can't read out of a sleep page's own days only", async () => {
  const { store } = await setup([["sleep", 3, "FURLONG", "[fur_us]"]]);
  const range = { start: new Date("2026-11-11T00:00:00Z"), end: new Date("2026-11-20T00:00:00Z") };
  expect((await loadMetric(store, "sleep", range)).leftOut).toEqual([]);
  range.start = new Date("2026-11-10T00:00:00Z");
  expect((await loadMetric(store, "sleep", range)).leftOut).toEqual([`${SHARD}#r0`]);
});

it("edits, deletes and restores a reading that was stored in pounds", async () => {
  const { store } = await setup(MIXED);
  const read = async () => {
    const { document } = await store.read("observations/2026-11.ttl");
    const observation = document.observation(`${SHARD}#r0`);
    const [entry] = measurements(document, "weight", EVER, () => {});
    return { entry: entry as Measurement, stored: observation.measuredValue, observation };
  };
  const before = (await read()).entry;
  const edit = (next: { value: number; note: string }) => async () =>
    editReadings(store, changesTo(store, [[(await read()).entry, { at: before.at, ...next }]]));
  // A note says nothing about the value, which stays as the other app wrote it.
  await edit({ value: before.value, note: "After breakfast" })();
  expect(await read()).toMatchObject({ stored: 180, entry: { note: "After breakfast" } });
  // A new value is in kilograms, and is stored as that.
  await edit({ value: 81, note: "" })();
  const { stored, entry, observation } = await read();
  expect([stored, entry.value]).toEqual([81, 81]);
  expect([observation.unit, observation.unitCode]).toEqual([`${NS.UNIT}KiloGM`, "kg"]);
  const gone = await deleteReadings(store, [entry]);
  expect((await read()).entry.iri).toBe(`${SHARD}#r1`);
  await restoreReadings(store, gone);
  expect((await read()).entry).toEqual(entry);
});
