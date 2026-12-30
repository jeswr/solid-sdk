// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it, vi } from "vitest";
import { fingerprint } from "../src/apps/health/lib/browser/chunks";
import { guessColumns } from "../src/apps/health/lib/csv/columns";
import { readReadings, toMeasurements } from "../src/apps/health/lib/csv/read";
import { readTables } from "../src/apps/health/lib/csv/table";
import { exportHealth, exportRange, toFhirRecords } from "../src/apps/health/lib/data/export";
import { previewHealthFile, saveHealthFile } from "../src/apps/health/lib/data/fhir-import";
import { saveImported } from "../src/apps/health/lib/data/import";
import {
  addMeasurement,
  isImported,
  isUntimed,
  loadMeasurements,
  startsAsleep,
} from "../src/apps/health/lib/data/metrics";
import { deleteReadings } from "../src/apps/health/lib/data/readings";
import { loadRecords, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  assertFhirBundle,
  type HealthRecords,
  serialiseFhirBundle,
} from "../src/apps/health/lib/fhir";
import {
  emptyHealthDocument,
  HealthIoError,
  type Measurement,
  addMeasurement as put,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://restore.health.test/";
const OWNER = `${ROOT}profile#me`;
const storeFor = () => createHealthDataStore(createDemoPod({ root: ROOT }).fetch, ROOT, OWNER);
const range = exportRange("2026-01-01", "2026-02-28", "UTC");
const day = "2026-01-09";
const effective = `${day}T10:00:00.000Z`;
const now = new Date(effective);
const options = { clock: () => now, uuid: () => crypto.randomUUID(), unsaved: [] };
const file = (content: Partial<HealthRecords>, patientReference?: string) =>
  serialiseFhirBundle(
    { observations: [], medications: [], conditions: [], ...content },
    {
      clock: options.clock,
      uuid: options.uuid,
      ...(patientReference ? { patientReference } : {}),
    },
  );
const weight = {
  id: "w",
  metric: "weight",
  value: 67.25,
  unit: "kg",
  source: "Manual entry",
  effective,
} as const;
const medicine = {
  id: "m",
  name: "Example",
  dosageText: "2, after food, Daily at 08:00, 12:00 and 19:00 (Europe/London)",
  start: day,
  end: "2026-01-12",
};
const bp = {
  id: "bp",
  metric: "bloodPressure",
  unit: "mm[Hg]",
  source: "Cuff",
  effective,
  value: { systolic: 109, diastolic: 68 },
} as const;
const importFile = (
  store: ReturnType<typeof storeFor>,
  json: string,
  progress = vi.fn(),
  signal = new AbortController().signal,
) => saveHealthFile(store, OWNER, previewHealthFile(json), progress, signal);

describe("restoring Health’s own FHIR file", () => {
  it.each([
    ["Pacific/Auckland", "2026-01-01", "2025-12"],
    ["Etc/GMT+12", "2025-12-31", "2026-01"],
  ] as const)("counts the CSV day in the adjacent month on restore in %s", async (zone, date, month) => {
    try {
      vi.stubEnv("TZ", zone);
      const store = storeFor();
      const [table] = await readTables(`Date,Steps\n${date},1234`);
      if (!table) throw new Error("Missing CSV table");
      const { readings } = await readReadings(
        table,
        { columns: guessColumns(table.header, table.rows) },
        now,
      );
      const samples = await toMeasurements(readings, {
        base: store.base,
        source: "steps.csv",
        fingerprint,
      });
      await saveImported(store, samples, OWNER, vi.fn());
      const window = exportRange(date, date, zone);
      const original = await loadMeasurements(store, window);
      expect(original).toMatchObject([
        { iri: expect.stringContaining(`/${month}.ttl#csv-`), value: 1234 },
      ]);
      const { json } = await exportHealth(store, window, options);
      expect(previewHealthFile(json).readings).toMatchObject([{ day: date }]);
      const write = vi.spyOn(store, "write");
      expect(await importFile(store, json)).toEqual({ added: 0, kept: 1, full: 0 });
      expect(write).not.toHaveBeenCalled();
      expect(await loadMeasurements(store, window)).toEqual(original);

      // A second identical sample is real. On the following restore the two
      // copies in different documents must be counted together.
      const [step] = toFhirRecords(original, [], []).records.observations;
      if (!step) throw new Error("Missing step count");
      const twice = file({ observations: [step, { ...step, id: "second" }] });
      expect(await importFile(store, twice)).toEqual({ added: 1, kept: 1, full: 0 });
      expect(await importFile(store, twice)).toEqual({ added: 0, kept: 2, full: 0 });
      const three = file({
        observations: [step, { ...step, id: "second" }, { ...step, id: "third" }],
      });
      expect(await importFile(store, three)).toEqual({ added: 1, kept: 2, full: 0 });
      expect(await loadMeasurements(store, window)).toHaveLength(3);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("counts paired pressures in both adjacent files by source and occurrence", async () => {
    const store = storeFor();
    const day = "2026-01-01";
    await store.initialize();
    for (const month of ["2025-12", "2026-01"]) {
      const path = `observations/${month}.ttl`;
      const document = emptyHealthDocument();
      if (month === "2025-12")
        put(
          document,
          {
            iri: `${store.base}${path}#csv-other`,
            kind: "steps",
            source: bp.source,
            at: now,
            value: 1234,
          },
          day,
        );
      for (const kind of ["systolic", "diastolic"] as const)
        put(
          document,
          {
            iri: `${store.base}${path}#csv-bp-${kind}`,
            kind,
            source: bp.source,
            at: now,
            value: bp.value[kind],
          },
          day,
        );
      await store.write(path, document, { create: true });
    }
    const pressure = { ...bp, effective: day };
    const json = file({
      observations: [
        pressure,
        { ...pressure, id: "copy" },
        { ...pressure, id: "other", source: "Other" },
      ],
    });
    expect(await importFile(store, json)).toEqual({ added: 1, kept: 2, full: 0 });
    expect(await importFile(store, json)).toEqual({ added: 0, kept: 3, full: 0 });
    const { document } = await store.read("observations/2026-01.ttl");
    expect([...document.observations]).toHaveLength(4);
  });
  it("counts only the latest target month alongside its neighbour on a write retry", async () => {
    const store = storeFor();
    const date = "2026-01-01";
    const json = file({
      observations: [
        weight,
        { ...weight, id: "one", effective: date },
        { ...weight, id: "two", effective: date },
      ],
    });
    await store.initialize();
    const write = store.write;
    const addWeight = async (month: string) => {
      const path = `observations/${month}.ttl`;
      const document = emptyHealthDocument();
      put(
        document,
        {
          iri: `${store.base}${path}#csv-weight`,
          kind: "weight",
          source: weight.source,
          at: now,
          value: weight.value,
        },
        date,
      );
      await write(path, document, { create: true });
    };
    await addWeight("2025-12");
    const writes = vi.spyOn(store, "write").mockImplementationOnce(async () => {
      await addWeight("2026-01");
      throw new HealthIoError(412, "write");
    });
    expect(await importFile(store, json)).toEqual({ added: 1, kept: 2, full: 0 });
    expect(writes).toHaveBeenCalledTimes(2);
    const { document } = await store.read("observations/2026-01.ttl");
    expect([...document.observations]).toHaveLength(2);
  });
  it.each([
    ["Asia/Tokyo", "America/Los_Angeles"],
    ["Pacific/Kiritimati", "Pacific/Honolulu"],
    ["Pacific/Honolulu", "Pacific/Kiritimati"],
  ] as const)("keeps January 1 readings without times between %s and %s", async (from, to) => {
    const date = "2026-01-01";
    const json = file({
      observations: [
        { ...weight, metric: "steps", unit: "{steps}", value: 1234, effective: date },
        { ...bp, effective: date },
        {
          ...weight,
          id: "sleep",
          metric: "sleepDuration",
          unit: "h",
          value: 7.5,
          effective: date,
          detail: "This is only the day this sleep was noted. No time was recorded.",
        },
      ],
    });
    const store = storeFor();
    try {
      vi.stubEnv("TZ", from);
      expect((await importFile(store, json)).added).toBe(3);
      vi.stubEnv("TZ", to);
      const january = exportRange(date, date, to);
      const { json: exported } = await exportHealth(store, january, options);
      const restored = assertFhirBundle(JSON.parse(exported)).entry ?? [];
      expect(
        restored.map(
          ({ resource }) => resource.resourceType === "Observation" && resource.effectiveDateTime,
        ),
      ).toEqual([date, date, date]);
      const readings = await loadMeasurements(store, january);
      expect(readings).toHaveLength(4);
      expect(readings.every((entry) => entry.untimed && entry.at.getHours() === 12)).toBe(true);
      const { document } = await store.read("observations/2026-01.ttl");
      for (const { iri } of readings) expect(document.instant(`${iri}-time`).day).toBe(date);
      expect(await importFile(store, json)).toEqual({ added: 0, kept: 3, full: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    { dosageText: "Two pills, Daily at 20:00 (UTC)" },
    { dosageText: "Two pills, Daily at 08:00 (UTC)" },
    { dosageText: "One pill, Daily at 20:00 (UTC)" },
    { dosageText: "One pill, Weekly at 08:00 (UTC)" },
    { dosageText: "One pill, Daily at 08:00 (Europe/Paris)" },
    { end: "2026-01-13" },
  ])("sets aside every prescription with a conflicting regimen before saving (%j)", async (change) => {
    const first = { ...medicine, dosageText: "One pill, Daily at 08:00 (UTC)" };
    const second = { ...first, ...change, id: "b", name: "EXAMPLE" };
    const json = file({ medications: [first, second] });
    const store = storeFor();
    const write = vi.spyOn(store, "write");
    expect(await importFile(store, json)).toEqual({ added: 0, kept: 0, full: 0 });
    expect(write).not.toHaveBeenCalled();
    expect(await loadRecords(store, "medications")).toEqual([]);
    const preview = previewHealthFile(json);
    expect(preview.records).toEqual([]);
    expect(preview.conflictingMedicines.map(({ id }) => id).sort()).toEqual(["b", "m"]);
  });
  it("keeps unrelated and identical prescriptions, even when the conflicting ones are interleaved", async () => {
    const later = { ...medicine, id: "later", start: "2026-01-11" };
    const json = file({
      medications: [
        medicine,
        later,
        { ...medicine, id: "same" },
        { ...later, id: "repeat" },
        { ...medicine, id: "different", dosageText: "As needed" },
      ],
      conditions: [{ id: "c", name: medicine.name, onset: medicine.start }],
    });
    const store = storeFor();
    expect(await importFile(store, json)).toEqual({ added: 2, kept: 1, full: 0 });
    expect(await loadRecords(store, "medications")).toMatchObject([{ date: later.start }]);
    expect(await loadRecords(store, "conditions")).toHaveLength(1);
    expect(previewHealthFile(json).conflictingMedicines).toHaveLength(3);
  });
  it("keeps space for a pair and counts another app’s unconvertible units towards the month", async () => {
    const store = storeFor();
    const document = emptyHealthDocument();
    const url = `${store.base}observations/2026-01.ttl`;
    const iri = `${url}#foreign`;
    put(document, { iri, kind: "weight", value: 19, at: now, source: "Another app" });
    document.observation(iri).unitCode = "[car_us]";
    const empty = document.observation(`${url}#blank`);
    vi.spyOn(document, "observations", "get").mockReturnValue([
      document.observation(iri),
      ...Array.from({ length: 9998 }, () => empty),
    ]);
    const write = vi.fn();
    const read = vi.fn(async () => ({ document, etag: '"1"', url }));
    expect(await importFile({ ...store, read, write }, file({ observations: [bp] }))).toEqual({
      added: 0,
      kept: 0,
      full: 1,
    });
    expect(write).not.toHaveBeenCalled();
    expect(document.observation(iri).unitCode).toBe("[car_us]");
  });
  it("handles a large month in batches and rejects text outside the export format", async () => {
    const store = storeFor();
    const many = Array.from({ length: 201 }, (_, i) => ({ ...weight, id: `w${i}` }));
    const json = file({
      observations: [
        ...many,
        { ...weight, id: "details", detail: "extra\nlines" },
        {
          ...weight,
          id: "sleep",
          metric: "sleepDuration",
          unit: "h",
          value: 6.1234,
          detail: "The time is when this sleep was noted.",
        },
      ],
      medications: [{ ...medicine, dosageText: "x".repeat(4097) }],
    });
    expect(previewHealthFile(json).unsupported).toBe(2);
    expect((await importFile(store, json)).added).toBe(202);
    expect((await importFile(store, json)).kept).toBe(202);
  });
  it("brings back Health's readings, medicines, vaccines and conditions, with no duplicate even on the original pod", async () => {
    const source = storeFor();
    await addMeasurement(source, "mine", "weight", 67.25, "kg", now);
    for (const kind of ["conditions", "immunisations", "medications"] as const)
      await saveRecord(
        source,
        OWNER,
        kind,
        "mine",
        {
          date: day,
          name: kind,
          dose: "2, after food",
          note: "Private",
          frequency: "daily",
          times: ["08:00", "12:00", "19:00"],
          timeZone: "Europe/London",
          endDate: medicine.end,
        },
        { create: true },
        now,
      );
    const { json } = await exportHealth(source, range, options);
    const preview = previewHealthFile(json);
    expect(preview.records).toHaveLength(3);
    expect(preview.readings).toHaveLength(1);
    const progress = vi.fn();
    const store = storeFor();
    expect(await importFile(store, json, progress)).toEqual({ added: 4, kept: 0, full: 0 });
    expect(progress).toHaveBeenLastCalledWith({ added: 4, kept: 0, full: 0 });
    expect(await loadRecords(store, "medications")).toEqual([
      expect.objectContaining({
        name: "medications",
        dose: "2, after food",
        note: "",
        frequency: "daily",
        times: ["08:00", "12:00", "19:00"],
        timeZone: "Europe/London",
        date: day,
        endDate: medicine.end,
      }),
    ]);
    for (const kind of ["conditions", "immunisations"] as const)
      expect(await loadRecords(store, kind)).toEqual([
        expect.objectContaining({ name: kind, date: day }),
      ]);
    expect(await loadMeasurements(store, range)).toEqual([
      expect.objectContaining({ kind: "weight", value: 67.25, source: "Manual entry", at: now }),
    ]);
    const again = await exportHealth(source, range, options);
    for (const destination of [store, source]) {
      const write = vi.spyOn(destination, "write");
      expect(await importFile(destination, again.json)).toEqual({ added: 0, kept: 4, full: 0 });
      expect(write).not.toHaveBeenCalled();
    }
  });
  it("retains pressure pairs, identical samples, seconds, sleep starts, date-only totals and all simple units", async () => {
    const entries: Measurement[] = (
      [
        "heartRate",
        "steps",
        "height",
        "glucose",
        "temperature",
        "oxygen",
        "sleep",
        "sleep",
        "sleep",
      ] as const
    ).map((kind, i) => ({
      iri: `https://other.test/month.ttl#${i === 6 ? "apple-" : "manual-"}${i}`,
      at: now,
      kind,
      source: "Watch",
      value: [74, 1234, 159.5, 6.2, 37, 99, 25001, 28800, 18200][i] as number,
      ...(i === 1 || i === 8 ? { untimed: true as const } : {}),
    }));
    const observations = [
      ...toFhirRecords(entries, [], []).records.observations,
      bp,
      { ...bp, id: "bp2", value: { systolic: 126, diastolic: 79 } },
      weight,
      { ...weight, id: "w2" },
    ];
    const json = file({ observations });
    const store = storeFor();
    expect(await importFile(store, json)).toEqual({ added: 13, kept: 0, full: 0 });
    const loaded = await loadMeasurements(store, range);
    expect(loaded.every(isImported)).toBe(true);
    expect(loaded).toHaveLength(15);
    expect(
      loaded
        .filter(isUntimed)
        .map((e) => e.kind)
        .sort(),
    ).toEqual(["sleep", "steps"]);
    expect(loaded.filter(startsAsleep).map((e) => e.value)).toEqual([25001]);
    expect(loaded.filter((e) => e.kind === "weight")).toHaveLength(2);
    const restored = toFhirRecords(loaded, [], []).records.observations;
    expect(restored.map(({ id: _, ...rest }) => rest)).toEqual(
      expect.arrayContaining(observations.map(({ id: _, ...rest }) => rest)),
    );
    const deleted = loaded.filter(
      (e) => e.kind === "diastolic" || e.kind === "systolic" || e.kind === "weight",
    );
    await deleteReadings(store, deleted);
    expect(await importFile(store, json)).toEqual({ added: 0, kept: 13, full: 0 });
    expect(await loadMeasurements(store, range)).toHaveLength(9);
  });
  it("accepts the exact weekly or as-needed wording and leaves unclear schedules, doses and workouts out", async () => {
    const json = file({
      medications: [
        { ...medicine, dosageText: "Weekly at 10:15 (UTC)" },
        { id: "n", name: "Another", start: day, dosageText: "As needed" },
        { id: "a", name: "Third", start: day, dosageText: "1 tablet, As needed" },
        ...[
          "Repeats as recorded elsewhere (P2D)",
          "Daily at 25:00 (UTC)",
          "Daily at 08:42 (Unknown/City)",
          "Weekly at 08:00 and 08:00 (UTC)",
          "Daily at 07:00, 20:15 (UTC)",
        ].map((dosageText, i) => ({ ...medicine, id: `x${i}`, dosageText })),
      ],
      observations: [{ ...weight, metric: "exerciseDuration", unit: "min" }],
      administrations: [{ id: "x", name: "Another", effective, taken: true }],
    });
    expect(previewHealthFile(json)).toMatchObject({ workouts: 1, doses: 1, unsupported: 5 });
    const store = storeFor();
    expect((await importFile(store, json)).added).toBe(3);
    expect(await loadRecords(store, "medications")).toMatchObject([
      { name: "Another", frequency: "none", dose: "" },
      { name: "Example", frequency: "weekly", times: ["10:15"], timeZone: "UTC" },
      { name: "Third", frequency: "none", dose: "1 tablet" },
    ]);
    expect((await importFile(store, file({ medications: [medicine] }))).kept).toBe(1);
    expect((await loadRecords(store, "medications"))[1]?.frequency).toBe("weekly");
  });
  it("rejects invalid bundles and named patients without dereferencing any address", () => {
    expect(() => previewHealthFile("{")).toThrow();
    expect(() => previewHealthFile("{}")).toThrow();
    expect(() =>
      previewHealthFile(file({ observations: [weight] }, "https://someone.test/Patient/a")),
    ).toThrow();
    expect(() =>
      previewHealthFile(
        file(
          { immunizations: [{ id: "v", name: "Flu", occurrence: day }] },
          "https://someone.test/Patient/a",
        ),
      ),
    ).toThrow();
    expect(previewHealthFile(file({}))).toMatchObject({ records: [], readings: [] });
    const bad = JSON.parse(file({ observations: [weight] }));
    bad.entry[0].resource.valueQuantity.unit = "lb";
    expect(() => previewHealthFile(JSON.stringify(bad))).toThrow();
  });
  it("counts unusable names, dates, quantities and unknown sleep times before any writes", () => {
    const withoutSource = JSON.parse(file({ observations: [weight] }));
    withoutSource.entry[0].resource.note[0].text = "Other";
    expect(previewHealthFile(JSON.stringify(withoutSource)).unsupported).toBe(1);
    expect(
      previewHealthFile(
        file({
          observations: [
            { ...weight, id: "a", value: -1 },
            { ...weight, id: "b", metric: "steps", value: 0.5, unit: "{steps}" },
            { ...weight, id: "c", metric: "sleepDuration", unit: "h" },
            { ...weight, id: "d", metric: "sleepDuration", unit: "h", detail: "Another meaning" },
            { ...weight, id: "e", value: 5, source: "x".repeat(5000) },
            { ...bp, value: { systolic: 120, diastolic: -1 } },
          ],
          conditions: [{ id: "c", name: "Condition", onset: effective }],
          medications: [{ ...medicine, start: "1900-01-01" }],
        }),
      ).unsupported,
    ).toBe(8);
  });
  it("keeps the first confirmed batch on cancellation, and can resume without duplicates after an uncertain write", async () => {
    const store = storeFor();
    const json = file({
      observations: [weight, { ...weight, id: "b", effective: "2026-02-19" }],
      medications: [medicine],
    });
    const stop = new AbortController();
    await expect(
      importFile(
        store,
        json,
        vi.fn(() => stop.abort()),
        stop.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await loadMeasurements(store, range)).toHaveLength(1);
    const original = store.write;
    const broken = {
      ...store,
      write: vi.fn(async (...args: Parameters<typeof original>) => {
        await original(...args);
        throw new Error("lost reply");
      }),
    };
    const progress = vi.fn();
    await expect(importFile(broken, json, progress)).rejects.toThrow("lost reply");
    expect(progress).toHaveBeenLastCalledWith({ added: 0, kept: 1, full: 0 });
    expect(await importFile(store, json)).toEqual({ added: 1, kept: 2, full: 0 });
  });
});

describe("FHIR dose dates", () => {
  it.each([
    { frequency: "weekdays", weekdays: [1, 3, 5] },
    { frequency: "days", interval: 2 },
    { frequency: "weeks", interval: 3 },
    { frequency: "weeks", interval: 1 },
    { frequency: "days", interval: 1 },
    { frequency: "weekly" },
    { frequency: "monthly" },
    { frequency: "daily" },
  ] as const)("round trips %o", async (rule) => {
    const store = storeFor();
    const draft = {
      ...rule,
      name: "Calendar",
      date: day,
      endDate: "2026-06-12",
      dose: "one",
      timeZone: "Europe/London",
      times: ["08:00", "19:00"],
      note: "",
    } as import("../src/apps/health/lib/data/records").RecordDraft;
    await saveRecord(store, OWNER, "medications", "pill", draft, { create: true }, now);
    const json = file(toFhirRecords([], await loadRecords(store, "medications"), []).records);
    const timing = JSON.parse(json).entry[0].resource.dosage[0].timing;
    expect(timing.repeat).toMatchObject({
      timeOfDay: ["08:00:00", "19:00:00"],
      boundsPeriod: { start: day, end: "2026-06-12" },
    });
    if (rule.frequency === "weekdays")
      expect(timing.repeat.dayOfWeek).toEqual(["mon", "wed", "fri"]);
    expect(previewHealthFile(json).records[0]?.draft).toMatchObject(draft);
  });
  it("never turns unsupported structured timing into a daily medicine from the text", async () => {
    const data = JSON.parse(file({ medications: [medicine] }));
    data.entry[0].resource.dosage[0].timing = { repeat: { period: 6, periodUnit: "h" } };
    const store = storeFor();
    await importFile(store, JSON.stringify(data));
    expect(await loadRecords(store, "medications")).toMatchObject([
      { frequency: "other", dose: medicine.dosageText, reminders: [] },
    ]);
  });
});

it("uses structured timing bounds and keeps unsupported timing words across a download", async () => {
  const { schedule } = await import("../src/apps/health/lib/data/records");
  const data = JSON.parse(file({ medications: [medicine] }));
  const dosage = data.entry[0].resource.dosage[0];
  const plan = (fields: object, words = "After food") => {
    dosage.text = words;
    dosage.timing = { repeat: { timeOfDay: ["09:00:00"], period: 1, periodUnit: "wk", ...fields } };
    return previewHealthFile(JSON.stringify(data)).records[0]?.draft;
  };
  expect(plan({ frequency: 1 })).toMatchObject({
    dose: "After food",
    date: medicine.start,
    endDate: medicine.end,
    frequency: "weekly",
  });
  expect(
    plan({ dayOfWeek: ["mon"], boundsPeriod: { end: medicine.end } }, "After food (morning)"),
  ).toMatchObject({ frequency: "weekdays", weekdays: [1], dose: "After food (morning)" });
  expect(plan({ boundsPeriod: { start: "2026-01-11" } })).toMatchObject({ date: "2026-01-11" });
  expect(plan({ boundsPeriod: { start: "2025-01-10" } })).toMatchObject({ frequency: "other" });
  expect(plan({ boundsPeriod: { start: "2026-02-11" } })).toMatchObject({ frequency: "other" });
  expect(plan({ frequency: 3 })).toMatchObject({ frequency: "other" });
  const store = storeFor();
  await importFile(store, JSON.stringify(data));
  const [record] = await loadRecords(store, "medications");
  if (!record) throw Error("No text-only medicine");
  expect(schedule(record)).toBe("Schedule in words only");
  expect(
    previewHealthFile(file(toFhirRecords([], [record], []).records)).records[0]?.draft,
  ).toMatchObject({ frequency: "other", dose: "After food" });
});
