// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  adherence,
  asNeededDoses,
  type DoseLogInput,
  type DoseRecord,
  doseIri,
  doseRange,
  dosesToday,
  isCurrent,
  loadDoses,
  logDoses,
  medicationOf,
  removeDose,
  scheduledDoses,
} from "../src/apps/health/lib/data/doses";
import { exportHealth, exportRange, toFhirRecords } from "../src/apps/health/lib/data/export";
import {
  type ClinicalRecord,
  canDelete,
  deleteRecord,
  loadRecords,
  nextDose,
  type RecordDraft,
  saveRecord,
  scheduleFor,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { doses, dropDose, emptyHealthDocument, putDose } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://doses.test/";
const OWNER = `${ROOT}profile#me`;
const NOW = new Date("2026-11-10T12:00:00Z");
const STATEMENT = `${ROOT}health/medications/pill.ttl#it`;
type Transform = (
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  next: typeof globalThis.fetch,
) => Promise<Response>;
function setup(transform?: Transform) {
  const pod = createDemoPod({ root: ROOT });
  const fetch: typeof globalThis.fetch = transform
    ? (input, init) => transform(input, init, pod.fetch)
    : pod.fetch;
  return { pod, store: createHealthDataStore(fetch, ROOT, OWNER) };
}
const draft: RecordDraft = {
  name: "Example pill",
  dose: "1 tablet",
  note: "",
  date: "2026-10-01",
  time: "08:00",
  timeZone: "UTC",
  frequency: "daily",
};
const record = (partial: Partial<ClinicalRecord> = {}): ClinicalRecord => ({
  ...draft,
  id: "pill",
  iri: STATEMENT,
  etag: null,
  kind: "medications",
  reminders: [],
  ...partial,
});
const input = (partial: Partial<DoseLogInput> = {}): DoseLogInput => ({
  id: "dose-1",
  statement: STATEMENT,
  outcome: "taken",
  scheduledAt: new Date("2026-11-10T08:00:00Z"),
  at: new Date("2026-11-10T08:05:00Z"),
  ...partial,
});
const dose = (
  day: string,
  outcome: DoseRecord["outcome"] = "taken",
  time = "08:00",
): DoseRecord => ({
  iri: `${ROOT}health/doses/x.ttl#${day}-${time}`,
  statement: STATEMENT,
  outcome,
  scheduledAt: new Date(`${day}T${time}:00Z`),
  at: new Date(`${day}T${time}:00Z`),
});

describe("dose documents", () => {
  const iri = `${ROOT}health/doses/2026-11.ttl#a`;
  it("writes a taken dose in existing vocabulary and replaces it when it is skipped instead", () => {
    const document = emptyHealthDocument();
    const at = new Date("2026-11-10T08:05:00Z");
    const scheduledAt = new Date("2026-11-10T08:00:00Z");
    const medication = `${ROOT}medicine`;
    putDose(document, {
      iri,
      statement: STATEMENT,
      patient: OWNER,
      medication,
      outcome: "taken",
      scheduledAt,
      at,
    });
    expect(new Set([...document].map((quad) => quad.predicate.value))).toEqual(
      new Set([
        `${NS.RDF}type`,
        `${NS.DCT}references`,
        `${NS.DCT}created`,
        `${NS.SCHEMA}actionStatus`,
        `${NS.SCHEMA}scheduledTime`,
        `${NS.SCHEMA}startTime`,
        ...[...document]
          .map((quad) => quad.predicate.value)
          .filter((predicate) => /#(medication|patient)$/.test(predicate)),
      ]),
    );
    expect(document.size).toBe(8);
    expect(doses(document)).toEqual([
      { iri, statement: STATEMENT, outcome: "taken", scheduledAt, at },
    ]);
    putDose(document, {
      iri,
      statement: STATEMENT,
      patient: OWNER,
      outcome: "skipped",
      scheduledAt: null,
      at,
    });
    // No start time, product or due time is left behind from the first outcome.
    expect(document.size).toBe(5);
    expect(doses(document)).toEqual([
      { iri, statement: STATEMENT, outcome: "skipped", scheduledAt: null, at },
    ]);
  });
  it("refuses unsafe addresses and dates, and forgets only its own statements", () => {
    const document = emptyHealthDocument();
    const base = {
      iri,
      statement: STATEMENT,
      patient: OWNER,
      outcome: "taken" as const,
      scheduledAt: null,
      at: NOW,
    };
    expect(() => putDose(document, { ...base, medication: "javascript:alert(1)" })).toThrow(
      "Invalid dose IRI",
    );
    expect(() => putDose(document, { ...base, at: new Date(Number.NaN) })).toThrow();
    expect(() => putDose(document, { ...base, scheduledAt: new Date(Number.NaN) })).toThrow();
    expect(document.size).toBe(0);
    putDose(document, base);
    const { namedNode, literal, quad } = DataFactory;
    const other = quad(namedNode(iri), namedNode(`${NS.RDFS}comment`), literal("Kept"));
    document.add(other);
    expect(dropDose(document, iri)).toBe(true);
    expect([...document]).toEqual([other]);
    expect(dropDose(document, iri)).toBe(false);
  });
  it("ignores anything that isn't a complete dose, and falls back to the due time", () => {
    const document = emptyHealthDocument();
    const { namedNode, literal, quad, blankNode } = DataFactory;
    const type = namedNode(`${NS.RDF}type`);
    const action = namedNode(`${NS.SCHEMA}ConsumeAction`);
    const status = namedNode(`${NS.SCHEMA}actionStatus`);
    const reference = namedNode(`${NS.DCT}references`);
    const completed = namedNode(`${NS.SCHEMA}CompletedActionStatus`);
    const due = quad(
      namedNode(`${iri}-due`),
      namedNode(`${NS.SCHEMA}scheduledTime`),
      literal("2026-11-02T08:00:00Z", namedNode(`${NS.XSD}dateTime`)),
    );
    for (const subject of [namedNode(`${iri}-due`), namedNode(`${iri}-timeless`), blankNode()]) {
      document.add(quad(subject, type, action));
      document.add(quad(subject, status, completed));
      document.add(quad(subject, reference, namedNode(STATEMENT)));
    }
    document.add(due);
    document.add(quad(namedNode(`${iri}-statusless`), type, action));
    expect(doses(document).map(({ iri: found, at }) => [found, at.toISOString()])).toEqual([
      [`${iri}-due`, "2026-11-02T08:00:00.000Z"],
    ]);
  });
});

describe("logging doses in the pod", () => {
  it("keeps one owner-only document a month and one outcome for each due dose", async () => {
    const { pod, store } = setup();
    await logDoses(store, OWNER, [
      input(),
      input({ id: "dose-2", scheduledAt: new Date("2026-10-31T08:00:00Z") }),
      input({ id: "as-needed", scheduledAt: null, at: new Date("2026-11-09T20:00:00Z") }),
    ]);
    expect(pod.has(`${ROOT}health/doses/2026-10.ttl`)).toBe(true);
    expect(pod.has(`${ROOT}health/doses/2026-11.ttl`)).toBe(true);
    const acl = await (await pod.fetch(`${ROOT}health/doses/.acl`)).text();
    expect(acl).toContain(OWNER);
    expect(acl).not.toMatch(/foaf\/0\.1\/Agent|AuthenticatedAgent/);
    // Another device skips the dose this one marked as taken: the latest tap replaces it.
    await logDoses(store, OWNER, [input({ id: "elsewhere", outcome: "skipped" })]);
    const loaded = await loadDoses(store, doseRange(NOW));
    expect(loaded).toHaveLength(3);
    const today = loaded.find((item) => item.iri === doseIri(store, input()));
    expect(today?.outcome).toBe("skipped");
    // Logging the same outcome again writes nothing.
    const before = pod.snapshot();
    await logDoses(store, OWNER, [input({ outcome: "skipped" })]);
    expect(pod.snapshot()).toEqual(before);
    await removeDose(store, today as DoseRecord);
    await removeDose(store, today as DoseRecord);
    expect(await loadDoses(store, doseRange(NOW))).toHaveLength(2);
  });
  it("keeps a dose logged elsewhere at the same moment", async () => {
    let race = true;
    const { pod, store } = setup(async (url, init, next) => {
      if (race && init?.method === "PUT" && String(url).endsWith("/doses/2026-11.ttl")) {
        race = false;
        await logDoses(createHealthDataStore(pod.fetch, ROOT, OWNER), OWNER, [
          input({ id: "other-device", statement: `${ROOT}health/medications/other.ttl#it` }),
        ]);
      }
      return next(url, init);
    });
    await logDoses(store, OWNER, [input()]);
    expect(
      (await loadDoses(store, doseRange(NOW))).map(({ iri }) => iri.split("#")[1]).sort(),
    ).toEqual(["dose-1", "other-device"]);
  });
  it("gives up on a document that never settles, and on failures that aren't conflicts", async () => {
    for (const [status, attempts] of [
      [412, 4],
      [500, 1],
    ] as const) {
      const puts = vi.fn();
      const { store } = setup(async (url, init, next) => {
        if (init?.method === "PUT" && String(url).endsWith("/doses/2026-11.ttl")) {
          puts();
          return new Response(null, { status });
        }
        return next(url, init);
      });
      await expect(logDoses(store, OWNER, [input()])).rejects.toMatchObject({ status });
      expect(puts).toHaveBeenCalledTimes(attempts);
    }
  });
  it("never overwrites a document the server gives no strong version for", async () => {
    const { pod, store } = setup();
    await logDoses(store, OWNER, [input()]);
    const weak = createHealthDataStore(
      async (url, init) => {
        const response = await pod.fetch(url, init);
        if (init?.method || !String(url).endsWith("/doses/2026-11.ttl")) return response;
        const headers = new Headers(response.headers);
        headers.delete("etag");
        return new Response(response.body, { status: response.status, headers });
      },
      ROOT,
      OWNER,
    );
    await expect(logDoses(weak, OWNER, [input({ outcome: "skipped" })])).rejects.toThrow(
      "strong ETag",
    );
  });
});

describe("what became of each dose", () => {
  it("tells apart taken, skipped, missed, due and later doses", () => {
    const logged = [dose("2026-11-07"), dose("2026-11-08", "skipped")];
    const states = (now: Date) =>
      scheduledDoses(record(), logged, new Date("2026-11-07Z"), new Date("2026-11-11Z"), now).map(
        ({ state }) => state,
      );
    expect(states(NOW)).toEqual(["taken", "skipped", "missed", "due"]);
    expect(states(new Date("2026-11-10T07:00:00Z"))).toEqual([
      "taken",
      "skipped",
      "missed",
      "later",
    ]);
  });
  it("counts a dose logged before its time of day changed, once, for that day", () => {
    const states = scheduledDoses(
      record({ time: "20:00" }),
      [dose("2026-11-07"), dose("2026-11-08", "taken", "20:00")],
      new Date("2026-11-07Z"),
      new Date("2026-11-10Z"),
      NOW,
    ).map(({ state }) => state);
    expect(states).toEqual(["taken", "taken", "missed"]);
  });
  it("follows saved reminder times when there is no schedule, and never a broken schedule", () => {
    const reminders = [new Date("2026-11-10T09:00:00Z"), new Date("2026-11-12T09:00:00Z")];
    const legacy = record({ date: "", reminders });
    expect(
      scheduledDoses(
        legacy,
        [dose("2026-11-09")],
        new Date("2026-11-10Z"),
        new Date("2026-11-11Z"),
        NOW,
      ),
    ).toMatchObject([{ scheduledAt: reminders[0], dose: null }]);
    expect(dosesToday([record({ timeZone: "Not/AZone" })], [], NOW)).toEqual([]);
  });
  it("lists today's doses in the order they are due, then by name", () => {
    const names = dosesToday(
      [
        record({ name: "Evening", time: "20:00" }),
        record({ name: "Zinc" }),
        record({ name: "Iron" }),
        record({ name: "As needed", frequency: "none" }),
      ],
      [],
      NOW,
    ).map(({ record: { name } }) => name);
    expect(names).toEqual(["Iron", "Zinc", "Evening"]);
  });
  it("counts the last seven finished days while today's dose is open", () => {
    const week = ["04", "05", "06", "08", "09"].map((day) => dose(`2026-11-${day}`));
    const logged = [dose("2026-11-01"), ...week, dose("2026-11-07", "skipped")];
    // 3 to 9 November: the 3rd was missed and the 7th skipped.
    expect(adherence(record(), logged, NOW)).toEqual({ taken: 5, skipped: 1, expected: 7 });
    // Once today's is taken, the week runs from the 4th to today.
    expect(adherence(record(), [...logged, dose("2026-11-10")], NOW)).toEqual({
      taken: 6,
      skipped: 1,
      expected: 7,
    });
  });
  it("never counts days before somebody began logging, or invents a figure", () => {
    expect(adherence(record(), [], NOW)).toBeNull();
    expect(adherence(record(), [dose("2026-11-09")], NOW)).toEqual({
      taken: 1,
      skipped: 0,
      expected: 1,
    });
    const asNeeded = record({ frequency: "none" });
    const logged = [
      { ...dose("2026-11-08"), scheduledAt: null },
      { ...dose("2026-11-09"), scheduledAt: null },
      dose("2026-11-09", "taken", "20:00"),
    ];
    expect(adherence(asNeeded, logged.slice(0, 1), NOW)).toBeNull();
    expect(asNeededDoses(asNeeded, logged).map(({ at }) => at.toISOString().slice(0, 10))).toEqual([
      "2026-11-09",
      "2026-11-08",
    ]);
  });
});

describe("records that end or are deleted", () => {
  it("ends a medication, and removes the end date again", async () => {
    const { store } = setup();
    const save = (input: RecordDraft, condition: Parameters<typeof saveRecord>[5]) =>
      saveRecord(store, OWNER, "medications", "pill", input, condition, NOW);
    await expect(save({ ...draft, endDate: "2026-09-30" }, { create: true })).rejects.toThrow(
      "end date on or after",
    );
    await save({ ...draft, endDate: "2026-11-09" }, { create: true });
    const [ended] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(ended.endDate).toBe("2026-11-09");
    expect(isCurrent(ended, NOW)).toBe(false);
    expect(scheduleFor(ended.iri, ended)).toMatchObject({ endDate: "2026-11-09" });
    expect(nextDose(ended, NOW)).toBeNull();
    expect(dosesToday([ended], [], NOW)).toEqual([]);
    expect(await medicationOf(store, ended)).toBe(`${ended.iri}-concept`);
    await save({ ...ended, endDate: undefined }, { etag: ended.etag as string });
    const [current] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(current.endDate).toBe("");
    expect(isCurrent(current, NOW)).toBe(true);
  });
  it("deletes a record Health wrote unless it changed since it was opened", async () => {
    const { store } = setup();
    await saveRecord(store, OWNER, "conditions", "asthma", draft, { create: true }, NOW);
    const [opened] = (await loadRecords(store, "conditions")) as [ClinicalRecord];
    await saveRecord(
      store,
      OWNER,
      "conditions",
      "asthma",
      { ...draft, name: "Edited elsewhere" },
      { etag: opened.etag as string },
      NOW,
    );
    await expect(deleteRecord(store, opened)).rejects.toMatchObject({ status: 412 });
    const [latest] = (await loadRecords(store, "conditions")) as [ClinicalRecord];
    expect(latest.name).toBe("Edited elsewhere");
    const shared = { ...latest, iri: latest.iri.replace("#it", "#second") };
    expect(canDelete(store, shared)).toBe(false);
    await expect(deleteRecord(store, shared)).rejects.toThrow("can't be deleted here");
    await deleteRecord(store, latest);
    // A second device deleting it too is not an error.
    await deleteRecord(store, latest);
    // A server may also answer that directly.
    const missing = setup(async (url, init, next) =>
      init?.method === "DELETE" ? new Response(null, { status: 404 }) : next(url, init),
    ).store;
    await deleteRecord(missing, latest);
    expect(await loadRecords(store, "conditions")).toEqual([]);
  });
});

describe("doses in an export", () => {
  it("writes taken and skipped doses, and says when a medication is gone", async () => {
    const { records, skipped, counts } = toFhirRecords(
      [],
      [
        record({ endDate: "2026-12-01" }),
        record({ iri: `${STATEMENT}-odd`, endDate: "2020-01-01" }),
      ],
      [],
      [
        { ...dose("2026-11-08"), at: new Date("2026-11-08T08:20:00Z") },
        { ...dose("2026-11-09", "skipped"), at: new Date("2026-11-09T21:00:00Z") },
        { ...dose("2026-11-09", "skipped"), scheduledAt: null },
        { ...dose("2026-11-10"), statement: `${ROOT}gone.ttl#it` },
      ],
    );
    expect(records.medications.map(({ end }) => end)).toEqual(["2026-12-01", undefined]);
    expect(records.administrations).toEqual([
      { id: "dose-1", name: "Example pill", taken: true, effective: "2026-11-08T08:20:00.000Z" },
      { id: "dose-2", name: "Example pill", taken: false, effective: "2026-11-09T08:00:00.000Z" },
      { id: "dose-3", name: "Example pill", taken: false, effective: "2026-11-09T08:00:00.000Z" },
    ]);
    expect(skipped.unnamedDoses).toBe(1);
    expect(counts.doses).toBe(3);
  });
  it("exports the chosen dates' doses from the pod as MedicationAdministration", async () => {
    const { store } = setup();
    await saveRecord(store, OWNER, "medications", "pill", draft, { create: true }, NOW);
    await logDoses(store, OWNER, [
      input(),
      input({ id: "early", scheduledAt: new Date("2026-09-10T08:00:00Z") }),
      input({ id: "skip", scheduledAt: new Date("2026-11-09T08:00:00Z"), outcome: "skipped" }),
    ]);
    const { json, counts } = await exportHealth(
      store,
      exportRange("2026-11-01", "2026-11-30", "UTC"),
      { clock: () => NOW, uuid: () => crypto.randomUUID(), unsaved: [] },
    );
    expect(counts.doses).toBe(2);
    const given = JSON.parse(json)
      .entry.map(({ resource }: { resource: { resourceType: string } }) => resource)
      .filter(
        ({ resourceType }: { resourceType: string }) => resourceType === "MedicationAdministration",
      );
    expect(given.map(({ status }: { status: string }) => status).sort()).toEqual([
      "completed",
      "not-done",
    ]);
  });
});
