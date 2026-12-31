// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseSchedules } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Parser, Store, Writer } from "n3";
import { describe, expect, it, vi } from "vitest";
import { appointment } from "../src/apps/health/lib/data/appointment";
import {
  adherence,
  asNeededDoses,
  type DoseLogInput,
  type DoseRecord,
  deleteForGood,
  doseHistory,
  doseIri,
  doseRange,
  dosesToday,
  isCurrent,
  loadDoses,
  logDoses,
  medicationOf,
  removeDose,
  scheduledDoses,
  stopDay,
  summaryDoses,
} from "../src/apps/health/lib/data/doses";
import { exportHealth, exportRange, toFhirRecords } from "../src/apps/health/lib/data/export";
import {
  anotherTime,
  type ClinicalRecord,
  canDelete,
  deleteRecord,
  followsSchedule,
  loadRecords,
  nextDose,
  type RecordDraft,
  saveRecord,
  scheduleChange,
  scheduleFor,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { diaryDay, shift } from "../src/apps/health/lib/diary-time";
import {
  addRecord,
  doses,
  dropDose,
  emptyHealthDocument,
  putDose,
} from "../src/apps/health/lib/model";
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
  times: ["08:00"],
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

describe("doses another app repeated or wrote loosely", () => {
  const { namedNode, literal, quad } = DataFactory;
  const iri = `${ROOT}health/doses/2026-11.ttl#a`;
  const at = new Date("2026-11-10T08:05:00Z");
  const scheduledAt = new Date("2026-11-10T08:00:00Z");
  const written = () => {
    const document = emptyHealthDocument();
    putDose(document, {
      iri,
      statement: STATEMENT,
      patient: OWNER,
      outcome: "taken",
      scheduledAt,
      at,
    });
    return document;
  };
  const schema = (name: string) => namedNode(`${NS.SCHEMA}${name}`);
  const dateTime = (value: string) => literal(value, namedNode(`${NS.XSD}dateTime`));
  // Read as missing, any of these would offer a dose already taken as still due.
  it.each([
    ["a second outcome", schema("actionStatus"), schema("FailedActionStatus")],
    ["the due time twice", schema("scheduledTime"), dateTime("2026-11-10T08:00:00.0Z")],
    ["the time taken twice", schema("startTime"), dateTime("2026-11-10T08:05:00.0Z")],
    ["a second reference", namedNode(`${NS.DCT}references`), namedNode(`${ROOT}else`)],
    ["an outcome in words", schema("actionStatus"), literal("missed")],
  ])("still reads the dose with %s", (_, predicate, object) => {
    const document = written();
    document.add(quad(namedNode(iri), predicate, object));
    expect(doses(document)).toEqual([
      { iri, statement: STATEMENT, outcome: "taken", scheduledAt, at },
    ]);
  });
  it("still reads a due time without seconds, and skips values that aren't times", () => {
    const document = written();
    for (const old of [...document.match(namedNode(iri), schema("scheduledTime"))])
      document.delete(old);
    document.add(quad(namedNode(iri), schema("scheduledTime"), literal("soon")));
    document.add(quad(namedNode(iri), schema("scheduledTime"), dateTime("2026-11-10T08:00Z")));
    expect(doses(document)).toMatchObject([{ scheduledAt, at }]);
  });
  it.each([
    "urn:uuid:0b6f2c1e-6f0b-4b0e-9a55-0d2f3f1f7a10",
    "https://p:99999/#x",
  ])("reads and forgets a dose another app stored as %s", (other) => {
    const document = written();
    for (const { predicate, object } of [...document.match(namedNode(iri))])
      document.add(quad(namedNode(other), predicate, object));
    expect(doses(document).map((found) => found.iri)).toEqual([iri, other].sort());
    expect(dropDose(document, other)).toBe(true);
    expect(doses(document).map((found) => found.iri)).toEqual([iri]);
  });
  it("replaces such a dose instead of adding a second one for the same time", () => {
    const document = written();
    document.add(quad(namedNode(iri), schema("scheduledTime"), dateTime("2026-11-10T08:00Z")));
    document.add(quad(namedNode(iri), schema("actionStatus"), schema("FailedActionStatus")));
    putDose(document, {
      iri,
      statement: STATEMENT,
      patient: OWNER,
      outcome: "skipped",
      scheduledAt,
      at,
    });
    expect(document.size).toBe(6);
    expect(doses(document)).toEqual([
      { iri, statement: STATEMENT, outcome: "skipped", scheduledAt, at },
    ]);
    expect(dropDose(document, iri)).toBe(true);
    expect(document.size).toBe(0);
  });
});

describe("logging doses in the pod", () => {
  it("never undoes another device's changed answer to a dose", async () => {
    const { store } = setup();
    await logDoses(store, OWNER, [input()]);
    const [seen] = await loadDoses(store, doseRange(NOW));
    await logDoses(store, OWNER, [input({ outcome: "skipped" })]);
    await expect(removeDose(store, seen as DoseRecord)).rejects.toMatchObject({ status: 412 });
    expect(await loadDoses(store, doseRange(NOW))).toMatchObject([{ outcome: "skipped" }]);
  });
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
  const pacific = record({
    date: "2026-01-01",
    times: ["08:00", "20:00"],
    timeZone: "America/Los_Angeles",
  });
  it("keeps an unanswered Los Angeles evening visible after the morning leaves the summary", () => {
    const now = new Date("2026-01-03T02:00Z");
    const logged = [dose("2026-01-01", "taken", "16:00")];
    expect(summaryDoses([pacific], logged, now)[0]).toMatchObject({
      scheduledAt: new Date("2026-01-02T04:00Z"),
      state: "missed",
      dose: null,
    });
    const evening = dose("2026-01-02", "skipped", "04:00");
    expect(
      summaryDoses([pacific], [...logged, evening], now, {
        statement: pacific.iri,
        time: evening.at.getTime(),
      })[0],
    ).toMatchObject({ state: "skipped", dose: evening });
  });
  it.each([
    "16:00",
    "16:30",
  ])("matches a log at %s UTC just once across adjacent windows, even after a time change", (time) => {
    const logged = [dose("2026-01-01", "taken", time), dose("2026-01-03", "skipped", "04:15")];
    const midnight = new Date("2026-01-02T00:00Z");
    const start = shift(midnight, -1);
    const end = shift(midnight, 2);
    const part = (a: Date, b: Date) => scheduledDoses(pacific, logged, a, b, end);
    const whole = part(start, end);
    expect(whole.map((item) => item.state)).toEqual([
      "taken",
      "missed",
      "missed",
      "skipped",
      "missed",
    ]);
    expect([
      ...part(start, midnight),
      ...part(midnight, shift(midnight, 1)),
      ...part(shift(midnight, 1), end),
    ]).toEqual(whole);
  });
  it("carries unanswered doses across midnight for less than 24 hours, across months", () => {
    const now = new Date("2026-11-01T00:10Z");
    const iron = record({ times: ["00:10", "00:11", "19:00"] });
    const due = summaryDoses([iron], [dose("2026-10-31", "skipped", "00:11")], now);
    expect(
      due.map(({ scheduledAt, state }) => [scheduledAt.toISOString().slice(5, 16), state]),
    ).toEqual([
      ["10-31T19:00", "missed"],
      ["11-01T00:10", "due"],
      ["11-01T00:11", "later"],
      ["11-01T19:00", "later"],
    ]);
    const answered = dose("2026-10-31", "taken", "19:00");
    expect(summaryDoses([iron], [answered], now)[0]?.scheduledAt.toISOString()).toBe(
      "2026-10-31T00:11:00.000Z",
    );
    expect(summaryDoses([iron], [], new Date("2026-11-01T19:00Z"))).toEqual(
      dosesToday([iron], [], new Date("2026-11-01T19:00Z")),
    );
  });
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
      record({ times: ["20:00"] }),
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
        record({ name: "Evening", times: ["20:00"] }),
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
  // The reader's own day used to be stored, which dropped today's dose or left tomorrow's.
  it.each([
    // Due at 18:00 in London, when it is already the 11th in Auckland.
    ["Pacific/Auckland", "07:00", "2026-11-11"],
    // Due at 07:00 in London, when it is still the 9th in Honolulu.
    ["Pacific/Honolulu", "21:00", "2026-11-09"],
    ["Europe/London", "08:00", "2026-11-10"],
  ])("stops a medicine kept in %s after today's dose", async (timeZone, time, expected) => {
    const { store } = setup();
    const daily = { ...draft, frequency: "daily" as const, times: [time], timeZone };
    await saveRecord(store, OWNER, "medications", "pill", daily, { create: true }, NOW);
    const [record] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    const day = (ago: number, ending: ClinicalRecord) =>
      scheduledDoses(ending, [], shift(NOW, -ago), shift(NOW, 1 - ago), NOW).length;
    expect(stopDay(record, NOW)).toBe(expected);
    const ended = { ...record, endDate: expected };
    expect([day(0, ended), day(-1, ended)]).toEqual([1, 0]);
    // It is over once its own last day is, wherever the reader is.
    expect(isCurrent(ended, shift(NOW, 0))).toBe(true);
    expect(isCurrent(ended, shift(NOW, 2))).toBe(false);
  });
  it("stops one with nothing due today, or no times Health knows, today", () => {
    const record = (partial: Partial<ClinicalRecord>) =>
      ({
        ...draft,
        id: "x",
        iri: "https://x.test/#it",
        etag: null,
        kind: "medications",
        reminders: [],
        ...partial,
      }) as ClinicalRecord;
    const weekly = { frequency: "weekly" as const, date: "2026-11-08" };
    expect(stopDay(record(weekly), NOW)).toBe("2026-11-10");
    // Next due on the 11th in London, which is the 10th in Honolulu.
    expect(
      stopDay(
        record({
          frequency: "weekly",
          date: "2026-11-03",
          times: ["21:00"],
          timeZone: "Pacific/Honolulu",
        }),
        NOW,
      ),
    ).toBe("2026-11-09");
    expect(stopDay(record({ frequency: "none", timeZone: "Pacific/Auckland" }), NOW)).toBe(
      "2026-11-10",
    );
  });
  it("doesn't offer to stop what couldn't be saved with an end date", () => {
    const record = (partial: Partial<ClinicalRecord>) =>
      ({
        ...draft,
        id: "x",
        iri: "https://x.test/#it",
        etag: null,
        kind: "medications",
        reminders: [],
        ...partial,
      }) as ClinicalRecord;
    expect(stopDay(record({ date: "" }), NOW)).toBeNull();
    expect(stopDay(record({ date: "2026-11-12" }), NOW)).toBeNull();
    const lost = record({ timeZone: "Mars/Olympus", endDate: "2026-11-10" });
    expect(stopDay(lost, NOW)).toBeNull();
    expect(isCurrent(lost, NOW)).toBe(true);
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

describe("doses across changes at midnight", () => {
  it("attributes the repeated 23:30 and the minute between midnights to their actual dates", async () => {
    const before = process.env.TZ;
    process.env.TZ = "America/Goose_Bay";
    try {
      const { store } = setup();
      const date = "2009-11-01";
      const times = ["03:00", "03:30", "04:00"];
      const at = times.map((time) => new Date(`${date}T${time}Z`));
      const now = new Date("2009-11-01T03:40Z");
      expect(diaryDay(now)).toBe("2009-10-31");
      await saveRecord(
        store,
        OWNER,
        "medications",
        "pill",
        { ...draft, frequency: "monthly", date, times },
        { create: true },
        new Date("2009-10-29"),
      );
      await logDoses(
        store,
        OWNER,
        at.map((instant, i) => input({ id: `hour-${i}`, at: instant, scheduledAt: instant })),
      );
      const medications = await loadRecords(store, "medications");
      const yesterday = exportRange("2009-10-31", "2009-10-31", process.env.TZ);
      const today = exportRange(date, date, process.env.TZ);
      const both = await loadDoses(store, exportRange("2009-10-31", date, process.env.TZ));
      expect.soft(dosesToday(medications, both, now).map((slot) => slot.dose?.at)).toEqual([at[1]]);
      expect
        .soft(summaryDoses(medications, both, now).map((slot) => slot.dose?.at))
        .toEqual([at[1]]);
      const noon = new Date("2009-11-01T16:00Z");
      expect
        .soft(dosesToday(medications, both, noon).map((slot) => slot.dose?.at))
        .toEqual([at[0], at[2]]);
      expect
        .soft(summaryDoses(medications, [], noon).map((slot) => slot.state))
        .toEqual(["due", "missed", "due"]);
      expect.soft((await loadDoses(store, yesterday)).map((dose) => dose.at)).toEqual([at[1]]);
      expect.soft((await loadDoses(store, today)).map((dose) => dose.at)).toEqual([at[0], at[2]]);
      for (const range of [yesterday, today]) {
        const chosen = range === yesterday ? [at[1]] : [at[0], at[2]];
        const file = await exportHealth(store, range, {
          clock: () => noon,
          uuid: () => crypto.randomUUID(),
          unsaved: [],
        });
        const summary = appointment(
          { medications, doses: both, entries: [], conditions: [], immunisations: [], foreign: at },
          { start: range.start, end: range.end },
          noon,
        );
        expect.soft(summary.foreign).toBe(chosen.length);
        expect
          .soft(summary.medicines[0]?.doses)
          .toEqual({ taken: chosen.length, skipped: 0, expected: chosen.length });
        expect.soft(file.counts.doses).toBe(chosen.length);
        for (const instant of at)
          expect.soft(file.json.includes(instant.toISOString())).toBe(chosen.includes(instant));
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
  it("includes the last half hour across a skipped date and can export the adjoining days", async () => {
    const before = process.env.TZ;
    process.env.TZ = "Pacific/Apia";
    try {
      const now = new Date("2011-12-30T10:01Z");
      const medicine = record({
        date: "2011-12-29",
        endDate: "2011-12-29",
        frequency: "weekdays",
        weekdays: [4],
        times: ["23:30"],
        timeZone: process.env.TZ,
      });
      expect
        .soft(summaryDoses([medicine], [], now))
        .toMatchObject([{ state: "missed", scheduledAt: new Date("2011-12-30T09:30Z") }]);
      expect(summaryDoses([medicine], [], new Date("2011-12-31T09:30Z"))).toEqual([]);
      const boundary = new Date("2011-12-30T10:00Z");
      expect(exportRange("2011-12-29", "2011-12-29", process.env.TZ).end).toEqual(boundary);
      const skipped = exportRange("2011-12-30", "2011-12-30", process.env.TZ);
      expect(skipped).toEqual({ start: boundary, end: boundary });
      const file = await exportHealth(setup().store, skipped, {
        clock: () => now,
        uuid: () => crypto.randomUUID(),
        unsaved: [],
      });
      expect(file.counts.doses).toBe(0);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});
describe("doses around a clock change", () => {
  const night = record({ times: ["01:30"], timeZone: "Europe/London", date: "2026-01-01" });
  // Local days in London, where these tests run.
  const days = (from: string, length: number) =>
    Array.from({ length }, (_, index) => shift(new Date(`${from}T12:00:00Z`), index));
  const taken = (scheduledAt: Date): DoseRecord => ({
    iri: `${ROOT}health/doses/x.ttl#${scheduledAt.getTime()}`,
    statement: STATEMENT,
    outcome: "taken",
    scheduledAt,
    at: scheduledAt,
  });
  it.each([
    ["back", "2026-10-15", "2026-10-25", "2026-10-25T00:30:00.000Z"],
    ["forward", "2026-03-19", "2026-03-29", "2026-03-29T01:00:00.000Z"],
  ])("are due once every day when the clocks go %s", (_name, from, changed, expected) => {
    const due = days(from, 20).map((day) => {
      const noon = new Date(day.getTime() + 12 * 3_600_000);
      const today = dosesToday([night], [], noon);
      expect(today).toHaveLength(1);
      expect(nextDose(night, noon)).toBeInstanceOf(Date);
      return today[0]?.scheduledAt as Date;
    });
    const onTheDay = due.find(
      (at) => shift(at, 0).getTime() === shift(new Date(changed), 0).getTime(),
    );
    expect(onTheDay?.toISOString()).toBe(expected);
    const now = new Date((due.at(-1) as Date).getTime() + 3_600_000);
    expect(adherence(night, due.map(taken), now, 20)).toEqual({
      taken: 20,
      skipped: 0,
      expected: 20,
    });
  });
  it("can be saved in the months before the change, with reminders on the day itself", async () => {
    const { store } = setup();
    const now = new Date("2026-09-01T12:00:00Z");
    await saveRecord(store, OWNER, "medications", "pill", night, { create: true }, now);
    const [saved] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(saved.reminders).toHaveLength(90);
    expect(saved.reminders.map((at) => at.toISOString())).toContain("2026-10-25T00:30:00.000Z");
  });
  it("start on a day whose midnight is skipped", () => {
    const cairo = record({ date: "2026-04-24", timeZone: "Africa/Cairo" });
    expect(nextDose(cairo, new Date("2026-04-01T12:00:00Z"))?.toISOString()).toBe(
      "2026-04-24T05:00:00.000Z",
    );
  });
  it("leave a medication nobody can time to say so, without touching the others", () => {
    const lost = record({ name: "Lost", timeZone: "Not/AZone" });
    expect(followsSchedule(lost)).toBe(false);
    expect(followsSchedule(record({ date: "1998-01-01" }))).toBe(false);
    expect(nextDose(lost, NOW)).toBeNull();
    expect(adherence(lost, [dose("2026-11-09")], NOW)).toBeNull();
    expect(dosesToday([lost, record()], [], NOW)).toHaveLength(1);
    for (const fine of [
      record(),
      record({ date: "" }),
      record({ frequency: "none", timeZone: "Not/AZone" }),
      record({ frequency: "other", repeat: "P2D" }),
    ])
      expect(followsSchedule(fine)).toBe(true);
  });
});

describe("changing how often a medication is taken", () => {
  const change = (before: Partial<ClinicalRecord>, after: Partial<ClinicalRecord>) =>
    scheduleChange(record(before), record(after), NOW);
  it("notes when the days it falls on change, and only then", () => {
    expect(change({}, { frequency: "weekly" })).toBe(NOW);
    expect(change({ frequency: "weekly" }, { frequency: "weekly", date: "2026-10-02" })).toBe(NOW);
    expect(change({}, { times: ["20:00"], date: "2026-10-02", name: "Renamed" })).toBeUndefined();
    const before = new Date("2026-10-20T09:00:00Z");
    expect(change({ scheduleChanged: before }, { times: ["20:00"] })).toBe(before);
  });
  it("keeps a weekly medication's record when it becomes daily", async () => {
    const { store } = setup();
    const save = (input: RecordDraft, condition: Parameters<typeof saveRecord>[5], now: Date) =>
      saveRecord(store, OWNER, "medications", "pill", input, condition, now);
    const weekly = { ...draft, date: "2026-10-12", frequency: "weekly" as const };
    await save(weekly, { create: true }, new Date("2026-10-12T07:00:00Z"));
    const logged = ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"].map((day) => dose(day));
    const [before] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(before.scheduleChanged).toBeUndefined();
    const morning = new Date("2026-11-07T12:00:00Z");
    expect(adherence(before, logged, morning, 30)).toEqual({ taken: 4, skipped: 0, expected: 4 });
    await save({ ...before, frequency: "daily" }, { etag: before.etag as string }, morning);
    const [after] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(after.scheduleChanged).toEqual(morning);
    // An edit that leaves the schedule alone keeps the date.
    await save({ ...after, note: "With food" }, { etag: after.etag as string }, NOW);
    const [edited] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(edited.scheduleChanged).toEqual(morning);
    // Every logged dose, no invented gaps between them, then each day since the change. The dose
    // due that morning, before the change, isn't held against anybody.
    const history = doseHistory(edited, logged, shift(NOW, -29), shift(NOW, 1), NOW);
    expect(
      history.map(({ scheduledAt, state }) => `${scheduledAt.toISOString().slice(5, 10)} ${state}`),
    ).toEqual([
      "10-12 taken",
      "10-19 taken",
      "10-26 taken",
      "11-02 taken",
      "11-08 missed",
      "11-09 missed",
      "11-10 due",
    ]);
    expect(adherence(edited, [...logged, dose("2026-11-08")], NOW, 30)).toEqual({
      taken: 1,
      skipped: 0,
      expected: 2,
      since: shift(morning, 0),
    });
    // Once the change is further back than the days asked for, there's nothing to add.
    expect(adherence(edited, [...logged, dose("2026-11-08")], NOW, 2)).toEqual({
      taken: 1,
      skipped: 0,
      expected: 2,
    });
  });
  it("still lists every dose logged when a daily medication becomes weekly or as needed", () => {
    const logged = [
      dose("2026-11-06"),
      dose("2026-11-07", "skipped"),
      dose("2026-11-08"),
      { ...dose("2026-11-08"), iri: "other", statement: `${STATEMENT}-other` },
      { ...dose("2026-11-08"), iri: "extra", scheduledAt: null },
    ];
    const states = (frequency: ClinicalRecord["frequency"]) =>
      doseHistory(
        record({ frequency, date: "2026-11-01", scheduleChanged: shift(NOW, -1) }),
        logged,
        shift(NOW, -13),
        shift(NOW, 1),
        NOW,
      ).map(({ state }) => state);
    expect(states("weekly")).toEqual(["taken", "skipped", "taken"]);
    expect(states("none")).toEqual(["taken", "skipped", "taken"]);
  });
  it("keeps a repeat it can't follow, and the reminders another app saved with it", async () => {
    const { pod, store } = setup();
    await saveRecord(store, OWNER, "medications", "pill", draft, { create: true }, NOW);
    const url = `${ROOT}health/medications/pill.ttl`;
    const body = await (await pod.fetch(url)).text();
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: body.replace('"P1D"', '"P2D"'),
    });
    const load = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
    const opened = await load();
    expect(opened).toMatchObject({ frequency: "other", repeat: "P2D" });
    expect(dosesToday([opened], [], NOW)).toEqual([]);
    const save = (partial: Partial<RecordDraft>, record: ClinicalRecord) =>
      saveRecord(
        store,
        OWNER,
        "medications",
        "pill",
        { ...record, ...partial },
        { etag: record.etag as string },
        NOW,
      );
    await save({ note: "With food" }, opened);
    const kept = await load();
    expect(kept).toMatchObject({ frequency: "other", repeat: "P2D", note: "With food" });
    expect(kept.reminders).toEqual(opened.reminders);
    expect(kept.scheduleChanged).toBeUndefined();
    const { records } = toFhirRecords([], [kept], []);
    expect(records.medications[0]?.dosageText).toBe(
      "1 tablet, Repeats as recorded elsewhere (P2D)",
    );
    await save({ frequency: "daily" }, kept);
    expect(await load()).toMatchObject({ frequency: "daily", scheduleChanged: NOW });
  });
});

describe("several reminder times a day", () => {
  const url = `${ROOT}health/medications/pill.ttl`;
  const load = async (store: ReturnType<typeof setup>["store"]) =>
    (await loadRecords(store, "medications"))[0] as ClinicalRecord;
  const save = (
    store: ReturnType<typeof setup>["store"],
    input: RecordDraft,
    record?: ClinicalRecord,
    now = NOW,
  ) =>
    saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      input,
      record ? { etag: record.etag as string } : { create: true },
      now,
    );
  const text = async (pod: ReturnType<typeof setup>["pod"]) => (await pod.fetch(url)).text();
  const times = async (pod: ReturnType<typeof setup>["pod"]) =>
    new Parser({ baseIRI: url })
      .parse(await text(pod))
      .filter(({ predicate }) => predicate.value === `${NS.SCHEMA}startTime`)
      .map(({ subject, object }) => `${subject.value.split("#")[1]} ${object.value}`)
      .sort();
  /** What the model declared in Concord makes of the document. */
  const modelled = async (pod: ReturnType<typeof setup>["pod"]) =>
    parseSchedules(new Store(new Parser({ baseIRI: url }).parse(await text(pod))));
  it("archives matched times whose schedule fragments came from another writer", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["08:00", "20:00"] });
    const body = (await text(pod)).replaceAll("it-schedule", "external");
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const before = await load(store);
    expect(before.times).toEqual(["08:00", "20:00"]);
    await save(store, { ...before, frequency: "weekdays", weekdays: [3] }, before);
    const after = await load(store);
    expect(after.past?.[0]?.times.sort()).toEqual(["08:00", "20:00"]);
    expect(after.weekdays).toEqual([3]);
  });
  it("stores schedules that the shared health model reads", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["20:00", "08:00"] });
    const each = { repeat: "P1D", timeZone: draft.timeZone };
    const second = { id: `${url}#it-schedule-2`, time: "20:00", ...each };
    expect(await modelled(pod)).toEqual([
      { id: `${url}#it-schedule`, time: "08:00", ...each },
      second,
    ]);
    const weekly = await load(store);
    await save(store, { ...weekly, frequency: "weekly" }, weekly);
    const modified = NOW;
    expect(await modelled(pod)).toEqual([
      { id: `${url}#it-schedule`, time: "08:00", ...each, repeat: "P1W", modified },
      { ...second, repeat: "P1W" },
    ]);
    const once = await load(store);
    await save(store, { ...once, times: ["08:00"] }, once);
    expect(await modelled(pod)).toEqual([{ id: `${url}#it-schedule`, modified }]);
  });
  it("keeps a schedule for every time and the earliest on the record itself", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["20:00", "08:00", "20:00"] });
    expect(await times(pod)).toEqual(["it 08:00", "it-schedule 08:00", "it-schedule-2 20:00"]);
    // Each can be read alone, by a calendar for instance.
    const second = new Parser({ baseIRI: url })
      .parse(await text(pod))
      .filter(({ subject }) => subject.value === `${url}#it-schedule-2`)
      .map(({ predicate, object }) => `${predicate.value.split(/[#/]/).at(-1)} ${object.value}`);
    expect(second.sort()).toEqual([
      "repeatFrequency P1D",
      `scheduleTimezone ${draft.timeZone}`,
      "startTime 20:00",
      `type ${NS.SCHEMA}Schedule`,
    ]);
    const twice = await load(store);
    expect(twice.times).toEqual(["08:00", "20:00"]);
    expect(twice.scheduleChanged).toBeUndefined();
    expect(twice.reminders).toHaveLength(180);
    expect(nextDose(twice, NOW)).toEqual(new Date("2026-11-10T20:00:00Z"));
    // Moving one of them is no new schedule; one fewer is, and one time needs no list.
    await save(store, { ...twice, times: ["09:00", "20:00"] }, twice);
    const shifted = await load(store);
    expect(shifted.scheduleChanged).toBeUndefined();
    expect(await times(pod)).toEqual(["it 09:00", "it-schedule 09:00", "it-schedule-2 20:00"]);
    await save(store, { ...shifted, times: ["20:00"] }, shifted);
    expect(await times(pod)).toEqual(["it 20:00"]);
    expect(await text(pod)).not.toContain("it-schedule-2");
    const once = await load(store);
    expect(once).toMatchObject({ times: ["20:00"], scheduleChanged: NOW });
    await save(store, { ...once, times: ["07:00", "20:00"] }, once);
    expect((await load(store)).times).toEqual(["07:00", "20:00"]);
  });
  it("leaves no empty schedule behind when an unchanged count drops to one", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["08:00", "20:00"] });
    const stored = await text(pod);
    // Another app moved the record's own time, so Health reads just that one.
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: new Writer({ format: "N-Triples" }).quadsToString(
        new Parser({ baseIRI: url })
          .parse(stored)
          .map((quad) =>
            quad.subject.value === `${url}#it` && quad.predicate.value === `${NS.SCHEMA}startTime`
              ? DataFactory.quad(quad.subject, quad.predicate, DataFactory.literal("10:30"))
              : quad,
          ),
      ),
    });
    const own = await load(store);
    await save(store, own, own);
    expect(await times(pod)).toEqual(["it 10:30"]);
    expect(await text(pod)).not.toContain("it-schedule");
  });
  it("reads past parts it can't follow, and leaves another app's own schedule alone", async () => {
    const { pod, store } = setup();
    await save(store, draft);
    const body = `${await text(pod)}
<#it> <${NS.DCT}hasPart> "a leaflet", [ <${NS.SCHEMA}name> "Box" ], <#round>, <#odd> .
<#round> a <${NS.SCHEMA}Schedule> ; <${NS.SCHEMA}startTime> "11:00" .
<#odd> a <${NS.SCHEMA}Schedule> ; <${NS.SCHEMA}startTime> <#noon> .`;
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    // One such part used to make the whole list of medications fail.
    const opened = await load(store);
    expect(opened).toMatchObject({ times: ["08:00"], frequency: "daily" });
    await save(store, { ...opened, times: ["08:00", "20:00"] }, opened);
    // The other app's used to be mixed in on the next read, and no dose was due any more.
    const twice = await load(store);
    expect(twice).toMatchObject({ times: ["08:00", "20:00"], frequency: "daily" });
    await save(store, { ...twice, times: ["08:00", "09:00"] }, twice);
    expect((await load(store)).times).toEqual(["08:00", "09:00"]);
    expect(await times(pod)).toContain("round 11:00");
    expect(await text(pod)).toContain("a leaflet");
  });
  it("saves a medication another app gave a time for every hour", async () => {
    const { store } = setup();
    const hourly = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);
    // Past eleven times the reminders for 90 days were more than can be worked out at once.
    await save(store, { ...draft, times: hourly });
    const opened = await load(store);
    expect(opened.times).toEqual(hourly);
    expect(opened.reminders.length).toBeGreaterThan(900);
  });
  it("follows no schedule in part when its times repeat differently", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["08:00", "20:00"] });
    const body = new Writer({ format: "N-Triples" }).quadsToString(
      new Parser({ baseIRI: url })
        .parse(await text(pod))
        .map((quad) =>
          quad.subject.value === `${url}#it-schedule-2` && quad.object.value === "P1D"
            ? DataFactory.quad(quad.subject, quad.predicate, DataFactory.literal("P1W"))
            : quad,
        ),
    );
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const mixed = await load(store);
    expect(mixed).toMatchObject({ frequency: "other", repeat: "P1D", times: ["08:00"] });
    await save(store, { ...mixed, note: "With food" }, mixed);
    const kept = await load(store);
    expect(kept).toMatchObject({ frequency: "other", note: "With food" });
    await save(store, { ...kept, frequency: "daily", times: ["09:00"] }, kept);
    expect(await load(store)).toMatchObject({ frequency: "daily", times: ["09:00"] });
  });
  it("stores a single time as before, without a schedule of its own", async () => {
    const { pod, store } = setup();
    await save(store, draft);
    expect(await times(pod)).toEqual(["it 08:00"]);
    expect(await text(pod)).not.toContain("it-schedule");
    await save(
      store,
      { ...draft, frequency: "none", times: ["10:00", "09:00"] },
      await load(store),
    );
    expect(await times(pod)).toEqual(["it 09:00"]);
    await expect(save(store, { ...draft, times: [] }, await load(store))).rejects.toThrow(
      "Enter a time",
    );
  });
  it("believes the record's own time when an app that knows no other changed it", async () => {
    const { pod, store } = setup();
    await save(store, { ...draft, times: ["08:00", "20:00"] });
    const rewrite = async (body: string) =>
      pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const stored = await text(pod);
    const parsed = new Parser({ baseIRI: url }).parse(stored);
    const withOwn = (time: string | null) =>
      new Writer({ format: "N-Triples" }).quadsToString(
        parsed.flatMap((quad) =>
          quad.subject.value === `${url}#it` && quad.predicate.value === `${NS.SCHEMA}startTime`
            ? time
              ? [DataFactory.quad(quad.subject, quad.predicate, DataFactory.literal(time))]
              : []
            : [quad],
        ),
      );
    await rewrite(withOwn("10:30"));
    expect((await load(store)).times).toEqual(["10:30"]);
    await rewrite(withOwn(null));
    expect((await load(store)).times).toEqual(["08:00", "20:00"]);
    // A repeat Health can't follow keeps its times whatever else is edited.
    await rewrite(withOwn("20:00").replaceAll('"P1D"', '"P2D"'));
    const other = await load(store);
    await save(store, { ...other, note: "With food" }, other);
    expect(await times(pod)).toEqual(["it 20:00", "it-schedule 08:00", "it-schedule-2 20:00"]);
  });
  it("lists each dose, and never judges earlier days by a time added since", () => {
    const twice = record({ times: ["08:00", "20:00"] });
    expect(dosesToday([twice], [dose("2026-11-10")], NOW).map(({ state }) => state)).toEqual([
      "taken",
      "later",
    ]);
    expect(adherence(twice, [dose("2026-11-09")], NOW)).toMatchObject({ taken: 1, expected: 2 });
    expect(scheduleChange(record(), twice, NOW)).toBe(NOW);
    expect(scheduleChange(twice, record({ times: ["09:00", "20:00"] }), NOW)).toBeUndefined();
    const since = record({ times: ["08:00", "20:00"], scheduleChanged: NOW });
    expect(adherence(since, [dose("2026-11-08"), dose("2026-11-09")], NOW)).toBeNull();
  });
  it("never counts the morning's dose for the evening when the morning time is removed", () => {
    const taken = {
      ...input({ id: "morning", scheduledAt: new Date("2026-11-10T08:00:00Z") }),
      at: new Date("2026-11-10T08:05:00Z"),
      iri: `${ROOT}doses#morning`,
    };
    // The evening dose used to show as taken, so it might have been skipped.
    const evening = record({ times: ["20:00"], scheduleChanged: NOW });
    expect(dosesToday([evening], [taken], NOW)).toMatchObject([{ state: "later", dose: null }]);
    const night = new Date("2026-11-10T20:30:00Z");
    expect(dosesToday([evening], [taken], night)).toMatchObject([{ state: "due", dose: null }]);
    // Moved an hour as well as joined by another: still the dose that was taken, not one to repeat.
    const more = record({ times: ["09:00", "21:00"], scheduleChanged: NOW });
    expect(dosesToday([more], [taken], NOW).map(({ state }) => state)).toEqual(["taken", "later"]);
  });
  it("counts a dose for the closest time once its own time was moved", () => {
    const at = (id: string, hour: string) =>
      input({ id, scheduledAt: new Date(`2026-11-09T${hour}:00Z`) });
    const logged = [at("evening", "20:00"), at("extra", "19:00"), at("late", "23:00")].map(
      (entry) => ({ ...entry, iri: `${ROOT}doses#${entry.id}` }),
    );
    const states = (count: number) =>
      scheduledDoses(
        record({ times: ["09:00", "21:00"] }),
        logged.slice(0, count),
        new Date("2026-11-09Z"),
        new Date("2026-11-10Z"),
        NOW,
      ).map(({ dose: found, state }) => found?.iri.split("#")[1] ?? state);
    // The first due time used to take it, which showed the evening dose as the missed one.
    expect(states(1)).toEqual(["missed", "evening"]);
    // One answer for each due time, and one due time for each answer.
    expect(states(3)).toEqual(["extra", "evening"]);
  });
  it("suggests a time that fits between the others", () => {
    expect(anotherTime(["08:00"])).toBe("20:00");
    expect(anotherTime(["20:00", "08:00"])).toBe("14:00");
    expect(anotherTime(["08:00", "14:00", "20:00"])).toBe("11:00");
    expect(anotherTime(["08:00", "11:10", "20:05"])).toBe("15:30");
    expect(anotherTime(["08:00", "08:01"])).toBe("20:00");
    expect(anotherTime(["23:30"])).toBe("11:30");
    expect(anotherTime(["", "08:00"])).toBe("20:00");
    expect(anotherTime([""])).toBe("08:00");
  });
  it("exports every time", () => {
    const { records } = toFhirRecords([], [record({ times: ["08:00", "20:00"] })], []);
    expect(records.medications[0]?.dosageText).toBe("1 tablet, Daily at 08:00 and 20:00 (UTC)");
  });
});

