// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { scheduledDoses } from "../src/apps/health/lib/data/doses";
import { exportHealth, exportRange, toFhirRecords } from "../src/apps/health/lib/data/export";
import { previewHealthFile, saveHealthFile } from "../src/apps/health/lib/data/fhir-import";
import {
  type ClinicalRecord,
  loadRecords,
  nextDose,
  type RecordDraft,
  saveRecord,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { assertFhirBundle, serialiseFhirBundle } from "../src/apps/health/lib/fhir";
import type { Timing } from "../src/apps/health/lib/fhir/timing";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://exchange.test/";
const owner = `${root}profile#me`;
const storeFor = () => createHealthDataStore(createDemoPod({ root }).fetch, root, owner);
const start = "2026-11-02";
const end = "2027-06-01";
const now = new Date("2026-11-02T07:00Z");
const options = { uuid: () => crypto.randomUUID(), clock: () => now, unsaved: [] };
const window = exportRange("2026-11-01", "2027-06-01", "UTC");
const tablet: RecordDraft = {
  name: "Example",
  note: "",
  dose: "After food",
  date: start,
  endDate: end,
  frequency: "daily",
  times: ["08:00", "17:00"],
  timeZone: "Asia/Tokyo",
};
const raw = (timing?: Timing) =>
  serialiseFhirBundle(
    {
      conditions: [],
      observations: [],
      medications: [
        {
          id: "m",
          start,
          end,
          name: tablet.name,
          dosageText: tablet.dose,
          ...(timing ? { timing } : {}),
        },
      ],
    },
    { clock: options.clock, uuid: options.uuid },
  );
const data = (repeat: object, text = tablet.dose) => {
  const doc = JSON.parse(raw());
  doc.entry[0].resource.dosage = [{ text, timing: { repeat } }];
  return doc;
};
const one = (json: string) =>
  JSON.parse(json).entry.find(
    (item: { resource: { resourceType: string } }) =>
      item.resource.resourceType === "MedicationStatement",
  ).resource;
const draft = (json: string) => previewHealthFile(json).records[0]?.draft;
const preview = (repeat: object, text?: string) => draft(JSON.stringify(data(repeat, text)));
const restore = async (json: string) => {
  const store = storeFor();
  await saveHealthFile(
    store,
    owner,
    previewHealthFile(json),
    () => {},
    new AbortController().signal,
  );
  return store;
};
describe("FHIR R4 medicine timing", () => {
  it.each([
    { frequency: "daily" },
    { frequency: "weekly" },
    { frequency: "weekdays", weekdays: [1, 3, 5] },
    { frequency: "days", interval: 2 },
    { frequency: "weeks", interval: 3 },
    { frequency: "monthly" },
    { frequency: "weeks", interval: 1 },
    { frequency: "days", interval: 1 },
  ] as const)("communicates %o without a conflicting period or a partial daily repeat", async (rule) => {
    const store = storeFor();
    const plan = { ...tablet, ...rule } as RecordDraft;
    await saveRecord(store, owner, "medications", "example", plan, { create: true }, now);
    const low = toFhirRecords([], await loadRecords(store, "medications"), []).records
      .medications[0];
    expect.soft(low?.timing?.repeat).not.toHaveProperty("period");
    expect.soft(low?.timing?.repeat).not.toHaveProperty("periodUnit");
    const { json } = await exportHealth(store, window, options);
    assertFhirBundle(JSON.parse(json));
    const dosage = one(json).dosage[0];
    expect(dosage.text).toContain("08:00 and 17:00 (Asia/Tokyo)");
    if (["monthly", "days", "weeks"].includes(rule.frequency)) {
      expect.soft(dosage.timing).toBeUndefined();
      expect(dosage.text).toMatch(/Every [123] (?:day|week)s?|Monthly on day 2/);
    } else {
      expect(dosage.timing.repeat.timeOfDay).toEqual(["08:00:00", "17:00:00"]);
      if (rule.frequency === "weekly") expect.soft(dosage.timing.repeat.dayOfWeek).toEqual(["mon"]);
      if (rule.frequency === "weekdays")
        expect(dosage.timing.repeat.dayOfWeek).toEqual(["mon", "wed", "fri"]);
    }
    expect(draft(json)).toMatchObject(plan);
    expect(await loadRecords(await restore(json), "medications")).toMatchObject([plan]);
  });
  it("reads an ordinary daily time by itself and an exact weekly weekday with text", () => {
    expect
      .soft(preview({ timeOfDay: ["07:00:00"] }))
      .toMatchObject({ frequency: "daily", times: ["07:00"], dose: tablet.dose });
    expect(
      preview({ timeOfDay: ["08:00:00"], dayOfWeek: ["mon"] }, "One, Weekly at 08:00 (Asia/Tokyo)"),
    ).toMatchObject({ frequency: "weekly", timeZone: "Asia/Tokyo", dose: "One" });
  });
  it("keeps legacy directions from a Health file even when its old repeat cannot be followed", () => {
    const file = JSON.parse(raw());
    const med = file.entry[0].resource;
    med.id = `health-m-${"a".repeat(48)}`;
    med.dosage[0].text = "One, Repeats as recorded elsewhere (P2D)";
    expect(draft(JSON.stringify(file))).toMatchObject({
      frequency: "other",
      dose: med.dosage[0].text,
    });
  });
  it("allows legacy mixed repeats only while restoring a matching backup", () => {
    const repeat = { period: 2, periodUnit: "d", timeOfDay: ["08:00:00"] };
    const text = "One, Every 2 days at 08:00 (Asia/Tokyo)";
    expect.soft(() => raw({ repeat })).toThrow();
    expect.soft(() => assertFhirBundle(data(repeat, text))).toThrow();
    expect(preview(repeat, text)).toMatchObject({
      frequency: "days",
      interval: 2,
      dose: "One",
      timeZone: "Asia/Tokyo",
    });
  });
  it.each([
    { start: end, end: start },
    { start: "2026-11-04T01:00:00Z", end: "2026-11-04T00:00:00Z" },
    {},
  ])("refuses impossible or empty timing bounds %o and keeps the words only", (boundsPeriod) => {
    const repeat = { dayOfWeek: ["mon"], timeOfDay: ["08:00:00"], boundsPeriod };
    expect.soft(() => raw({ repeat })).toThrow();
    expect.soft(() => assertFhirBundle(data(repeat))).toThrow();
    expect(preview(repeat)).toMatchObject({ frequency: "other", dose: tablet.dose });
  });
  it.each([
    { start: "2026-10-02" },
    { start: "2027-07-01" },
    { end: "2026-10-01" },
    { end: "2027-07-01" },
    { start: "2026-11-04T08:00:00Z" },
    { end: "2026-11-04T16:00:00Z" },
  ])("keeps a repeat within the statement and at the same date precision %o", (boundsPeriod) => {
    expect(preview({ timeOfDay: ["08:00:00"], boundsPeriod })).toMatchObject({
      frequency: "other",
      dose: tablet.dose,
    });
  });
  it("ignores neither a second cadence nor a disagreeing list of clock times", () => {
    const file = data({ timeOfDay: ["08:00:00"] }, "Daily at 08:00 (UTC)");
    const dosage = file.entry[0].resource.dosage[0];
    dosage.timing.code = { text: "Every 2 days at 08:00 (UTC)" };
    expect(draft(JSON.stringify(file))?.frequency).toBe("other");
    dosage.text = "One";
    expect(draft(JSON.stringify(file))?.frequency).toBe("other");
    expect(preview({ timeOfDay: ["08:00:00"] }, "Daily at 09:00 (UTC)")?.frequency).toBe("other");
  });
  it.each([
    "One, Mon at 18:00 (Asia/Tokyo)",
    "One, Mon at 08:00 (Asia/Tokyo)",
    "One, Tue at 08:00 (Unknown/City)",
    "One, Weekly at 08:00 (Asia/Tokyo)",
    "One, Every 2 days at 08:00 (UTC)",
    "One, As needed",
    "One, Schedule in words only",
  ])("keeps conflicting directions intact without inventing reminders — %s", async (text) => {
    const json = JSON.stringify(data({ dayOfWeek: ["tue"], timeOfDay: ["08:00:00"] }, text));
    expect.soft(draft(json)).toMatchObject({ frequency: "other", dose: text });
    const store = await restore(json);
    expect((await loadRecords(store, "medications"))[0]).toMatchObject({
      frequency: "other",
      dose: text,
      reminders: [],
    });
    const second = await exportHealth(store, window, options);
    expect(one(second.json).dosage[0].timing).toBeUndefined();
    expect(draft(second.json)).toMatchObject({ frequency: "other", dose: text });
  });
  it.each([
    "2026-11-06T15:00:00Z",
    "2100-01-02",
  ])("keeps an unrepresentable end %s out of the plan before writing", async (limit) => {
    const file = data({ period: 1, periodUnit: "d", timeOfDay: ["08:00:00"] });
    file.entry[0].resource.effectivePeriod.end = limit;
    const json = JSON.stringify(file);
    expect(previewHealthFile(json)).toMatchObject({ unsupported: 1, records: [] });
    expect(await loadRecords(await restore(json), "medications")).toEqual([]);
  });
});

describe("a downloaded statement describes only the current plan", () => {
  const initial: RecordDraft = {
    ...tablet,
    date: "2026-12-01",
    timeZone: "UTC",
    frequency: "weekdays",
    weekdays: [2],
    times: ["08:00"],
  };
  const changed = async (
    edit: Partial<RecordDraft>,
    when = "2026-12-15T06:30Z",
    original = initial,
  ) => {
    const store = storeFor();
    await saveRecord(store, owner, "medications", "pill", original, { create: true }, now);
    const read = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
    const before = await read();
    const save = async (previous: ClinicalRecord, update: RecordDraft, at: string) => {
      await saveRecord(
        store,
        owner,
        "medications",
        "pill",
        update,
        { etag: previous.etag as string },
        new Date(at),
      );
    };
    await save(before, { ...original, ...edit }, when);
    const { json } = await exportHealth(store, window, options);
    const restoredStore = await restore(json);
    const restored = (await loadRecords(restoredStore, "medications"))[0] as ClinicalRecord;
    return { store, json, restored, restoredStore, read, save };
  };
  const times = (record: ClinicalRecord, from = "2026-12-01", to = "2026-12-17") =>
    scheduledDoses(record, [], new Date(from), new Date(to), new Date("2027-02-01")).map((row) =>
      row.scheduledAt.toISOString().slice(0, 16),
    );
  it("does not turn a past Tuesday into five days or add a second copy after an edit", async () => {
    const { store, json, restored, restoredStore, save, read } = await changed({
      weekdays: [1, 2, 3, 4, 5],
    });
    expect.soft(one(json).effectivePeriod.start).toBe("2026-12-15");
    expect.soft(one(json).dosage[0].timing.repeat.boundsPeriod.start).toBe("2026-12-15");
    expect.soft(times(restored)).toEqual(["2026-12-15T08:00", "2026-12-16T08:00"]);
    const current = await read();
    await save(current, { ...current, date: "2026-12-19", name: "Changed" }, "2026-12-19T12:00Z");
    await saveRecord(
      restoredStore,
      owner,
      "medications",
      restored.id,
      { ...restored, name: "New name" },
      { etag: restored.etag as string },
      new Date("2026-12-20"),
    );
    for (const target of [store, restoredStore]) {
      const result = await saveHealthFile(
        target,
        owner,
        previewHealthFile(json),
        () => {},
        new AbortController().signal,
      );
      expect.soft(result).toMatchObject({ kept: 1, added: 0 });
      expect.soft(await loadRecords(target, "medications")).toHaveLength(1);
    }
    expect(json).not.toContain(root);
  });
  it.each([
    [{ frequency: "days", interval: 3 }, "2026-12-16"],
    [{ frequency: "weeks", interval: 3 }, "2026-12-22"],
    [{ frequency: "weekly" }, "2026-12-15"],
    [{ frequency: "monthly", date: "2026-10-31" }, "2026-12-31"],
    [{ frequency: "daily" }, "2026-12-15"],
    [{ frequency: "none" }, "2026-12-15"],
  ] as const)("keeps the phase of %o from the first applicable day %s", async (edit, date) => {
    const { restored, json } = await changed({ ...edit, weekdays: undefined });
    expect.soft(one(json).effectivePeriod.start).toBe(date);
    expect.soft(restored.date).toBe(date);
    expect(restored.frequency).toBe(edit.frequency);
    expect(times(restored, "2026-11-01", date)).toEqual([]);
  });
  it("keeps only the evening on the first day when a new morning was never due", async () => {
    const { restored, json, restoredStore } = await changed(
      { weekdays: [1, 3], times: ["08:00", "17:00"], timeZone: "America/New_York" },
      "2026-12-14T18:00Z",
    );
    expect.soft(one(json).effectivePeriod.start).toBe("2026-12-14T17:00:00-05:00");
    expect
      .soft(times(restored))
      .toEqual(["2026-12-14T22:00", "2026-12-16T13:00", "2026-12-16T22:00"]);
    expect
      .soft(nextDose(restored, new Date("2026-12-14T12:00Z")))
      .toEqual(new Date("2026-12-14T22:00Z"));
    const again = (await exportHealth(restoredStore, window, options)).json;
    expect.soft(one(again)).toEqual(one(json));
  });
  it("does not offer a new repeat that had no eligible doses before the corrected end", async () => {
    const { restored, json } = await changed({ weekdays: [1, 2, 3], endDate: "2026-12-05" });
    expect.soft(one(json).dosage[0].timing).toBeUndefined();
    expect(restored).toMatchObject({ frequency: "other", endDate: "2026-12-05", reminders: [] });
  });
  it("does not move a continuous course forward when the last day is extended", async () => {
    const { restored } = await changed({ endDate: "2027-06-12" });
    expect(restored.date).toBe(initial.date);
  });
  it("keeps the original phase of a stopped schedule if only its end was corrected", async () => {
    const { restored } = await changed({ endDate: "2026-12-08" });
    expect(restored).toMatchObject({
      date: initial.date,
      frequency: initial.frequency,
      endDate: "2026-12-08",
    });
    expect(times(restored)).toEqual(["2026-12-01T08:00", "2026-12-08T08:00"]);
  });
});
