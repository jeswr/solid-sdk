// AUTHORED-BY Claude Opus 5.6
// Blood glucose, body temperature, oxygen saturation and height: an Apple Health file has them, and
// Health used to leave them out without a word.
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { healthHref } from "../src/apps/health/lib/address";
import { guessColumns, unitIn } from "../src/apps/health/lib/csv/columns";
import { readReadings } from "../src/apps/health/lib/csv/read";
import { readTables } from "../src/apps/health/lib/csv/table";
import { appointment, occasionalSummary } from "../src/apps/health/lib/data/appointment";
import { buildDashboard, cardsToShow } from "../src/apps/health/lib/data/dashboard";
import { exportHealth } from "../src/apps/health/lib/data/export";
import {
  canonicalValue,
  isUnusual,
  loadMeasurements,
  valueIn,
} from "../src/apps/health/lib/data/metrics";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { readingText } from "../src/apps/health/lib/format";
import {
  addMeasurement,
  emptyHealthDocument,
  importAppleHealth,
  type Measurement,
  type MetricKind,
  measurements,
} from "../src/apps/health/lib/model";
import { Observation } from "../src/apps/health/lib/model/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://measures.test/";
const NOW = new Date("2026-11-20T12:00:00Z");
const NOVEMBER = { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") };
const reading = (kind: MetricKind, value: number, day = 10): Measurement => ({
  iri: `${ROOT}health/observations/2026-11.ttl#${kind}-${day}`,
  kind,
  value,
  at: new Date(`2026-11-${day}T08:00:00Z`),
  source: "Test",
});

describe("units", () => {
  it.each([
    ["glucose", 110, "mg/dL", 6.10582],
    ["glucose", 5.6, "mmol/L", 5.6],
    ["temperature", 98.6, "[degF]", 37],
    ["height", 71, "in", 180.34],
    ["oxygen", 97, "%", 97],
  ] as const)("keeps %s of %d %s as %d", (kind, value, unit, stored) => {
    expect(canonicalValue(kind, value, unit)).toBeCloseTo(stored, 4);
    expect(valueIn(kind, stored, unit)).toBeCloseTo(value, 2);
  });
  it("refuses oxygen in anything but percent", () => {
    expect(() => canonicalValue("oxygen", 97, "mmHg")).toThrow();
  });
  it("writes each with its unit", () => {
    expect(readingText("glucose", 6.10582)).toBe("6.1 mmol/L");
    expect(readingText("temperature", 36.64)).toBe("36.6 °C");
    expect(readingText("oxygen", 97)).toBe("97%");
    expect(readingText("height", 180.34)).toBe("180.3 cm");
  });
  it("asks about a reading that is likely in the other unit", () => {
    expect(isUnusual("glucose", 110)).toBe(true);
    expect(isUnusual("temperature", 98.6)).toBe(true);
    expect(isUnusual("height", 1.8)).toBe(true);
    expect(isUnusual("oxygen", 101)).toBe(true);
    expect(isUnusual("glucose", 5.6) || isUnusual("temperature", 38.5)).toBe(false);
  });
  it.each([
    ["glucose", 110, "MilliGM-PER-DeciL", "mg/dL", 6.10582],
    ["temperature", 98.6, "DEG_F", "[degF]", 37],
    ["temperature", 310.15, "K", "K", 37],
    ["oxygen", 97, "PERCENT", "%", 97],
    ["height", 1.8, "M", "m", 180],
    ["height", 71, "IN", "[in_i]", 180.34],
    ["height", 6, "FT", "[ft_i]", 182.88],
  ] as const)("reads another app's %s of %d %s", (kind, value, unit, code, expected) => {
    const document = emptyHealthDocument();
    const entry = reading(kind, 1);
    addMeasurement(document, entry);
    const observation = new Observation(entry.iri, document, DataFactory);
    observation.measuredValue = value;
    observation.unit = `${NS.UNIT}${unit}`;
    observation.unitCode = code;
    expect(measurements(document, kind, NOVEMBER)[0]?.value).toBeCloseTo(expected, 4);
  });
});

describe("Apple Health", () => {
  const read = async (records: string) => {
    async function* file() {
      yield `<HealthData>${records}</HealthData>`;
    }
    return Array.fromAsync(importAppleHealth(file(), (index) => `${ROOT}import#${index}`));
  };
  const record = (type: string, value: string, unit: string) =>
    `<Record type="HKQuantityTypeIdentifier${type}" startDate="2026-11-10 08:00:00 +0000" value="${value}" unit="${unit}"/>`;
  it.each([
    ["BloodGlucose", "110", "mg/dL", "glucose", 6.10582],
    ["BloodGlucose", "5.6", "mmol&lt;180.1558800000541&gt;/L", "glucose", 5.6],
    ["BodyTemperature", "98.6", "degF", "temperature", 37],
    ["BodyTemperature", "36.6", "degC", "temperature", 36.6],
    ["OxygenSaturation", "0.57", "%", "oxygen", 57],
    ["BodyMass", "11", "st", "weight", 69.8532],
    ["Height", "180", "cm", "height", 180],
    ["Height", "1.8", "m", "height", 180],
    ["Height", "5.5", "ft", "height", 167.64],
  ])("reads %s of %s %s", async (type, value, unit, kind, expected) => {
    const [entry] = await read(record(type, value, unit));
    expect(entry?.kind).toBe(kind);
    expect(entry?.value).toBeCloseTo(expected, 4);
  });
  it("keeps a percentage a round number", async () => {
    expect((await read(record("OxygenSaturation", "0.57", "%")))[0]?.value).toBe(57);
  });
  it.each([
    ["BloodGlucose", ""],
    ["OxygenSaturation", "count"],
    ["Height", "constructor"],
    ["BodyMass", "furlong"],
  ])("stops at %s in %s, which it can't read", async (type, unit) => {
    const text = record(type, "1", unit).replace(' unit=""', "");
    await expect(read(text)).rejects.toThrow("Unsupported");
  });
});

describe("spreadsheets", () => {
  const read = async (text: string) => {
    const [table] = await readTables(text);
    if (!table) throw new Error("No table");
    const columns = guessColumns(table.header, table.rows);
    return { columns, ...(await readReadings(table, { columns }, NOW)) };
  };
  it.each([
    ["Glucose (mmol/L)", "5.6", "glucose", 5.6],
    ["Historic Glucose mg/dL", "110", "glucose", 6.10582],
    ["Blood sugar", "110 mg/dl", "glucose", 6.10582],
    ["Body temperature (°C)", "36,6", "temperature", 36.6],
    ["Temp ºF", "98.6", "temperature", 37],
    ["Temperature", "36.6 °C", "temperature", 36.6],
    ["Temperature", "98.6°F", "temperature", 37],
    ["SpO₂ (%)", "97", "oxygen", 97],
    ["Oxygen saturation", "97%", "oxygen", 97],
    ["Pulse oximetry", "0.57", "oxygen", 57],
    ["SpO2", "97 % SpO2", "oxygen", undefined],
    ["Height (cm)", "180", "height", 180],
    ["Height in m", "1.8", "height", 180],
    ["Height in feet", "5.5", "height", 167.64],
    ["Height (in)", "71", "height", 180.34],
    ["Größe", "180 cm", "height", 180],
    ["Height", "5'11\"", "height", 180.34],
    ["Height", "5 ft 11 in", "height", 180.34],
    ["Height", "5′11.5″", "height", 181.61],
    ["Height", "6ft", "height", 182.88],
    ["Height", "5 ft 14 in", "height", undefined],
  ])("reads %s of %s", async (header, cell, kind, expected) => {
    const { columns, readings, problems } = await read(
      `Date;${header}\n2026-11-10;"${cell.replaceAll('"', '""')}"`,
    );
    expect(columns[1]?.role).toBe(kind);
    if (expected === undefined) {
      expect(readings).toEqual([]);
      expect(problems[0]?.reason).toContain("isn't a number Health can read");
    } else {
      expect(readings[0]?.values[0]?.kind).toBe(kind);
      expect(readings[0]?.values[0]?.value).toBeCloseTo(expected, 4);
    }
  });
  // "5.11" feet was saved as 155.8 cm without a word.
  it.each([
    ["5.11", true],
    ["5,5", true],
    ["5.75", false],
    ["6.0", false],
    ["6", false],
  ])("asks whether %s feet is a decimal: %s", async (cell, asks) => {
    const { readings } = await read(`Date;Height (ft);Pulse\n2026-11-10;${cell};60`);
    const doubt = asks ? `“${cell}” read as a decimal` : undefined;
    expect(readings.find(({ values }) => values[0]?.kind === "height")).toMatchObject({
      unusual: asks,
      ...(asks ? { doubt } : {}),
    });
    // The rest of the row is in no doubt.
    expect(readings.find(({ values }) => values[0]?.kind === "heartRate")?.unusual).toBe(false);
  });
  // It is height in French, and the waist in French and German: 85 cm of waist became a height.
  it("leaves it to the person what a “Taille” column is", async () => {
    expect((await read("Date;Taille (cm);Poids (kg)\n2026-11-10;85;72")).columns[1]?.role).toBe(
      "skip",
    );
  });
  it("asks for the unit when nothing says it", async () => {
    expect((await read("Date,Glucose\n2026-11-10,110")).needsUnit).toEqual([1]);
    expect(unitIn("oxygen", "%")).toBeUndefined();
  });
  it("still finds the pulse beside the oxygen, and no temperature but the body's", async () => {
    const { columns } = await read("Date,SpO2,Pulse,Room temperature\n2026-11-10,97,60,21");
    expect(columns.map(({ role }) => role)).toEqual(["date", "oxygen", "heartRate", "skip"]);
  });
  it("leaves out the height a scale repeats in every row, but not one that changes", async () => {
    const roles = async (second: string) =>
      (
        await read(`Date,Weight (kg),Height (cm)\n2026-11-10,70,180\n2026-11-11,71,${second}`)
      ).columns.map(({ role }) => role);
    expect(await roles("180")).toEqual(["date", "weight", "skip"]);
    expect(await roles("181")).toEqual(["date", "weight", "height"]);
    const only = await read("Date,Height (cm)\n2026-11-10,180\n2026-11-11,180");
    expect(only.columns[1]?.role).toBe("height");
  });
});

it("shows a card for them only once there is something recorded", () => {
  const ids = (entries: Measurement[]) =>
    cardsToShow(buildDashboard(entries, NOW)).map(({ id }) => id);
  const usual = ["steps", "heartRate", "sleep", "weight", "blood-pressure"];
  expect(ids([])).toEqual(usual);
  expect(ids([reading("glucose", 5.6), reading("oxygen", 97)])).toEqual([
    ...usual,
    "glucose",
    "oxygen",
  ]);
});
it("sums each of them up for an appointment", () => {
  const entries = [
    reading("glucose", 6, 12),
    reading("glucose", 5, 10),
    reading("glucose", 7, 11),
    reading("weight", 70),
    reading("temperature", 38),
  ];
  expect(occasionalSummary(entries)).toEqual([
    { kind: "glucose", average: 6, least: 5, most: 7, count: 3, last: entries[0] },
    { kind: "temperature", average: 38, least: 38, most: 38, count: 1, last: entries[4] },
  ]);
  const records = {
    medications: [],
    conditions: [],
    immunisations: [],
    doses: [],
    entries: [...entries, { ...reading("oxygen", 90), at: new Date("2026-10-01T08:00:00Z") }],
    foreign: [],
  };
  expect(appointment(records, NOVEMBER, NOW).occasional.map(({ kind }) => kind)).toEqual([
    "glucose",
    "temperature",
  ]);
});
it("saves them, reads them back and gives them to another health app", async () => {
  const pod = createDemoPod({ root: ROOT });
  const store = createHealthDataStore(pod.fetch, ROOT, `${ROOT}profile#me`);
  await store.initialize();
  const saved = { glucose: 5.6, temperature: 36.6, oxygen: 97, height: 180 } as const;
  for (const [kind, value] of Object.entries(saved))
    await store.addObservation(kind, {
      kind: kind as MetricKind,
      value,
      at: new Date("2026-11-10T08:00:00Z"),
      source: "Test",
    });
  const loaded = await loadMeasurements(store, NOVEMBER);
  expect(Object.fromEntries(loaded.map(({ kind, value }) => [kind, value]))).toEqual(saved);
  const { json } = await exportHealth(store, NOVEMBER, {
    clock: () => NOW,
    uuid: () => crypto.randomUUID(),
    unsaved: [],
  });
  const observations = JSON.parse(json).entry.map(
    ({ resource }: { resource: Record<string, never> }) => resource,
  );
  expect(
    observations.map(
      (entry: {
        code: { coding: [{ code: string }] };
        category: [{ coding: [{ code: string }] }];
        valueQuantity: { value: number; code: string };
      }) => [
        entry.code.coding[0].code,
        entry.category[0].coding[0].code,
        entry.valueQuantity.value,
        entry.valueQuantity.code,
      ],
    ),
  ).toEqual(
    expect.arrayContaining([
      ["15074-8", "laboratory", 5.6, "mmol/L"],
      ["8310-5", "vital-signs", 36.6, "Cel"],
      ["59408-5", "vital-signs", 97, "%"],
      ["8302-2", "vital-signs", 180, "cm"],
    ]),
  );
});
it("opens the page of each from search", () => {
  const folder = `${ROOT}health/`;
  for (const id of ["glucose", "temperature", "oxygen", "height"])
    expect(healthHref(`${folder}observations/2026-11.ttl#reading-${id}`, folder)).toBe(
      `/health/m/${id}`,
    );
});