describe("deleting a medication for good", () => {
  const other = `${ROOT}health/medications/other.ttl#it`;
  async function logged(transform?: Transform) {
    const { pod, store } = setup(transform);
    await saveRecord(store, OWNER, "medications", "pill", draft, { create: true }, NOW);
    await logDoses(store, OWNER, [
      input(),
      input({ id: "october", scheduledAt: new Date("2026-10-08T08:00:00Z") }),
      input({ id: "september", scheduledAt: new Date("2026-09-08T08:00:00Z") }),
      input({ id: "others", statement: other }),
    ]);
    const [opened] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    const all = () =>
      loadDoses(store, { start: new Date("2026-01-01Z"), end: new Date("2027-01-01Z") });
    return { pod, store, opened, all };
  }
  it("restores every month without overwriting an unrelated edit when the final delete conflicts", async () => {
    const { store, opened, all } = await logged();
    const remove = store.remove;
    vi.spyOn(store, "remove").mockImplementationOnce(async (...args) => {
      await saveRecord(
        store,
        OWNER,
        "medications",
        "pill",
        { ...draft, dose: "changed" },
        { etag: opened.etag as string },
        NOW,
      );
      await logDoses(store, OWNER, [
        input({ id: "received", statement: other, outcome: "skipped" }),
      ]);
      return remove(...args);
    });
    await expect(deleteForGood(store, opened)).rejects.toMatchObject({ status: 412 });
    expect((await all()).filter((item) => item.statement === STATEMENT)).toHaveLength(3);
    expect((await all()).filter((item) => item.statement === other)).toMatchObject([
      { outcome: "skipped" },
    ]);
    expect(await loadRecords(store, "medications")).toMatchObject([{ dose: "changed" }]);
  });
  it("keeps a new answer received during deletion and restores the other months", async () => {
    const { store, opened, all } = await logged();
    const write = store.write;
    vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
      const response = await write(...args);
      const month = args[0].slice(-11, -4);
      await logDoses(store, OWNER, [
        input({ id: "new-answer", scheduledAt: new Date(`${month}-24T08:00Z`) }),
      ]);
      return response;
    });
    await expect(deleteForGood(store, opened)).rejects.toMatchObject({ status: 412 });
    expect(await all()).toHaveLength(5);
    expect(await loadRecords(store, "medications")).toHaveLength(1);
  });
  it("does not delete any dose when two prescriptions share a document", async () => {
    const { store, opened, all } = await logged();
    const path = opened.iri.split("#")[0] as string;
    const { document, etag } = await store.read(path);
    addRecord(document, {
      iri: `${path}#other`,
      kind: "medications",
      patient: OWNER,
      reference: other,
      name: "Other medicine",
      reminders: [],
    });
    await store.write(path, document, { etag: etag as string });
    const both = await loadRecords(store, "medications");
    const shared = both.find((item) => item.iri === opened.iri) as ClinicalRecord;
    await expect(deleteForGood(store, shared)).rejects.toThrow(/shared/);
    expect(await loadRecords(store, "medications")).toHaveLength(2);
    expect(await all()).toHaveLength(4);
  });
  it("rechecks a lost DELETE reply before deciding whether to restore doses", async () => {
    const { store, opened, all } = await logged(async (url, init, next) => {
      const response = await next(url, init);
      if (init?.method === "DELETE") throw new TypeError("Failed to fetch");
      return response;
    });
    await deleteForGood(store, opened);
    expect(await loadRecords(store, "medications")).toHaveLength(0);
    expect(await all()).toMatchObject([{ statement: other }]);
  });
  it("ignores a month outside the doses folder and rejects a record in a subfolder", async () => {
    const { store, opened } = await logged();
    const listing = store.listing;
    const unrelated = `${store.base}observations/2026-11.ttl`;
    vi.spyOn(store, "listing").mockImplementation(async (path) => [
      ...(await listing(path)),
      unrelated,
      `${store.base}doses/2026-13.ttl`,
    ]);
    const read = vi.spyOn(store, "read");
    const nested = {
      ...opened,
      id: "sub/pill",
      iri: opened.iri.replace("/pill.ttl", "/sub/pill.ttl"),
    };
    expect.soft(canDelete(store, nested)).toBe(false);
    await deleteForGood(store, opened);
    expect(read).not.toHaveBeenCalledWith(unrelated);
    expect(read).not.toHaveBeenCalledWith(`${store.base}doses/2026-13.ttl`);
  });
  it("restores the acknowledged and unacknowledged changes when a dose write loses its reply", async () => {
    const { store, opened, all } = await logged();
    const write = store.write;
    let current = 0;
    vi.spyOn(store, "write").mockImplementation(async (...args) => {
      const response = await write(...args);
      if (++current === 2) throw new TypeError("Failed to fetch");
      return response;
    });
    await expect(deleteForGood(store, opened)).rejects.toThrow();
    expect(await all()).toHaveLength(4);
    expect(await loadRecords(store, "medications")).toHaveLength(1);
  });
  it("keeps the history when the pod only accepted the DELETE for later processing", async () => {
    const { store, opened, all } = await logged(async (url, init, next) =>
      init?.method === "DELETE" ? new Response(null, { status: 202 }) : next(url, init),
    );
    await expect(deleteForGood(store, opened)).rejects.toMatchObject({ status: 202 });
    expect(await all()).toHaveLength(4);
    expect(await loadRecords(store, "medications")).toHaveLength(1);
  });
  it("offers recovery after a refused restoration and respects a later correction", async () => {
    const { store, opened, all } = await logged();
    const write = store.write;
    let refuse = false;
    vi.spyOn(store, "remove").mockImplementationOnce(async () => {
      refuse = true;
      throw new TypeError("Network error");
    });
    vi.spyOn(store, "write").mockImplementation(async (...args) => {
      if (refuse && !args[0].endsWith("/2026-09.ttl")) throw new TypeError("Network error");
      return write(...args);
    });
    const result = await deleteForGood(store, opened).catch((error) => error);
    expect(result.recover).toBeTypeOf("function");
    expect(await all()).toHaveLength(2);
    await expect(result.recover()).rejects.toThrow();
    refuse = false;
    await logDoses(store, OWNER, [input({ id: "replaced", outcome: "skipped" })]);
    await result.recover();
    const logs = await all();
    expect(logs).toHaveLength(4);
    expect(logs.filter((entry) => entry.outcome === "skipped")).toMatchObject([
      { iri: expect.stringContaining("replaced") },
    ]);
  });
  it("takes every dose logged for it, and nobody else's", async () => {
    const { store, opened, all } = await logged();
    await deleteForGood(store, opened);
    expect(await loadRecords(store, "medications")).toEqual([]);
    expect((await all()).map(({ statement }) => statement)).toEqual([other]);
    // A second device deleting it too finds nothing left to do.
    await deleteForGood(store, opened);
  });
  it("touches nothing when the medication changed since it was opened", async () => {
    const { store, opened, all } = await logged();
    const etag = opened.etag as string;
    await saveRecord(store, OWNER, "medications", "pill", { ...draft, dose: "2" }, { etag }, NOW);
    await expect(deleteForGood(store, opened)).rejects.toMatchObject({ status: 412 });
    expect(await all()).toHaveLength(4);
    expect(await loadRecords(store, "medications")).toHaveLength(1);
  });
  it("leaves the medication in the list when its doses couldn't all be removed", async () => {
    let broken = false;
    const { store, opened } = await logged(async (url, init, next) =>
      broken && init?.method === "PUT" && String(url).endsWith("/doses/2026-10.ttl")
        ? new Response(null, { status: 500 })
        : next(url, init),
    );
    broken = true;
    await expect(deleteForGood(store, opened)).rejects.toMatchObject({ status: 500 });
    expect(await loadRecords(store, "medications")).toHaveLength(1);
    broken = false;
    await deleteForGood(store, opened);
    expect(await loadRecords(store, "medications")).toEqual([]);
  });
  it("deletes any other record as before", async () => {
    const { store, all } = await logged();
    await saveRecord(store, OWNER, "conditions", "asthma", draft, { create: true }, NOW);
    const [asthma] = (await loadRecords(store, "conditions")) as [ClinicalRecord];
    await deleteForGood(store, asthma);
    expect(await loadRecords(store, "conditions")).toEqual([]);
    expect(await all()).toHaveLength(4);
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

describe("calendar rules on medicine records", () => {
  it.each([
    [
      { frequency: "days", interval: 2 },
      ["01", "03", "05", "07", "09", "11", "13", "15", "17", "19", "21", "23", "25", "27", "29"],
    ],
    [{ frequency: "weeks", interval: 2 }, ["01", "15", "29"]],
    [
      { frequency: "weekdays", weekdays: [1, 3, 5] },
      ["02", "04", "06", "09", "11", "13", "16", "18", "20", "23", "25", "27"],
    ],
    [{ frequency: "monthly" }, ["01"]],
  ] as const)("saves %o with two times, reminders and inclusive bounds", async (rule, days) => {
    const { store } = setup();
    const date = "2026-11-01";
    const values = {
      ...draft,
      ...rule,
      date,
      times: ["08:00", "19:00"],
      endDate: "2026-11-29",
    } as RecordDraft;
    await saveRecord(store, OWNER, "medications", "pill", values, { create: true }, new Date(date));
    const [loaded] = (await loadRecords(store, "medications")) as [ClinicalRecord];
    expect(loaded).toMatchObject(values);
    const times = days.flatMap((day) =>
      values.times.map((t) => new Date(`2026-11-${day}T${t}:00Z`)),
    );
    expect(loaded.reminders.sort((a, b) => +a - +b)).toEqual(times);
    expect(
      scheduledDoses(loaded, [], new Date(date), new Date("2026-12-02"), NOW).map(
        (x) => x.scheduledAt,
      ),
    ).toEqual(times);
    expect(nextDose(loaded, new Date("2026-11-02"))).toEqual(
      times.find((t) => +t >= Date.parse("2026-11-02")) ?? null,
    );
  });
  it("keeps earlier weekdays and their answers across changes, including another amount", async () => {
    const { store } = setup();
    const read = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      { ...draft, frequency: "weekdays", weekdays: [1, 3, 5] },
      { create: true },
      new Date(draft.date),
    );
    const old = await read();
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      { ...draft, dose: "2", frequency: "days", interval: 2, date: "2026-11-10" },
      { etag: old.etag as string },
      NOW,
    );
    const fresh = await read();
    const logged = [
      dose("2026-11-04"),
      dose("2026-11-09"),
      { ...dose("2026-11-10"), regimen: { name: "a", directions: "1" } },
    ];
    const rows = scheduledDoses(fresh, logged, new Date("2026-11-04"), new Date("2026-11-12"), NOW);
    expect(rows.map((r) => r.state)).toEqual(["taken", "missed", "taken", "taken"]);
    expect(adherence(fresh, logged, NOW)).toMatchObject({ taken: 3, expected: 4 });
  });
});

