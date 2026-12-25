// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AppointmentRecords,
  appointment,
  dailySummary,
  dosesTaken,
  LISTED_READINGS,
  loadAppointment,
  presetStart,
  pressureSummary,
  symptomSummary,
  weightSummary,
} from "../src/apps/health/lib/data/appointment";
import type { DiaryEntry } from "../src/apps/health/lib/data/diary";
import { type DoseRecord, logDoses } from "../src/apps/health/lib/data/doses";
import { addMeasurement, NO_TIME } from "../src/apps/health/lib/data/metrics";
import { type ClinicalRecord, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { localZone, shift } from "../src/apps/health/lib/diary-time";
import type { Measurement, MetricKind } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

/** Local times throughout: the summary is written in the reader's own days. */
const local = (day: string, time = "12:00") => new Date(`${day}T${time}:00`);
const NOW = local("2026-10-31");
const RANGE = { start: local("2026-10-01", "00:00"), end: local("2026-11-01", "00:00") };
const PILL = "https://pod.test/health/medications/pill.ttl#it";
function record(partial: Partial<ClinicalRecord> = {}): ClinicalRecord {
  return {
    id: "pill",
    iri: PILL,
    etag: null,
    kind: "medications",
    name: "Example pill",
    note: "",
    dose: "1 tablet",
    date: "2026-01-01",
    frequency: "daily",
    times: ["08:00"],
    timeZone: localZone(),
    reminders: [],
    ...partial,
  };
}
let sequence = 0;
function dose(day: string, outcome: DoseRecord["outcome"] = "taken", scheduled = true): DoseRecord {
  const at = local(day, "08:00");
  return {
    iri: `https://pod.test/health/doses/x.ttl#${++sequence}`,
    statement: PILL,
    outcome,
    scheduledAt: scheduled ? at : null,
    at,
  };
}
function reading(kind: MetricKind, value: number, at: Date, id = String(++sequence)): Measurement {
  return { iri: `https://pod.test/x.ttl#${id}`, kind, value, at, source: "Watch" };
}
const pressure = (high: number, low: number, at: Date) => [
  reading("systolic", high, at),
  reading("diastolic", low, at),
];

describe("the dates offered", () => {
  it.each([
    ["30d", "2026-12-24", "2026-11-25"],
    ["3m", "2026-12-24", "2026-09-25"],
    ["1y", "2026-11-01", "2025-11-02"],
    // February has no 31st, so its last day stands in.
    ["3m", "2026-05-31", "2026-03-01"],
    ["1y", "2028-02-29", "2027-03-01"],
    ["3m", "2026-01-15", "2025-10-16"],
  ] as const)("%s up to %s starts on %s", (preset, today, start) => {
    expect(presetStart(preset, today)).toBe(start);
  });
});

describe("doses taken", () => {
  it("counts the doses due in the dates, without today's that is still open", () => {
    const logged = [
      dose("2026-09-29"),
      dose("2026-10-01"),
      dose("2026-10-02", "skipped"),
      dose("2026-10-30"),
      { ...dose("2026-10-03"), statement: "https://pod.test/other#it" },
    ];
    // 30 finished days; the dose of the 31st was due at 08:00 and can still be answered.
    expect(dosesTaken(record(), logged, RANGE, NOW)).toEqual({
      taken: 2,
      skipped: 1,
      expected: 30,
    });
  });
  it("starts at the first logged dose, and says so unless the medicine began that day", () => {
    const logged = [dose("2026-10-21"), dose("2026-10-22")];
    expect(dosesTaken(record(), logged, RANGE, NOW)).toEqual({
      taken: 2,
      skipped: 0,
      expected: 10,
      since: local("2026-10-21", "00:00"),
    });
    expect(dosesTaken(record({ date: "2026-10-21" }), logged, RANGE, NOW)).toEqual({
      taken: 2,
      skipped: 0,
      expected: 10,
    });
  });
  it("starts again when the schedule changed", () => {
    const changed = record({ scheduleChanged: local("2026-10-29", "07:00") });
    const logged = [dose("2026-10-01"), dose("2026-10-29"), dose("2026-10-30")];
    expect(dosesTaken(changed, logged, RANGE, NOW)).toEqual({
      taken: 2,
      skipped: 0,
      expected: 2,
      since: local("2026-10-29", "00:00"),
      // The one before the change was still taken.
      more: { taken: 1, skipped: 0 },
    });
  });
  it("never forgets doses logged before a schedule that has only just changed", () => {
    // Days changed this morning: nothing under the new ones has been answered or missed yet.
    const before = ["2026-10-28", "2026-10-29", "2026-10-30"].map((day) => dose(day));
    const logged = [...before, dose("2026-10-27", "skipped"), dose("2026-09-30")];
    const today = record({ times: ["20:00"], scheduleChanged: local("2026-10-31", "07:00") });
    expect(dosesTaken(today, logged, RANGE, NOW)).toEqual({ taken: 3, skipped: 1, expected: null });
    const weekly = record({ frequency: "weekly", scheduleChanged: local("2026-10-30", "07:00") });
    expect(dosesTaken(weekly, logged, RANGE, NOW)).toMatchObject({ taken: 3, skipped: 1 });
  });
  it("follows a medicine taken several times a day over a year", () => {
    // More doses than the scheduler works out in one go.
    const often = record({ date: "2025-01-01", times: ["06:00", "10:00", "14:00", "18:00"] });
    const year = { start: local("2025-10-31", "00:00"), end: local("2026-10-31", "00:00") };
    const first = local("2025-10-31", "06:00");
    const logged = [{ ...dose("2025-10-31"), at: first, scheduledAt: first }];
    expect(dosesTaken(often, logged, year, NOW)).toMatchObject({ taken: 1, expected: 365 * 4 });
  });
  it("only counts what was taken when there are no times to follow", () => {
    const logged = [
      dose("2026-10-05", "taken", false),
      dose("2026-10-06", "taken", false),
      dose("2026-10-07", "skipped"),
      dose("2026-09-05", "taken", false),
      dose("2026-11-05", "taken", false),
    ];
    const expected = { taken: 2, skipped: 1, expected: null };
    for (const frequency of ["none", "other"] as const)
      expect(dosesTaken(record({ frequency }), logged, RANGE, NOW)).toEqual(expected);
    expect(dosesTaken(record({ timeZone: "Not/A_Zone" }), logged, RANGE, NOW)).toEqual(expected);
  });
  it("says nothing when nothing was logged or due", () => {
    expect(dosesTaken(record(), [], RANGE, NOW)).toBeNull();
    expect(dosesTaken(record({ frequency: "none" }), [], RANGE, NOW)).toBeNull();
    expect(dosesTaken(record(), [dose("2026-10-31")], RANGE, NOW)).toMatchObject({
      expected: 1,
    });
    const over = record({ endDate: "2026-09-30" });
    expect(dosesTaken(over, [dose("2026-09-29")], RANGE, NOW)).toBeNull();
  });
});

describe("blood pressure", () => {
  it("gives averages and ranges, split by time of day when both have enough", () => {
    const mornings = [120, 124, 128].flatMap((high, index) =>
      pressure(high, 80, local(`2026-10-0${index + 1}`, "07:30")),
    );
    const evenings = [130, 134, 138].flatMap((high, index) =>
      pressure(high, 86, local(`2026-10-0${index + 1}`, "17:00")),
    );
    const noon = pressure(200, 110, local("2026-10-04", "12:00"));
    const all = pressureSummary([...mornings, ...evenings, ...noon]);
    expect(all?.rows).toEqual([
      {
        part: "all",
        count: 7,
        systolic: { average: 974 / 7, least: 120, most: 200 },
        diastolic: { average: 608 / 7, least: 80, most: 110 },
      },
      expect.objectContaining({
        part: "morning",
        count: 3,
        systolic: { average: 124, least: 120, most: 128 },
      }),
      expect.objectContaining({
        part: "evening",
        count: 3,
        systolic: { average: 134, least: 130, most: 138 },
      }),
    ]);
    // Two in the evening aren't enough to split by.
    expect(pressureSummary([...mornings, ...evenings.slice(0, 4)])?.rows).toHaveLength(1);
  });
  it("lists only the latest readings, and counts the rest and the unmatched values", () => {
    const many = Array.from({ length: 400 }, (_, index) =>
      pressure(100 + (index % 40), 70, new Date(RANGE.start.getTime() + index * 3_600_000)),
    ).flat();
    const result = pressureSummary([...many, reading("systolic", 140, local("2026-10-30"))]);
    expect(result?.listed).toHaveLength(LISTED_READINGS);
    expect(result?.listed[0]?.systolic.at).toEqual(
      new Date(RANGE.start.getTime() + 399 * 3_600_000),
    );
    expect(result).toMatchObject({ total: 400, unpaired: 1 });
  });
  it("has nothing to say without readings", () => {
    expect(pressureSummary([])).toBeNull();
    expect(pressureSummary([reading("diastolic", 80, NOW)])).toEqual({
      rows: [],
      listed: [],
      total: 0,
      unpaired: 1,
    });
  });
});

describe("readings that a file gave", () => {
  const from = (source: string, high: number, at: Date, note?: string) =>
    pressure(high, 80, at).map((entry) => ({ ...entry, source, ...(note ? { note } : {}) }));
  it("counts one that two files have once, and two at one time in one file twice", () => {
    const at = local("2026-10-02", "07:24");
    const seconds = new Date(at.getTime() + 20_000);
    const twice = pressureSummary([...from("Omron", 128, at), ...from("bp.csv", 128, seconds)]);
    expect(twice).toMatchObject({ total: 1, unpaired: 0 });
    expect(twice?.listed).toHaveLength(1);
    const others = [
      ...from("Omron", 128, at),
      ...from("bp.csv", 130, at),
      ...from("bp.csv", 128, local("2026-10-03", "07:24")),
    ];
    expect(pressureSummary(others)?.total).toBe(3);
    const pair = (id: string) =>
      from("bp.csv", 128, at).map((entry) => ({ ...entry, iri: `x#${id}-${entry.kind}` }));
    expect(pressureSummary([...pair("a"), ...pair("b")])?.total).toBe(2);
  });
  it("puts one without a time in neither part of the day", () => {
    const early = ["2026-10-01", "2026-10-02", "2026-10-03"].flatMap((day) =>
      from("bp.csv", 120, local(day, "08:00"), NO_TIME),
    );
    const late = ["2026-10-01", "2026-10-02", "2026-10-03"].flatMap((day) =>
      from("bp.csv", 120, local(day, "20:00")),
    );
    const result = pressureSummary([...early, ...late]);
    expect(result?.rows.map(({ part, count }) => [part, count])).toEqual([["all", 6]]);
    expect(result?.listed.map(({ timed }) => timed)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });
});

describe("other measurements", () => {
  it("gives the first and last weight whatever order they come in", () => {
    const last = reading("weight", 76, local("2026-10-20"));
    const first = reading("weight", 78, local("2026-10-02"));
    const middle = reading("weight", 80, local("2026-10-10"));
    expect(weightSummary([last, middle, first])).toEqual({
      first,
      last,
      count: 3,
      average: 78,
      least: 76,
      most: 80,
    });
    expect(weightSummary([])).toBeNull();
  });
  it("averages days, not readings, and only days with something recorded", () => {
    const steps = [
      reading("steps", 3000, local("2026-10-02", "09:00")),
      reading("steps", 5000, local("2026-10-02", "18:00")),
      reading("steps", 4000, local("2026-10-09")),
    ];
    expect(dailySummary(steps, "steps")).toEqual({
      kind: "steps",
      average: 6000,
      days: 2,
      least: 4000,
      most: 8000,
      overlapping: 0,
    });
    const heart = [
      reading("heartRate", 50, local("2026-10-02", "09:00")),
      reading("heartRate", 150, local("2026-10-02", "18:00")),
      reading("heartRate", 60, local("2026-10-09")),
    ];
    // The average of 100 and 60; the range is of single readings.
    expect(dailySummary(heart, "heartRate")).toEqual({
      kind: "heartRate",
      average: 80,
      days: 2,
      least: 50,
      most: 150,
      overlapping: 0,
    });
    expect(dailySummary(steps, "sleep")).toBeNull();
  });
});

describe("a day that two sources recorded", () => {
  const by = (entry: Measurement, source: string) => ({ ...entry, source });
  it("takes the higher total and never adds them, though one phone's parts do add up", () => {
    const steps = [
      by(reading("steps", 3000, local("2026-10-02", "09:00")), "iPhone"),
      by(reading("steps", 5000, local("2026-10-02", "18:00")), "iPhone"),
      by(reading("steps", 8500, local("2026-10-02", "12:00")), "Watch"),
      by(reading("steps", 1000, local("2026-10-03", "12:00")), "Watch (edited in Health)"),
      by(reading("steps", 2000, local("2026-10-03", "13:00")), "Watch"),
    ];
    expect(dailySummary(steps, "steps")).toMatchObject({
      least: 3000,
      most: 8500,
      days: 2,
      overlapping: 1,
    });
    const night = local("2026-10-02", "23:30");
    const sleep = [
      by(reading("sleep", 7.5 * 3600, night, "apple-1"), "Watch"),
      by(reading("sleep", 7 * 3600, local("2026-10-03", "07:00"), "csv-1"), "fitbit.csv"),
    ];
    expect(dailySummary(sleep, "sleep")).toMatchObject({ most: 7.5, days: 1, overlapping: 1 });
  });
});

describe("symptoms", () => {
  const symptom = (
    symptomType: "bloating" | "headache" | "fatigue",
    day: string,
    severity: number | null,
  ) =>
    ({
      kind: "symptom",
      at: local(day),
      note: "",
      symptomType,
      severity,
      durationMinutes: null,
      url: `https://pod.test/${++sequence}`,
      etag: null,
    }) satisfies DiaryEntry;
  it("says how often, how bad and when last, the most frequent first", () => {
    const meal: DiaryEntry = {
      kind: "meal",
      at: NOW,
      note: "",
      foods: ["Toast"],
      ingredients: "",
      tags: [],
      url: "https://pod.test/meal",
      etag: null,
    };
    expect(
      symptomSummary([
        symptom("headache", "2026-10-04", null),
        meal,
        symptom("bloating", "2026-10-20", 3),
        symptom("bloating", "2026-10-02", 8),
        symptom("bloating", "2026-10-03", 4),
        symptom("bloating", "2026-10-05", null),
        symptom("bloating", "2026-10-06", 5),
        symptom("fatigue", "2026-10-04", 2),
      ]),
    ).toEqual([
      { type: "bloating", count: 5, usual: 4, worst: 8, last: local("2026-10-20") },
      { type: "fatigue", count: 1, usual: 2, worst: 2, last: local("2026-10-04") },
      { type: "headache", count: 1, usual: null, worst: null, last: local("2026-10-04") },
    ]);
  });
});

describe("the whole summary", () => {
  const empty: AppointmentRecords = {
    medications: [],
    conditions: [],
    immunisations: [],
    doses: [],
    entries: [],
    foreign: [],
  };
  it("keeps to the dates, to medicines still taken, and newest records first", () => {
    const sleep = (day: string, time: string) =>
      reading("sleep", 8 * 3600, local(day, time), `apple-${++sequence}`);
    const result = appointment(
      {
        ...empty,
        medications: [
          record(),
          record({ iri: "old", name: "Old", endDate: "2026-10-05" }),
          record({ iri: "older", name: "Older", endDate: "2026-09-30" }),
        ],
        conditions: [
          record({ name: "Earlier", date: "2010-01-01" }),
          record({ name: "Later", date: "2020-01-01" }),
        ],
        immunisations: [
          record({ name: "2019", date: "2019-01-01" }),
          record({ name: "2025", date: "2025-01-01" }),
        ],
        entries: [
          reading("weight", 90, local("2026-09-30", "23:00")),
          reading("weight", 78, local("2026-10-01", "00:00")),
          reading("weight", 91, local("2026-11-01", "00:00")),
          // Began the evening before the dates do, and ended inside them.
          sleep("2026-09-30", "23:00"),
          // Ended before them.
          sleep("2026-09-30", "01:00"),
        ],
      },
      RANGE,
      NOW,
    );
    expect(result.medicines.map(({ record: { name } }) => name)).toEqual(["Example pill"]);
    // Whoever reads this may want to know what ended.
    expect(result.stopped.map(({ record: { name } }) => name)).toEqual(["Old"]);
    expect(result.conditions.map(({ name }) => name)).toEqual(["Later", "Earlier"]);
    expect(result.immunisations.map(({ name }) => name)).toEqual(["2025", "2019"]);
    expect(result.weight).toMatchObject({ count: 1, least: 78 });
    expect(result.daily).toEqual([
      { kind: "sleep", average: 8, days: 1, least: 8, most: 8, overlapping: 0 },
    ]);
    expect(appointment(empty, RANGE, NOW)).toEqual({
      medicines: [],
      stopped: [],
      conditions: [],
      immunisations: [],
      pressure: null,
      weight: null,
      daily: [],
      occasional: [],
      foreign: 0,
    });
  });
  it("leaves the night after the last evening out, whenever it began", () => {
    const stretch = (at: Date, hours: number) =>
      reading("sleep", hours * 3600, at, `apple-${++sequence}`);
    const nights = [
      stretch(local("2026-10-30", "23:00"), 8),
      // Ends before midnight on the last evening, and goes on after it.
      stretch(local("2026-10-31", "22:00"), 1),
      stretch(local("2026-10-31", "23:20"), 0.75),
      stretch(local("2026-11-01", "00:30"), 6),
    ];
    const month = appointment({ ...empty, entries: nights }, RANGE, local("2026-12-01"));
    expect(month.daily).toMatchObject([{ kind: "sleep", days: 1, least: 8, most: 8 }]);
  });
  it("leaves out a reading in another app's unit, and counts it", async () => {
    const root = "https://foreign.test/";
    const pod = createDemoPod({ root });
    const store = createHealthDataStore(pod.fetch, root, `${root}profile#me`);
    await addMeasurement(store, "kilos", "weight", 70, "kg", local("2026-10-05"));
    const url = `${root}health/observations/2026-10.ttl`;
    await addMeasurement(store, "pounds", "weight", 161, "kg", local("2026-10-06"));
    const pounds = (await (await pod.fetch(url)).text()).replaceAll(/KiloGM\b/g, "LB");
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: pounds,
    });
    const loaded = await loadAppointment(store, RANGE);
    expect(loaded.entries).toEqual([]);
    expect(appointment(loaded, RANGE, NOW)).toMatchObject({ weight: null, foreign: 2 });
    // One from the day before the dates isn't the summary's business.
    const later = { start: local("2026-10-06", "00:00"), end: RANGE.end };
    expect(appointment(await loadAppointment(store, later), later, NOW).foreign).toBe(1);
  });
  it("reads everything it needs from the pod, with doses from before the dates", async () => {
    const root = "https://appointment.test/";
    const owner = `${root}profile#me`;
    const pod = createDemoPod({ root });
    const store = createHealthDataStore(pod.fetch, root, owner);
    const save = (kind: "medications" | "conditions" | "immunisations") =>
      saveRecord(store, owner, kind, "one", record({ name: kind }), { create: true }, NOW);
    const statement = await save("medications");
    await save("conditions");
    await save("immunisations");
    for (const day of ["2026-09-20", "2026-08-01"])
      await logDoses(store, owner, [
        {
          id: `d-${day}`,
          statement,
          outcome: "taken",
          scheduledAt: local(day, "08:00"),
          at: local(day),
        },
      ]);
    await addMeasurement(store, "night", "sleep", 8, "h", local("2026-09-30", "23:00"));
    await addMeasurement(store, "before", "weight", 70, "kg", local("2026-09-28"));
    const loaded = await loadAppointment(store, RANGE);
    expect(loaded.medications.map(({ name }) => name)).toEqual(["medications"]);
    expect(loaded.conditions.map(({ name }) => name)).toEqual(["conditions"]);
    expect(loaded.immunisations.map(({ name }) => name)).toEqual(["immunisations"]);
    expect(loaded.doses.map(({ scheduledAt }) => scheduledAt)).toEqual([
      local("2026-09-20", "08:00"),
    ]);
    expect(loaded.entries.map(({ kind }) => kind)).toEqual(["sleep"]);
    expect(shift(RANGE.start, -1)).toEqual(local("2026-09-30", "00:00"));
  });
});
