// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { ensureSample, sampleGpx } from "../src/apps/health/demo/sample";
import { sampleRuns } from "../src/apps/health/demo/story";
import { buildDashboard, dashboardRange } from "../src/apps/health/lib/data/dashboard";
import { scheduledDoses } from "../src/apps/health/lib/data/doses";
import { importHealth, PartialImportError, writeSamples } from "../src/apps/health/lib/data/import";
import {
  addMeasurement,
  canonicalValue,
  displayValue,
  formatMetric,
  loadMeasurements,
  loadMetric,
  metricRange,
  readShard,
  summarizeMetric,
} from "../src/apps/health/lib/data/metrics";
import {
  type ClinicalRecord,
  isRecordDate,
  loadRecords,
  nextDose,
  type RecordDraft,
  saveRecord,
  scheduleFor,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore, healthTransport } from "../src/apps/health/lib/data/store";
import {
  importGpx,
  listWorkouts,
  loadWorkout,
  PartialGpxImportError,
  previewGpx,
} from "../src/apps/health/lib/data/workouts";
import {
  addRecord,
  Condition,
  emptyHealthDocument,
  Immunization,
  type Measurement,
  MedicationStatement,
  RecordDetails,
  Reminder,
  WorkoutFile,
  type WorkoutSummary,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const ROOT = "https://health.test/",
  OWNER = `${ROOT}profile#me`;
const NOW = new Date("2026-11-01T12:00:00Z");
const RANGE = { start: new Date("2026-10-01Z"), end: new Date("2026-12-01Z") };
function fixture(
  transform?: (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    fetch: typeof globalThis.fetch,
  ) => Promise<Response>,
) {
  const pod = createDemoPod({ root: ROOT });
  const fetch: typeof globalThis.fetch = transform
    ? (input, init) => transform(input, init, pod.fetch)
    : pod.fetch;
  const store = createHealthDataStore(fetch, ROOT, OWNER);
  return { pod, fetch, store };
}
function sample(id: string, kind: Measurement["kind"], at: string, value: number): Measurement {
  return {
    iri: `${ROOT}health/observations/samples#${id}`,
    kind,
    at: new Date(at),
    value,
    source: "Apple Health",
  };
}
async function* chunks(...parts: string[]) {
  yield* parts;
}
const fingerprint = async (text: string) => createHash("sha256").update(text).digest("hex");
function apple(value = "70", kind = "BodyMass", date = "2026-11-01 08:00:00 +0000", unit = "kg") {
  return `<Record type="HKQuantityTypeIdentifier${kind}" unit="${unit}" value="${value}" startDate="${date}" sourceName="Apple Health"/>`;
}
const DRAFT: RecordDraft = {
  name: "Example medication",
  note: "A note",
  dose: "1 tablet",
  date: "2026-11-01",
  frequency: "daily",
  times: ["08:00"],
  timeZone: "UTC",
};
/** A day's doses that are already due, in the medication's own zone. */
const dueBy = (record: ClinicalRecord, start: string, now: Date) =>
  scheduledDoses(record, [], new Date(start), new Date(now.getTime() + 1000), now).map(
    ({ scheduledAt }) => scheduledAt.toISOString(),
  );
const loadDashboard = async (store: ReturnType<typeof createHealthDataStore>, now: Date) =>
  buildDashboard(await loadMeasurements(store, dashboardRange(now)), now);
const EMPTY_WORKOUT: WorkoutSummary = {
  iri: `${ROOT}health/workouts/summary.ttl#it`,
  name: undefined,
  activity: undefined,
  start: undefined,
  end: undefined,
  distance: undefined,
  gpx: undefined,
  source: undefined,
};

describe("Health metric data over an in-memory pod", () => {
  it("validates units, writes canonical manual entries and aggregates sum versus mean", async () => {
    const { store } = fixture();
    expect(canonicalValue("weight", 150, "lb")).toBeCloseTo(68.0388555);
    expect(canonicalValue("sleep", 8, "h")).toBe(28800);
    expect(canonicalValue("systolic", 120, "mmHg")).toBe(120);
    expect(canonicalValue("diastolic", 80, "mm[Hg]")).toBe(80);
    expect(canonicalValue("heartRate", 65, "/min")).toBe(65);
    expect(() => canonicalValue("steps", 2, "kg")).toThrow("supported unit");
    expect(() => canonicalValue("weight", 2, "km")).toThrow();
    expect(formatMetric("steps", 1234)).toBe("1,234");
    expect(formatMetric("sleep", 28800)).toBe("8");
    expect(displayValue("weight", 72)).toBe(72);
    await addMeasurement(store, "w1", "weight", 150, "lb", NOW);
    await addMeasurement(
      store,
      "w2",
      "weight",
      70,
      "kg",
      new Date("2026-11-01T13:00:00Z"),
      "After lunch",
    );
    await addMeasurement(store, "s1", "steps", 100, "1", NOW);
    await addMeasurement(store, "s2", "steps", 200, "1", NOW);
    const weight = await loadMetric(store, "weight", RANGE);
    expect(weight.latest?.source).toBe("Manual entry");
    expect(weight.latest?.note).toBe("After lunch");
    expect(weight.entries).toHaveLength(2);
    expect(weight.average).toBeCloseTo((68.0388555 + 70) / 2);
    expect(weight.min).toBe(weight.max);
    expect((await loadMetric(store, "steps", RANGE, "week")).buckets[0]).toMatchObject({
      key: "2026-10-26",
      // One day with steps: a week of a total averages its days.
      value: 300,
      count: 1,
    });
    expect((await loadMetric(store, "sleep", RANGE)).average).toBeNull();
    expect(summarizeMetric([], "weight", "day")).toMatchObject({
      latest: undefined,
      min: null,
      max: null,
      average: null,
    });
    await expect(addMeasurement(store, "bad", "steps", 2.5, "1", NOW)).rejects.toThrow();
    const ties = summarizeMetric(
      [sample("b", "weight", NOW.toISOString(), 2), sample("a", "weight", NOW.toISOString(), 1)],
      "weight",
      "day",
    );
    expect(ties.entries.map((item) => item.value)).toEqual([2, 1]);
  });
  it("uses calendar ranges and reads only the months the dashboard covers", async () => {
    const reads: string[] = [];
    const { store } = fixture(async (input, init, fetch) => {
      if (!init?.method) reads.push(String(input));
      return fetch(input, init);
    });
    await writeSamples(
      store,
      [
        sample("old", "weight", "2026-10-25T08:00:00Z", 80),
        sample("new", "weight", "2026-11-01T08:00:00Z", 72),
        sample("bp", "systolic", "2026-11-01T08:00:00Z", 120),
        sample("bp2", "diastolic", "2026-11-01T08:00:00Z", 80),
        sample("older-bp2", "diastolic", "2026-10-31T08:00:00Z", 75),
      ],
      OWNER,
      () => {},
    );
    reads.length = 0;
    const dashboard = await loadDashboard(store, NOW);
    expect(reads).toEqual([
      `${ROOT}health/observations/2026-09.ttl`,
      `${ROOT}health/observations/2026-10.ttl`,
      `${ROOT}health/observations/2026-11.ttl`,
    ]);
    expect(dashboard[3]).toMatchObject({ latest: { value: 72 }, change: -10 });
    expect(dashboard[4]?.pressure).toEqual([
      { at: new Date("2026-11-01T08:00:00Z"), systolic: 120, diastolic: 80 },
    ]);
    expect(dashboard[4]?.observations.filter((entry) => entry.kind === "diastolic")).toHaveLength(
      2,
    );
    expect(dashboard[4]?.entries.every((entry) => entry.kind === "systolic")).toBe(true);
    expect(dashboard[0]?.change).toBeNull();
    expect((await loadMeasurements(store, RANGE)).length).toBe(5);
    expect(metricRange("7d", NOW).start.toISOString()).toBe("2026-10-26T00:00:00.000Z");
    expect(metricRange("30d", NOW).start.toISOString()).toBe("2026-10-02T23:00:00.000Z");
    expect(metricRange("1y", NOW).start.toISOString()).toBe("2025-11-02T00:00:00.000Z");
    // The period before ends where this one starts.
    for (const range of ["7d", "30d", "1y"] as const)
      expect(metricRange(range, NOW, 1).end).toEqual(metricRange(range, NOW).start);
    expect(metricRange("7d", NOW, 2).start.toISOString()).toBe("2026-10-11T23:00:00.000Z");
    const empty = await loadDashboard(fixture().store, NOW);
    expect(empty.every((card) => !card.latest)).toBe(true);
  });
  it("propagates storage, privacy and conflict failures without overwriting a shard", async () => {
    const { store } = fixture(async (input, init, fetch) =>
      String(input).endsWith("2026-10.ttl")
        ? new Response(null, { status: 500 })
        : fetch(input, init),
    );
    await expect(readShard(store, "observations/2026-10.ttl")).rejects.toMatchObject({
      status: 500,
    });
    const noAcl = fixture(async (input, init, fetch) =>
      init?.method === "PUT" && String(input).endsWith(".acl")
        ? new Response(null, { status: 403 })
        : fetch(input, init),
    );
    await expect(addMeasurement(noAcl.store, "private", "weight", 70, "kg", NOW)).rejects.toThrow();
    expect(noAcl.pod.has(`${ROOT}health/observations/2026-11.ttl`)).toBe(false);
    let conflict = false;
    const conflicting = fixture(async (input, init, fetch) =>
      conflict && init?.method === "PUT" && String(input).endsWith("2026-11.ttl")
        ? new Response(null, { status: 412 })
        : fetch(input, init),
    );
    await addMeasurement(conflicting.store, "w", "weight", 70, "kg", NOW);
    conflict = true;
    await expect(
      addMeasurement(conflicting.store, "w2", "weight", 71, "kg", NOW),
    ).rejects.toMatchObject({ status: 412 });
    expect((await loadMetric(conflicting.store, "weight", RANGE)).entries).toHaveLength(1);
  });
});

describe("Apple Health preview and streaming writes", () => {
  it("deduplicates reselected, reordered and overlapping exports by source record, not filename or index", async () => {
    const { store } = fixture();
    const step = apple("1200", "StepCount", "2026-11-01 08:00:00 +0000", "count");
    const weight = apple("76.3");
    const importText = (text: string) =>
      importHealth(store, OWNER, chunks(text), { preview: false, fingerprint });
    await importText(`<HealthData>${step}${weight}</HealthData>`);
    const original = (await loadMetric(store, "steps", RANGE)).entries[0]?.iri;
    // A new File object / export name has no role in the identity.
    await importText(`<HealthData>${step}${weight}</HealthData>`);
    expect((await loadMetric(store, "steps", RANGE)).buckets[0]?.value).toBe(1200);
    // Reordered attributes, records and a newly supported record don't shift IDs.
    const reordered =
      '<Record sourceName="Apple Health" startDate="2026-11-01 08:00:00 +0000" value="1200" unit="count" type="HKQuantityTypeIdentifierStepCount"/>';
    await importText(
      `<HealthData>${apple("65", "HeartRate", undefined, "count/min")}${weight}${reordered}${apple("84.1", "BodyMass", "2026-11-02 08:00:00 +0000")}</HealthData>`,
    );
    expect((await loadMetric(store, "steps", RANGE)).entries.map((entry) => entry.iri)).toEqual([
      original,
    ]);
    expect((await loadMetric(store, "weight", RANGE)).entries).toHaveLength(2);
    // Equal values/times with distinct source metadata remain distinct readings.
    await importText(
      `<HealthData>${step.replace("Apple Health", "Watch")}${step.replace("/>", ' endDate="2026-11-01 08:05:00 +0000"/>')}${step.replace("/>", ' creationDate="2026-11-01 08:06:00 +0000"/>')}</HealthData>`,
    );
    const total = await loadMetric(store, "steps", RANGE);
    expect(total.entries).toHaveLength(4);
    // The watch's are kept, but not added to what the other device counted that day.
    expect(total).toMatchObject({ buckets: [{ value: 3600, count: 3 }], overlapping: 1 });
    const shard = await store.read("observations/2026-11.ttl");
    expect(
      [...shard.document.observations].every((entry) =>
        /#apple-v2-[a-f0-9]{64}$/.test(entry.value),
      ),
    ).toBe(true);
  });
  // Every reading was saved a second time: the device's memory address and the time zone of the
  // phone differ from one export to the next.
  it("saves nothing twice when next month's export has the same readings", async () => {
    const { store } = fixture();
    const row = (address: string, start: string, end: string) =>
      `<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Watch" device="&lt;&lt;HKDevice: ${address}&gt;, name:Apple Watch, hardware:Watch6,1&gt;" unit="count" creationDate="${end}" startDate="${start}" endDate="${end}" value="120"/>`;
    const summer = row("0x2837c5f40", "2026-11-01 09:00:00 +0100", "2026-11-01 09:05:00 +0100");
    const winter = row("0x30110ab20", "2026-11-01 08:00:00 +0000", "2026-11-01 08:05:00 +0000");
    const other = winter
      .replace("Watch6,1", "Watch7,2")
      .replace(/creationDate="[^"]*"/, 'creationDate="then"');
    for (const rows of [summer, winter, winter + other])
      await importHealth(store, OWNER, chunks(`<HealthData>${rows}</HealthData>`), {
        preview: false,
        fingerprint,
      });
    expect((await loadMetric(store, "steps", RANGE)).entries).toHaveLength(2);
  });
  it("previews counts and date bounds without writing, then batches and merges conditionally", async () => {
    const { pod, store } = fixture();
    const text = `<HealthData>${apple()}${apple("1200", "StepCount", "2026-10-30 08:00:00 +0000", "count")}${apple("71", "BodyMass", "2026-11-02 08:00:00 +0000")}</HealthData>`;
    const preview = await importHealth(store, OWNER, chunks(text.slice(0, 200), text.slice(200)), {
      preview: true,
      fingerprint,
    });
    expect(preview).toMatchObject({
      samplesRead: 3,
      samplesWritten: 0,
      counts: { weight: 2, steps: 1 },
      start: "2026-10-30T08:00:00.000Z",
      end: "2026-11-02T08:00:00.000Z",
    });
    expect(pod.has(`${ROOT}health/`)).toBe(false);
    const events: number[] = [];
    const imported = await importHealth(store, OWNER, chunks(text), {
      preview: false,
      fingerprint,
      onProgress: (value) => events.push(value.samplesWritten),
    });
    expect(imported).toMatchObject({ samplesRead: 3, samplesWritten: 3, shardsWritten: 2 });
    expect(events).toContain(3);
    await importHealth(store, OWNER, chunks(text), { preview: false, fingerprint });
    expect((await loadMetric(store, "weight", RANGE)).entries).toHaveLength(2);
    const latestWeight = (await loadMetric(store, "weight", RANGE)).entries[0];
    if (!latestWeight) throw new Error("Missing imported weight");
    expect(
      (await store.read("observations/2026-11.ttl")).document.observation(latestWeight.iri).patient,
    ).toBe(OWNER);
    const empty = await importHealth(store, OWNER, chunks("<HealthData/>"), {
      preview: true,
      fingerprint,
    });
    expect(empty.start).toBeNull();
    expect(empty.end).toBeNull();
  });
  it("reports exactly the committed samples after malformed late XML, a failed shard and a network failure", async () => {
    const { store } = fixture();
    const first = Array.from({ length: 250 }, (_, index) =>
      apple(String(70 + index), "BodyMass", `2026-11-0${1 + (index % 9)} 08:00:00 +0000`),
    ).join("");
    const error = await importHealth(
      store,
      OWNER,
      chunks(`<HealthData>${first}`, apple(), "<broken></HealthData>"),
      { preview: false, fingerprint, mostHeld: 250 },
    ).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PartialImportError);
    expect((error as PartialImportError).progress).toMatchObject({
      samplesRead: 251,
      samplesWritten: 250,
      shardsWritten: 1,
    });
    expect((await loadMetric(store, "weight", RANGE)).entries).toHaveLength(250);
    const failed = fixture(async (input, init, fetch) =>
      init?.method === "PUT" && String(input).endsWith("2026-11.ttl")
        ? new Response(null, { status: 500 })
        : fetch(input, init),
    );
    const failure = await importHealth(
      failed.store,
      OWNER,
      chunks(
        `<HealthData>${apple("70", "BodyMass", "2026-10-31 08:00:00 +0000")}${apple()}</HealthData>`,
      ),
      { preview: false, fingerprint },
    ).catch((cause: unknown) => cause as PartialImportError);
    expect((failure as PartialImportError).progress).toMatchObject({
      samplesWritten: 1,
      shardsWritten: 1,
    });
    const network = fixture(async () => {
      throw new TypeError("Offline");
    });
    await expect(
      importHealth(network.store, OWNER, chunks(`<HealthData>${apple()}</HealthData>`), {
        preview: false,
        fingerprint,
      }),
    ).rejects.toBeInstanceOf(PartialImportError);
    await expect(
      importHealth(store, OWNER, chunks("<wrong/>"), { preview: true, fingerprint }),
    ).rejects.toMatchObject({ progress: { samplesWritten: 0 } });
  });
  it("rejects a shard with no ETag and preserves existing metadata", async () => {
    let strip = false;
    const { store } = fixture(async (input, init, fetch) => {
      const response = await fetch(input, init);
      if (strip && !init?.method && String(input).endsWith("2026-11.ttl")) {
        const headers = new Headers(response.headers);
        headers.delete("etag");
        return new Response(await response.text(), { status: response.status, headers });
      }
      return response;
    });
    await addMeasurement(store, "initial", "weight", 70, "kg", NOW, "Keep me");
    await writeSamples(store, [sample("new", "weight", NOW.toISOString(), 71)], OWNER, () => {});
    expect(
      (await loadMetric(store, "weight", RANGE)).entries.find((entry) =>
        entry.iri.endsWith("#initial"),
      )?.note,
    ).toBe("Keep me");
    strip = true;
    await expect(
      writeSamples(store, [sample("next", "weight", NOW.toISOString(), 72)], OWNER, () => {}),
    ).rejects.toThrow("strong ETag");
  });
});