it("retains past versions, even with several edits per day, and finds long intervals", async () => {
  const { readRule, ruleLabel } = await import("../src/apps/health/lib/medication/calendar-rule");
  const { upcoming } = await import("../src/apps/health/lib/data/records");
  expect(readRule("FREQ=WEEKLY;BYDAY=MO,MO").frequency).toBe("other");
  expect(readRule("FREQ=WEEKLY;BYDAY=BAD").frequency).toBe("other");
  expect(readRule("FREQ=WEEKLY;COUNT=1").frequency).toBe("other");
  expect(ruleLabel({ frequency: "monthly", date: "2024-01-31" })).toBe("Monthly on day 31");
  expect(ruleLabel({ frequency: "monthly" })).toBe("Monthly by date");
  expect(ruleLabel({ frequency: "days", interval: 1 })).toBe("Every 1 day");
  expect(() => scheduleFor("a", { ...draft, frequency: "days", interval: 1.5 })).toThrow();
  expect(() => scheduleFor("a", { ...draft, frequency: "weeks", interval: 100000 })).toThrow();
  const long = { ...draft, frequency: "weeks" as const, interval: 60 };
  expect(upcoming(long, new Date("2026-10-02")).map((d) => d.toISOString().slice(0, 10))).toEqual([
    "2027-11-25",
    "2029-01-18",
    "2030-03-14",
  ]);
  const { store } = setup();
  const get = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
  const update = async (change: Partial<RecordDraft>, date: string) => {
    const old = await get();
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      { ...old, ...change },
      { etag: old.etag as string },
      new Date(date),
    );
  };
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    { ...draft, endDate: "2026-12-05" },
    { create: true },
    NOW,
  );
  await update({ frequency: "days", interval: 2 }, "2026-11-12");
  await update({ interval: 3 }, "2026-11-12");
  await update({ times: ["12:00"] }, "2026-11-14");
  await update({ note: "Morning" }, "2026-11-15");
  await update({ endDate: undefined }, "2026-11-16");
  await update({ timeZone: "Europe/London" }, "2026-11-18");
  const result = await get();
  expect(result.past?.map((p) => p.frequency)).toEqual(["daily", "days", "days", "days"]);
  expect(
    scheduledDoses(result, [], new Date("2026-11-09"), new Date("2026-11-11"), NOW),
  ).toHaveLength(2);
  expect(
    scheduledDoses(result, [], new Date("2026-11-14"), new Date("2026-11-20"), NOW),
  ).toHaveLength(2);
});

