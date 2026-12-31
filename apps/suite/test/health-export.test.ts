// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  civilToday,
  exportHealth,
  exportRange,
  toFhirRecords,
} from "../src/apps/health/lib/data/export";
import { addMeasurement } from "../src/apps/health/lib/data/metrics";
import {
  type ClinicalRecord,
  type RecordDraft,
  saveRecord,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import type { Measurement } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://export.health.test/";
const OWNER = `${ROOT}profile#me`;
const at = (iso: string) => new Date(iso);
function reading(
  kind: Measurement["kind"],
  value: number,
  time: string,
  source = "Watch",
): Measurement {
  return {
    iri: `${ROOT}health/observations/x.ttl#${kind}-${time}`,
    kind,
    value,
    at: at(time),
    source,
  };
}
function record(partial: Partial<ClinicalRecord>): ClinicalRecord {
  return {
    id: "r",
    iri: `${ROOT}health/r.ttl#it`,
    etag: null,
    kind: "medications",
    name: "Example",
    note: "",
    dose: "",
    date: "2026-10-01",
    frequency: "none",
    times: ["08:00"],
    timeZone: "UTC",
    reminders: [],
    ...partial,
  };
}

describe("toFhirRecords", () => {
  it("maps readings, pairs blood pressure and skips what FHIR export can't carry", () => {
    const result = toFhirRecords(
      [
        reading("steps", 4000, "2026-10-02T10:00:00Z", "  "),
        reading("heartRate", 61, "2026-10-01T08:00:00Z"),
        reading("weight", 70.5, "2026-10-03T07:00:00Z"),
        reading("sleep", 25200, "2026-10-03T07:30:00Z"),
        reading("systolic", 120, "2026-10-04T09:00:00Z"),
        reading("diastolic", 80, "2026-10-04T09:00:00Z"),
        // Different sources at the same time are never paired.
        reading("systolic", 130, "2026-10-05T09:00:00Z", "Cuff"),
        reading("diastolic", 85, "2026-10-05T09:00:00Z", "Watch"),
        // Two systolic readings for one diastolic: ambiguous, so none is exported.
        reading("systolic", 118, "2026-10-06T09:00:00Z"),
        { ...reading("systolic", 119, "2026-10-06T09:00:00Z"), iri: `${ROOT}other#s` },
        reading("diastolic", 79, "2026-10-06T09:00:00Z"),
      ],
      [
        record({ name: "Daily pill", dose: "5 mg", frequency: "daily" }),
        record({ name: "Weekly shot", frequency: "weekly", times: ["18:30"], timeZone: " " }),
        record({ name: "Spray", frequency: "none", dose: "  " }),
        record({ name: "Undated", date: "" }),
      ],
      [
        record({ kind: "conditions", name: "Asthma", date: "2020-05-01" }),
        record({ kind: "conditions", name: "No onset", date: "2020-02-30" }),
      ],
    );
    expect(result.records.observations).toEqual([
      {
        id: "obs-1",
        metric: "heartRate",
        unit: "/min",
        value: 61,
        effective: "2026-10-01T08:00:00.000Z",
        source: "Watch",
      },
      {
        id: "obs-2",
        metric: "steps",
        unit: "{steps}",
        value: 4000,
        effective: "2026-10-02T10:00:00.000Z",
        source: "Entered in Health",
      },
      {
        id: "obs-3",
        metric: "weight",
        unit: "kg",
        value: 70.5,
        effective: "2026-10-03T07:00:00.000Z",
        source: "Watch",
      },
      {
        id: "obs-4",
        metric: "sleepDuration",
        unit: "h",
        value: 7,
        detail: "The time is when this sleep was noted.",
        effective: "2026-10-03T07:30:00.000Z",
        source: "Watch",
      },
      {
        id: "obs-5",
        metric: "bloodPressure",
        unit: "mm[Hg]",
        value: { systolic: 120, diastolic: 80 },
        effective: "2026-10-04T09:00:00.000Z",
        source: "Watch",
      },
    ]);
    expect(result.records.medications.map((med) => med.dosageText)).toEqual([
      "5 mg, Daily at 08:00 (UTC)",
      "Weekly at 18:30",
      "As needed",
    ]);
    expect(result.records.conditions).toEqual([
      { id: "cond-1", name: "Asthma", onset: "2020-05-01" },
    ]);
    expect(result.skipped).toEqual({
      unpairedBloodPressure: 5,
      undatedRecords: 2,
      unnamedDoses: 0,
      untimedWorkouts: 0,
    });
    expect(result.counts).toEqual({
      observations: 5,
      medications: 3,
      doses: 0,
      conditions: 1,
      immunisations: 0,
    });
  });
  it("says a night from a spreadsheet was noted, not begun, when somebody woke", () => {
    const night = { ...reading("sleep", 28_800, "2026-10-03T07:00:00Z"), iri: "x#csv-1" };
    expect(toFhirRecords([night], [], []).records.observations).toEqual([
      expect.objectContaining({ detail: "The time is when this sleep was noted." }),
    ]);
  });
  it("carries sleep stretches, workouts and immunisations, and counts what has no date", () => {
    const workout = {
      iri: "w",
      name: "Morning run",
      calories: 312.6 as number | undefined,
      activity: "Run",
      start: at("2026-10-05T07:00:00Z"),
      end: at("2026-10-05T07:31:30Z"),
      distance: 5204.6 as number | string | undefined,
      gpx: undefined,
      source: "GPX file" as string | undefined,
    };
    const result = toFhirRecords(
      [{ ...reading("sleep", 5000, "2026-10-03T23:10:00Z"), iri: "x#apple-1" }],
      [],
      [],
      [],
      [
        record({ kind: "immunisations", name: "Influenza vaccine", date: "2026-10-01" }),
        record({ kind: "immunisations", name: "Undated vaccine", date: "" }),
      ],
      [
        workout,
        { ...workout, calories: undefined, name: undefined, distance: "3 mi", source: undefined },
        {
          ...workout,
          calories: undefined,
          name: undefined,
          activity: undefined,
          distance: undefined,
          source: " ",
        },
        { ...workout, calories: undefined, end: undefined },
        { ...workout, calories: undefined, start: undefined },
      ],
    );
    expect(result.records.observations).toEqual([
      expect.objectContaining({
        value: 1.3889,
        detail: "The time is when this sleep began.",
      }),
      {
        id: "obs-2",
        metric: "exerciseDuration",
        unit: "min",
        value: 31.5,
        detail: "Workout: Morning run, Run\nDistance: 5.205 km\nCalories: 313 kcal",
        effective: "2026-10-05T07:00:00.000Z",
        source: "GPX file",
      },
      expect.objectContaining({
        detail: "Workout: Run\nDistance: 3 mi",
        source: "Entered in Health",
      }),
      expect.objectContaining({
        detail: "Workout: kind not recorded",
        source: "Entered in Health",
      }),
    ]);
    expect(result.records.immunizations).toEqual([
      { id: "imm-1", name: "Influenza vaccine", occurrence: "2026-10-01" },
    ]);
    expect(result.skipped).toMatchObject({ undatedRecords: 1, untimedWorkouts: 2 });
    expect(result.counts).toMatchObject({ observations: 4, immunisations: 1 });
  });
});

describe("blood pressure pairing", () => {
  const saved = (kind: "systolic" | "diastolic", value: number, operation: string) => ({
    ...reading(kind, value, "2026-10-04T00:00:00Z", "Manual entry"),
    iri: `${ROOT}health/observations/2026-10.ttl#${operation}-${kind}`,
  });
  it("pairs readings saved together even when they share a time and source", () => {
    const result = toFhirRecords(
      [
        saved("systolic", 120, "a"),
        saved("diastolic", 80, "a"),
        saved("systolic", 130, "b"),
        saved("diastolic", 85, "b"),
        // An operation missing its partner falls back to matching by time and source.
        { ...saved("systolic", 140, "c"), at: at("2026-10-05T00:00:00Z") },
        { ...reading("diastolic", 90, "2026-10-05T00:00:00Z", "Manual entry"), iri: "x#y" },
        // A fragment whose suffix names the other kind is not trusted.
        { ...saved("systolic", 150, "d"), kind: "diastolic" as const },
      ],
      [],
      [],
    );
    expect(result.records.observations.map((entry) => entry.value)).toEqual([
      { systolic: 120, diastolic: 80 },
      { systolic: 130, diastolic: 85 },
      { systolic: 140, diastolic: 90 },
    ]);
    expect(result.skipped.unpairedBloodPressure).toBe(1);
  });
});

describe("exportRange", () => {
  it("filters saved and unsaved measurements by date across a midnight rollback", async () => {
    const pod = createDemoPod({ root: ROOT });
    const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
    const one = reading("weight", 63, "2009-11-01T03:00Z");
    const two = reading("weight", 64, "2009-11-01T03:30Z");
    await addMeasurement(store, "one", "weight", one.value, "kg", one.at);
    await addMeasurement(store, "two", "weight", two.value, "kg", two.at);
    const opts = {
      clock: () => at("2009-11-02T12:00Z"),
      uuid: () => crypto.randomUUID(),
      unsaved: [one, two],
    };
    for (const date of ["2009-10-31", "2009-11-01"]) {
      const file = await exportHealth(store, exportRange(date, date, "America/Goose_Bay"), opts);
      expect(file.counts.observations).toBe(2);
      expect(file.json.includes(one.at.toISOString())).toBe(date === "2009-11-01");
      expect(file.json.includes(two.at.toISOString())).toBe(date === "2009-10-31");
    }
  });
  it("turns inclusive civil dates into a half-open range in the chosen zone", () => {
    expect(exportRange("2026-01-01", "2026-01-31", "UTC")).toEqual({
      start: at("2026-01-01T00:00:00Z"),
      end: at("2026-02-01T00:00:00Z"),
    });
    expect(exportRange("2026-10-31", "2026-10-31", "Pacific/Auckland")).toEqual({
      start: at("2026-10-30T11:00:00Z"),
      end: at("2026-10-31T11:00:00Z"),
    });
    expect(exportRange("2026-11-01", "2026-11-01", "America/New_York")).toEqual({
      start: at("2026-11-01T04:00:00Z"),
      end: at("2026-11-02T05:00:00Z"),
    });
    // Midnight is skipped in Santiago when DST starts; the day starts at 01:00.
    expect(exportRange("2026-09-06", "2026-09-06", "America/Santiago").start).toEqual(
      at("2026-09-06T04:00:00Z"),
    );
  });
  it("rejects invalid, reversed or out-of-range dates", () => {
    expect(() => exportRange("2026-02-30", "2026-03-01", "UTC")).toThrow(RangeError);
    expect(() => exportRange("2026-03-01", "", "UTC")).toThrow(RangeError);
    expect(() => exportRange("2026-03-02", "2026-03-01", "UTC")).toThrow(RangeError);
    expect(() => exportRange("2000-01-01", "2026-03-01", "Pacific/Auckland")).toThrow(
      "Choose dates between 2000 and 2099",
    );
    expect(() => exportRange("2026-03-01", "2099-12-31", "UTC")).toThrow(
      "Choose dates between 2000 and 2099",
    );
    expect(exportRange("2000-01-02", "2099-12-30", "Pacific/Kiritimati").start).toEqual(
      at("2000-01-01T10:00:00Z"),
    );
    expect(() => exportRange("2026-03-01", "2026-03-02", "Not/A_Zone")).toThrow();
  });
  it("reads today's date in the chosen zone", () => {
    expect(civilToday(at("2026-10-31T20:15:00Z"), "Pacific/Auckland")).toBe("2026-11-01");
    expect(civilToday(at("2026-11-01T02:00:00Z"), "America/New_York")).toBe("2026-10-31");
    // The Export page used to crash unless it was opened on a whole second.
    expect(civilToday(at("2026-11-01T02:00:00.123Z"), "America/New_York")).toBe("2026-10-31");
  });
});

describe("exportHealth", () => {
  it("serialises a FHIR bundle from the pod for the chosen range", async () => {
    const pod = createDemoPod({ root: ROOT });
    const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
    await addMeasurement(store, "in", "weight", 70, "kg", at("2026-10-15T08:00:00Z"));
    await addMeasurement(store, "out", "weight", 71, "kg", at("2026-12-15T08:00:00Z"));
    const draft: RecordDraft = {
      name: "Example medication",
      dose: "1 tablet",
      note: "",
      date: "2026-10-01",
      times: ["08:00"],
      timeZone: "UTC",
      frequency: "daily",
    };
    await saveRecord(
      store,
      OWNER,
      "medications",
      "med",
      draft,
      { create: true },
      at("2026-10-01T12:00:00Z"),
    );
    await saveRecord(
      store,
      OWNER,
      "immunisations",
      "flu",
      { ...draft, name: "Influenza vaccine", dose: "" },
      { create: true },
      at("2026-10-01T12:00:00Z"),
    );
    const run = (day: string) =>
      store.importGpx(
        `run-${day}`,
        `<gpx version="1.1"><trk><trkseg><trkpt lat="51.5" lon="-0.1"><time>${day}T07:00:00Z</time></trkpt><trkpt lat="51.51" lon="-0.1"><time>${day}T07:10:00Z</time></trkpt></trkseg></trk></gpx>`,
      );
    await run("2026-10-20");
    // Outside the dates.
    await run("2026-12-20");
    let n = 0;
    const exported = await exportHealth(store, exportRange("2026-10-01", "2026-11-30", "UTC"), {
      clock: () => at("2026-11-30T12:00:00Z"),
      uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
      unsaved: [
        reading("steps", 900, "2026-10-20T08:00:00Z"),
        reading("steps", 800, "2026-12-20T08:00:00Z"),
        reading("steps", 700, "2026-09-20T08:00:00Z"),
      ],
    });
    expect(exported.counts).toEqual({
      observations: 3,
      medications: 1,
      doses: 0,
      conditions: 0,
      immunisations: 1,
    });
    const bundle = JSON.parse(exported.json);
    expect(bundle.resourceType).toBe("Bundle");
    expect(
      bundle.entry.map(
        (entry: { resource: { resourceType: string } }) => entry.resource.resourceType,
      ),
    ).toEqual(["Immunization", "MedicationStatement", "Observation", "Observation", "Observation"]);
    expect(bundle.entry[0].resource).toMatchObject({
      vaccineCode: { text: "Influenza vaccine" },
      occurrenceDateTime: "2026-10-01",
    });
    expect(bundle.entry[3].resource).toMatchObject({
      code: { coding: [{ system: "http://loinc.org", code: "55411-3" }] },
      effectiveDateTime: "2026-10-20T07:00:00.000Z",
      valueQuantity: { value: 10, code: "min" },
    });
    expect(bundle.entry[2].resource.valueQuantity.value).toBe(70);
  });
});

it("keeps private workout notes out of the health app file", () => {
  const workout = {
    iri: "w",
    activity: "Run",
    name: undefined,
    note: "My private diary",
    start: at("2026-10-05T07:00:00Z"),
    end: at("2026-10-05T07:31:30Z"),
    distance: 500,
    gpx: undefined,
    source: "GPX",
  };
  const { records } = toFhirRecords([], [], [], [], [], [workout]);
  expect(records.observations[0]?.detail).toContain("Run");
  expect(JSON.stringify(records)).not.toContain(workout.note);
});