describe("clinical records and reminders", () => {
  it.each([
    "medications",
    "conditions",
    "immunisations",
  ] as const)("preserves an external clinical reference when updating %s", async (kind) => {
    const { store } = fixture();
    await store.initialize();
    const path = `${kind}/external.ttl`;
    const iri = `${store.base}${path}#clinical-record`;
    const reference = "https://snomed.info/id/123456";
    const document = emptyHealthDocument();
    addRecord(document, { iri, kind, patient: OWNER, name: "Original", reference, reminders: [] });
    await store.write(path, document, { create: true });
    const { etag } = await store.read(path);
    await saveRecord(store, OWNER, kind, "external", DRAFT, { etag: etag as string }, NOW, iri);
    const changed = (await store.read(path)).document;
    const actual =
      kind === "medications"
        ? new MedicationStatement(iri, changed, DataFactory).medication
        : kind === "conditions"
          ? new Condition(iri, changed, DataFactory).code
          : new Immunization(iri, changed, DataFactory).vaccine;
    expect(actual).toBe(reference);
    expect(new RecordDetails(iri, changed, DataFactory).name).toBe(DRAFT.name);
  });
  it.each([
    ["Pacific/Auckland", "2026-11-01T05:00:00Z", "2026-10-31T19:00:00Z"],
    ["America/Los_Angeles", "2026-11-02T02:00:00Z", "2026-11-01T16:00:00Z"],
  ])("keeps today's overdue doses in %s, including timestamp-only reminders", async (timeZone, now, due) => {
    const { store } = fixture();
    await saveRecord(
      store,
      OWNER,
      "medications",
      "local",
      { ...DRAFT, timeZone },
      { create: true },
      new Date(now as string),
    );
    const record = (await loadRecords(store, "medications"))[0] as ClinicalRecord;
    const start = new Date(Date.parse(now as string) - 20 * 3600000).toISOString();
    expect(dueBy(record, start, new Date(now as string))).toEqual([
      new Date(due as string).toISOString(),
    ]);
    const reminders = [0, -86400000, 86400000].map(
      (offset) => new Date(Date.parse(due as string) + offset),
    );
    expect(dueBy({ ...record, date: "", reminders }, start, new Date(now as string))).toEqual([
      new Date(due as string).toISOString(),
    ]);
  });
  it("does not invent a clinical reference for an existing incomplete record", async () => {
    const { store } = fixture();
    await store.initialize();
    const document = emptyHealthDocument();
    const iri = `${store.base}conditions/incomplete.ttl#it`;
    document.mintCondition(iri);
    await store.write("conditions/incomplete.ttl", document, { create: true });
    const { etag } = await store.read("conditions/incomplete.ttl");
    await expect(
      saveRecord(store, OWNER, "conditions", "incomplete", DRAFT, { etag: etag as string }, NOW),
    ).rejects.toThrow("no clinical reference");
    expect(
      new Condition(iri, (await store.read("conditions/incomplete.ttl")).document, DataFactory)
        .code,
    ).toBeUndefined();
  });
  it("validates historical record dates separately from medication schedules", async () => {
    const { store } = fixture();
    for (const [kind, date] of [
      ["conditions", "1987-04-11"],
      ["immunisations", "1964-02-29"],
    ] as const) {
      await saveRecord(store, OWNER, kind, "history", { ...DRAFT, date }, { create: true }, NOW);
      expect((await loadRecords(store, kind))[0]).toMatchObject({ date, reminders: [] });
    }
    for (const date of ["0001-01-01", "1600-02-29", "9999-12-31"])
      expect(isRecordDate(date)).toBe(true);
    for (const date of [
      "",
      "0000-01-01",
      "1900-02-29",
      "1987-04-31",
      "1964-13-01",
      "1964-00-00",
      "64-01-01",
    ]) {
      expect(isRecordDate(date)).toBe(false);
      await expect(
        saveRecord(
          store,
          OWNER,
          "conditions",
          "invalid",
          { ...DRAFT, date },
          { create: true },
          NOW,
        ),
      ).rejects.toThrow("Choose a valid date");
    }
    await expect(
      saveRecord(
        store,
        OWNER,
        "medications",
        "old",
        { ...DRAFT, date: "1987-04-11" },
        { create: true },
        NOW,
      ),
    ).rejects.toThrow();
  });
  it("edits the loaded document and subject, preserving other subjects and preconditions", async () => {
    const { store } = fixture();
    await store.initialize();
    const path = "conditions/legacy.record.ttl";
    const iri = `${store.base}${path}#condition`;
    const document = emptyHealthDocument();
    for (const subject of [iri, `${store.base}${path}#other`])
      addRecord(document, {
        iri: subject,
        kind: "conditions",
        patient: OWNER,
        name: "Original",
        reference: `${subject}-concept`,
        note: "Keep history",
        reminders: [],
      });
    await store.write(path, document, { create: true });
    const loaded = await store.read(path);
    await saveRecord(
      store,
      OWNER,
      "conditions",
      "legacy.record",
      { ...DRAFT, name: "Updated", date: "1987-04-11" },
      { etag: loaded.etag as string },
      NOW,
      iri,
    );
    const changed = await store.read(path);
    expect(new RecordDetails(iri, changed.document, DataFactory).name).toBe("Updated");
    expect(
      new RecordDetails(`${store.base}${path}#other`, changed.document, DataFactory).name,
    ).toBe("Original");
    expect([...changed.document.conditions].map((entry) => entry.value).sort()).toEqual(
      [iri, `${store.base}${path}#other`].sort(),
    );
    expect(await readShard(store, "conditions/legacy.ttl")).toBeNull();
    await expect(
      saveRecord(
        store,
        OWNER,
        "conditions",
        "legacy.record",
        DRAFT,
        { etag: loaded.etag as string },
        NOW,
        iri,
      ),
    ).rejects.toMatchObject({ status: 412 });
  });
  it("describes a record named after another document from that document", async () => {
    const { store, pod } = fixture();
    await saveRecord(store, OWNER, "conditions", "real", DRAFT, { create: true }, NOW);
    const [real] = await loadRecords(store, "conditions");
    const pointer = await pod.fetch(`${ROOT}health/conditions/pointer.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `<real.ttl#it> a <${NS.HEALTH}Condition>.`,
    });
    expect(pointer.ok).toBe(true);
    const records = await loadRecords(store, "conditions");
    expect(records).toHaveLength(2);
    for (const record of records)
      expect(record).toMatchObject({ iri: real?.iri, etag: real?.etag, name: DRAFT.name });
  });
  it("round trips editable records and schedules using strong preconditions", async () => {
    const { store } = fixture();
    expect(await loadRecords(store, "conditions")).toEqual([]);
    await saveRecord(store, OWNER, "medications", "daily", DRAFT, { create: true }, NOW);
    await saveRecord(
      store,
      OWNER,
      "medications",
      "weekly",
      { ...DRAFT, name: "A weekly record", frequency: "weekly" },
      { create: true },
      NOW,
    );
    await saveRecord(
      store,
      OWNER,
      "conditions",
      "condition",
      { ...DRAFT, name: "Hay fever", frequency: "none" },
      { create: true },
      NOW,
    );
    await saveRecord(
      store,
      OWNER,
      "immunisations",
      "vaccine",
      { ...DRAFT, name: "Vaccine", frequency: "none" },
      { create: true },
      NOW,
    );
    const loaded = await loadRecords(store, "medications");
    expect(loaded.map((record) => record.name)).toEqual(["A weekly record", DRAFT.name]);
    const daily = loaded[1] as ClinicalRecord;
    expect(daily).toMatchObject(DRAFT);
    expect(daily.reminders).toHaveLength(90);
    expect(loaded.map((record) => dueBy(record, "2026-11-01T00:00:00Z", NOW).length)).toEqual([
      1, 1,
    ]);
    expect(nextDose(daily, NOW)?.toISOString()).toBe("2026-11-02T08:00:00.000Z");
    await saveRecord(
      store,
      OWNER,
      "medications",
      daily.id,
      { ...daily, name: "Updated", frequency: "none" },
      { etag: daily.etag as string },
      NOW,
    );
    const updated = (await loadRecords(store, "medications")).find(
      (record) => record.id === "daily",
    ) as ClinicalRecord;
    expect(updated.name).toBe("Updated");
    expect(updated.reminders).toEqual([]);
    expect(nextDose(updated, NOW)).toBeNull();
    expect((await loadRecords(store, "conditions"))[0]?.name).toBe("Hay fever");
    expect((await loadRecords(store, "immunisations"))[0]?.date).toBe(DRAFT.date);
    await expect(
      saveRecord(store, OWNER, "medications", daily.id, DRAFT, { etag: daily.etag as string }, NOW),
    ).rejects.toMatchObject({ status: 412 });
    await expect(
      saveRecord(store, OWNER, "conditions", "bad/id", DRAFT, { create: true }, NOW),
    ).rejects.toThrow("Invalid record ID");
    await expect(
      saveRecord(
        store,
        OWNER,
        "conditions",
        "blank",
        { ...DRAFT, name: " " },
        { create: true },
        NOW,
      ),
    ).rejects.toThrow("Enter a name");
    expect(scheduleFor("prn", { ...DRAFT, frequency: "none" }).kind).toBe("as-needed");
  });
  it("reads model-only records with missing optional fields and timestamp-only reminders", async () => {
    const { store } = fixture();
    await store.saveRecord(
      "legacy",
      {
        kind: "medications",
        name: "Legacy",
        patient: OWNER,
        reference: `${ROOT}medicine`,
        reminders: [
          { iri: `${ROOT}health/medications/legacy.ttl#r`, at: new Date("2026-11-01T08:00:00Z") },
          {
            iri: `${ROOT}health/medications/legacy.ttl#future`,
            at: new Date("2026-11-02T08:00:00Z"),
          },
        ],
      },
      { create: true },
    );
    const existing = await store.read("medications/legacy.ttl");
    const details = new RecordDetails(
      `${ROOT}health/medications/legacy.ttl#it`,
      existing.document,
      DataFactory,
    );
    details.name = undefined;
    details.reminders.add(`${ROOT}health/medications/legacy.ttl#undated`);
    new Reminder(
      `${ROOT}health/medications/legacy.ttl#undated`,
      existing.document,
      DataFactory,
    ).at = undefined;
    await store.write("medications/legacy.ttl", existing.document, {
      etag: existing.etag as string,
    });
    const legacy = (await loadRecords(store, "medications"))[0] as ClinicalRecord;
    expect(legacy).toMatchObject({
      name: "Unnamed record",
      dose: "",
      note: "",
      date: "",
      frequency: "none",
      times: ["08:00"],
      timeZone: "UTC",
    });
    expect(legacy.reminders).toHaveLength(2);
    expect(dueBy(legacy, "2026-11-01T00:00:00Z", NOW)).toHaveLength(1);
    expect(nextDose(legacy, NOW)?.toISOString()).toBe("2026-11-02T08:00:00.000Z");
    expect(nextDose({ ...legacy, reminders: [] }, NOW)).toBeNull();
    expect(
      dueBy(
        { ...legacy, reminders: [new Date("2026-10-31Z"), new Date("2026-11-03Z")] },
        "2026-11-01T00:00:00Z",
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("GPX workouts", () => {
  it("reports a saved route after an index failure and resumes with the same ID", async () => {
    let rejectIndex = true;
    const routeWrites: string[] = [];
    const { pod, store } = fixture(async (input, init, transport) => {
      const url = String(input);
      if (init?.method === "PUT" && url.endsWith("/route.gpx")) routeWrites.push(url);
      if (rejectIndex && init?.method === "PUT" && url.endsWith("/index.ttl"))
        return new Response(null, { status: 500 });
      return transport(input, init);
    });
    const xml = sampleGpx(NOW);
    await expect(importGpx(store, "resume", xml)).rejects.toBeInstanceOf(PartialGpxImportError);
    expect(pod.has(`${store.base}workouts/resume/route.gpx`)).toBe(true);
    expect(await listWorkouts(store)).toEqual([]);
    rejectIndex = false;
    await importGpx(store, "resume", xml);
    expect(routeWrites).toEqual(Array(2).fill(`${store.base}workouts/resume/route.gpx`));
    expect(await listWorkouts(store)).toHaveLength(1);
  });
  it("does not report a partial route when privacy or the route write fails", async () => {
    const { store } = fixture(async (input, init, transport) =>
      init?.method === "PUT" && String(input).endsWith("/route.gpx")
        ? new Response(null, { status: 500 })
        : transport(input, init),
    );
    await expect(importGpx(store, "failed", sampleGpx(NOW))).rejects.toMatchObject({ status: 500 });
  });
  it.each([
    "missing",
    "malformed",
    "rejected",
    "network",
    "unsafe",
  ])("keeps valid workout summaries and exposes a %s route error separately", async (failure) => {
    const { store, pod } = fixture();
    await importGpx(store, "good", sampleGpx(NOW));
    await importGpx(store, "bad", sampleGpx(NOW));
    const routeUrl = `${store.base}workouts/bad/route.gpx`;
    if (failure === "missing") await pod.fetch(routeUrl, { method: "DELETE" });
    if (failure === "malformed") await pod.fetch(routeUrl, { method: "PUT", body: "<gpx/>" });
    if (failure === "unsafe") {
      const index = await store.read("workouts/bad/index.ttl");
      new WorkoutFile(`${store.base}workouts/bad/index.ttl#it`, index.document, DataFactory).gpx =
        "https://evil.test/route.gpx";
      await store.write("workouts/bad/index.ttl", index.document, { etag: index.etag as string });
    }
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (String(input) === routeUrl && failure === "network") throw new Error("Offline");
      if (String(input) === routeUrl && failure === "rejected")
        return new Response(null, { status: 403 });
      expect(String(input)).not.toContain("evil.test");
      return pod.fetch(input, init);
    };
    const items = await listWorkouts(store);
    expect(items).toHaveLength(2);
    const [good, bad] = ["/good/", "/bad/"].map((id) =>
      items.find((item) => item.iri.includes(id)),
    ) as [WorkoutSummary, WorkoutSummary];
    expect((await loadWorkout(store, good, fetch)).route?.elevationGain).toBeGreaterThan(0);
    expect(bad).toMatchObject({ source: "GPX" });
    expect(await loadWorkout(store, bad, fetch)).toMatchObject({
      workout: bad,
      route: null,
      routeError: expect.any(String),
    });
  });
  it("previews segmented routes and loads the native workout without any map request", async () => {
    const { store, fetch } = fixture();
    expect(await listWorkouts(store)).toEqual([]);
    const xml = sampleGpx(new Date("2026-10-30Z"));
    const route = previewGpx(xml);
    expect(route.points).toHaveLength(91);
    expect(route.distance).toBeGreaterThan(500);
    expect(route.elevationGain).toBeGreaterThan(0);
    await importGpx(store, "run1", xml);
    await importGpx(store, "run2", sampleGpx(new Date("2026-11-01Z")));
    const workouts = await listWorkouts(store);
    expect(workouts[0]?.start?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(
      (await loadWorkout(store, workouts[0] as WorkoutSummary, fetch)).route?.points,
    ).toHaveLength(xml.match(/<trkpt /g)?.length ?? 0);
    expect(await loadWorkout(store, EMPTY_WORKOUT, fetch)).toEqual({
      workout: EMPTY_WORKOUT,
      route: null,
      routeError: null,
    });
    const sparse = previewGpx(
      '<gpx><trk><trkseg><trkpt lat="1" lon="2"/><trkpt lat="1.001" lon="2.001"><ele>10</ele></trkpt></trkseg><trkseg><trkpt lat="5" lon="6"><ele>20</ele></trkpt></trkseg></trk></gpx>',
    );
    expect(sparse.profile[0]?.elevation).toBeNull();
    expect(sparse.elevationGain).toBe(0);
    expect(sparse.distance).toBeLessThan(200);
    expect(() => previewGpx("<gpx/>")).toThrow("no track points");
    await expect(importGpx(store, "bad", "broken")).rejects.toThrow();
  });
  it("handles optional dates and reports unsafe route URLs and route failures", async () => {
    const { store, fetch } = fixture();
    await importGpx(store, "undated1", '<gpx><trkpt lat="1" lon="1"/></gpx>');
    await importGpx(store, "undated2", '<gpx><trkpt lat="1" lon="1"/></gpx>');
    expect(await listWorkouts(store)).toHaveLength(2);
    const document = emptyHealthDocument();
    document.mintWorkout(`${ROOT}health/workouts/summary.ttl#it`);
    await store.write("workouts/summary.ttl", document, { create: true });
    expect((await listWorkouts(store)).map(({ iri }) => iri)).toContain(
      `${ROOT}health/workouts/summary.ttl#it`,
    );
    for (const gpx of [
      "https://evil.test/health/workouts/route.gpx",
      `${ROOT}drive/route.gpx`,
      `${ROOT}health/workouts/%2fescape.gpx`,
      `${ROOT}health/workouts/%5cescape.gpx`,
      `${ROOT}health/workouts/route.gpx?q=1`,
      `${ROOT}health/workouts/route.gpx#fragment`,
      "https://name:secret@health.test/health/workouts/route.gpx",
    ])
      expect((await loadWorkout(store, { ...EMPTY_WORKOUT, gpx }, fetch)).routeError).toBeTruthy();
    await expect(
      loadWorkout(store, { ...EMPTY_WORKOUT, gpx: `${ROOT}health/workouts/missing.gpx` }, fetch),
    ).resolves.toMatchObject({ route: null, routeError: expect.any(String) });
  });
});

it("seeds realistic demo data once through the data writers and leaves existing pods alone", async () => {
  const { pod, fetch, store } = fixture();
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  await Promise.all([ensureSample(session, NOW), ensureSample(session, NOW)]);
  const before = pod.snapshot();
  await ensureSample(session, NOW);
  expect(pod.snapshot()).toEqual(before);
  await ensureSample({ ...session, fetch: (input, init) => fetch(input, init) }, NOW);
  expect(pod.snapshot()).toEqual(before);
  expect(
    (
      await loadMetric(store, "steps", {
        start: new Date("2026-09-01Z"),
        end: new Date("2026-12-01Z"),
      })
    ).entries,
  ).toHaveLength(62);
  expect(await loadRecords(store, "medications")).toHaveLength(4);
  expect(await loadRecords(store, "conditions")).toHaveLength(2);
  expect(await loadRecords(store, "immunisations")).toHaveLength(3);
  expect(await listWorkouts(store)).toHaveLength(sampleRuns(NOW).length);
  const broken: PodSession = { ...session, fetch: async () => new Response(null, { status: 500 }) };
  await expect(ensureSample(broken, NOW)).rejects.toThrow("Couldn't check");
  await expect(ensureSample(broken, NOW)).rejects.toThrow();
});

it("contains no retired placeholder namespace anywhere under the Health app", async () => {
  const root = fileURLToPath(new URL("../src/apps/health/", import.meta.url));
  async function inspect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const filename = `${path}/${entry.name}`;
      if (entry.isDirectory()) await inspect(filename);
      else
        expect(await readFile(filename, "utf8"), filename).not.toContain(
          ["TBD", "example"].join("."),
        );
    }
  }
  await inspect(root);
});

it("normalizes only explicitly marked demo metadata and refuses incomplete creation metadata", async () => {
  const pod = createDemoPod({ root: ROOT });
  const transport = healthTransport(pod.fetch);
  const absent = await transport(new Request(`${ROOT}health/not-here`, { method: "HEAD" }));
  expect(absent.headers.get("link")).toBe(`<${ROOT}health/not-here.acl>; rel="acl"`);
  for (const status of [200, 500]) {
    const faulty: typeof globalThis.fetch = async (input, init) =>
      init?.method === "HEAD" ? new Response(null, { status }) : pod.fetch(input, init);
    await expect(
      healthTransport(faulty)(`${ROOT}health/new-${status}/`, {
        method: "PUT",
        headers: { "if-none-match": "*" },
      }),
    ).rejects.toThrow("Couldn't inspect");
  }
});