it("cuts over at the prescription's midnight and preserves a break without scheduled doses", async () => {
  const { store } = setup();
  const read = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
  const start = new Date("2026-11-01T00:00Z");
  const original = {
    ...draft,
    date: "2026-11-01",
    times: ["23:00"],
    timeZone: "America/New_York",
    frequency: "days" as const,
    interval: 2,
  };
  await saveRecord(store, OWNER, "medications", "pill", original, { create: true }, start);
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    { ...original, frequency: "none" },
    { etag: (await read()).etag as string },
    new Date("2026-11-02T12:00Z"),
  );
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    original,
    { etag: (await read()).etag as string },
    new Date("2026-11-06T12:00Z"),
  );
  expect(
    scheduledDoses(await read(), [], start, new Date("2026-11-09"), NOW).map((row) =>
      row.scheduledAt.toISOString(),
    ),
  ).toEqual(["2026-11-02T04:00:00.000Z", "2026-11-08T04:00:00.000Z"]);
});

it("keeps the first morning of an edited rule in later history and uses the medicine's start day", async () => {
  const { active } = await import("../src/apps/health/components/as-needed");
  const { store } = setup();
  const read = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    draft,
    { create: true },
    new Date(draft.date),
  );
  const before = await read();
  const date = "2026-11-10";
  expect(
    active({ ...before, date, timeZone: "America/New_York" }, new Date("2026-11-10T01:00Z")),
  ).toBe(false);
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    { ...draft, date, frequency: "days", interval: 2 },
    { etag: before.etag as string },
    new Date("2026-11-10T14:00Z"),
  );
  const changed = await read();
  expect(
    scheduledDoses(changed, [], new Date(date), new Date("2026-11-12"), new Date("2026-11-13")).map(
      (r) => r.state,
    ),
  ).toEqual(["missed"]);
});

describe("answer identity", () => {
  it("stores the final answer of one batch without merging independent as-needed doses", async () => {
    const { store } = setup();
    await logDoses(store, OWNER, [
      input(),
      input({ id: "second", outcome: "skipped" }),
      input({ id: "one", scheduledAt: null }),
      input({ id: "two", scheduledAt: null }),
    ]);
    const result = await loadDoses(store, doseRange(NOW));
    expect(result.filter((item) => item.scheduledAt)).toMatchObject([{ outcome: "skipped" }]);
    expect(result.filter((item) => !item.scheduledAt)).toHaveLength(2);
  });
  it("a stale Undo never deletes another device's identical tap", async () => {
    const { store } = setup();
    await logDoses(store, OWNER, [input()]);
    const [old] = await loadDoses(store, doseRange(NOW));
    await removeDose(store, old as DoseRecord);
    await logDoses(store, OWNER, [input({ id: "another" })]);
    await expect(removeDose(store, old as DoseRecord)).rejects.toMatchObject({ status: 412 });
    expect(await loadDoses(store, doseRange(NOW))).toMatchObject([
      { iri: expect.stringMatching(/#another$/) },
    ]);
  });
});
