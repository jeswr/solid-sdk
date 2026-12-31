// AUTHORED-BY GPT-6.3 Astra
import { HealthSchedule, parseSchedules } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import {
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { appointment, dosesTaken, loadAppointment } from "../src/apps/health/lib/data/appointment";
import {
  adherence,
  type DoseRecord,
  doseHistory,
  doseRange,
  dosesToday,
  loadDoses,
  logDoses,
  scheduledDoses,
  stopDay,
  summaryDoses,
} from "../src/apps/health/lib/data/doses";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import {
  type ClinicalRecord,
  loadRecords,
  nextDose,
  type RecordDraft,
  saveRecord,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { RecordDetails, Reminder } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://calendar-history.example/";
const owner = `${root}profile#me`;
const daily: RecordDraft = {
  name: "Zinc",
  date: "2026-11-01",
  frequency: "daily",
  timeZone: "UTC",
  times: ["08:00", "18:00"],
  dose: "1",
  note: "",
};
const alternating = { ...daily, frequency: "days" as const, interval: 2 };
const selected = { ...daily, frequency: "weekdays" as const, weekdays: [2, 4] };
const iso = (at: Date) => at.toISOString().slice(0, 16);

async function medicine(draft: RecordDraft = alternating, created = draft.date) {
  const pod = createDemoPod({ root });
  const store = createHealthDataStore(pod.fetch, root, owner);
  const iri = await saveRecord(
    store,
    owner,
    "medications",
    "pill",
    draft,
    { create: true },
    new Date(created),
  );
  const url = iri.split("#")[0] as string;
  const read = async () => (await loadRecords(store, "medications"))[0] as ClinicalRecord;
  const edit = async (change: Partial<RecordDraft>, when = "2026-11-08T12:00Z") => {
    const previous = await read();
    await saveRecord(
      store,
      owner,
      "medications",
      "pill",
      { ...previous, ...change },
      { etag: previous.etag as string },
      new Date(when),
    );
    return read();
  };
  const changeGraph = async (
    change: (
      parts: Set<string>,
      document: Awaited<ReturnType<typeof store.read>>["document"],
      parent: TermWrapper,
    ) => void,
  ) => {
    const { document, etag } = await store.read(url);
    const parent = new TermWrapper(iri, document, DataFactory);
    const parts = SetFrom.subjectPredicate(
      parent,
      `${NS.DCT}hasPart`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    change(parts, document, parent);
    await store.write(url, document, { etag: etag as string });
    return read();
  };
  const model = async () => parseSchedules((await store.read(url)).document);
  return { pod, store, iri, url, read, edit, changeGraph, model };
}
const dates = (record: ClinicalRecord, start = "2026-11-01", end = "2026-11-07") =>
  scheduledDoses(record, [], new Date(start), new Date(end), new Date("2026-12-01")).map((row) =>
    iso(row.scheduledAt),
  );

describe("linked times and calendars from different Health writers", () => {
  it("keeps a single explicit time for older readers when former daily parts exist", async () => {
    const p = await medicine(daily);
    await p.edit(selected);
    const result = await p.edit({ ...daily, times: ["08:00"] });
    const linked = await p.model();
    expect(result.past?.[0]?.times).toEqual(daily.times);
    expect(linked.filter((part) => part.id === `${p.iri}-schedule`)).toMatchObject([
      { time: "08:00", repeat: "P1D" },
    ]);
  });
  it.each([
    "P1D",
    "P1W",
  ] as const)("honours an explicit %s on the parent and both times after a legacy edit", async (repeat) => {
    const p = await medicine(selected);
    const current = await p.changeGraph((parts, document, parent) => {
      OptionalAs.object(parent, `${NS.SCHEMA}repeatFrequency`, repeat, LiteralFrom.string);
      for (const id of parts) new HealthSchedule(id, document, DataFactory).repeat = repeat;
    });
    expect(current.frequency).toBe(repeat === "P1D" ? "daily" : "weekly");
    expect(current.times).toEqual(daily.times);
    expect((await p.edit({ note: "With food" })).times).toEqual(daily.times);
  });
  it("uses the common inclusive last day on linked parts and keeps it during a note edit", async () => {
    const p = await medicine(selected);
    const current = await p.changeGraph((parts, document) => {
      for (const id of parts)
        new HealthSchedule(id, document, DataFactory).lastDay = new Date("2026-11-03");
    });
    expect.soft(dates(current)).toEqual(["2026-11-03T08:00", "2026-11-03T18:00"]);
    expect.soft(toFhirRecords([], [current], []).records.medications[0]?.end).toBe("2026-11-03");
    await p.edit({ note: "Keep the dates" });
    expect((await p.model()).map((slot) => slot.lastDay?.toISOString().slice(0, 10))).toEqual([
      "2026-11-03",
      "2026-11-03",
    ]);
  });
  it.each([
    "part start",
    "part end",
    "parent start",
    "part repeat",
    "missing time",
    "parent end",
  ])("requires review when calendar parts disagree on %s", async (conflict) => {
    const p = await medicine();
    const current = await p.changeGraph((_, document, parent) => {
      const slot = new HealthSchedule(`${p.iri}-schedule-2`, document, DataFactory);
      if (conflict === "part start") slot.firstDay = new Date("2026-11-02");
      if (conflict === "part end") slot.lastDay = new Date("2026-11-03");
      if (conflict === "parent start")
        OptionalAs.object(parent, `${NS.SCHEMA}startDate`, "2026-11-02", LiteralFrom.string);
      if (conflict === "part repeat") slot.repeat = "P1W";
      if (conflict === "missing time")
        OptionalAs.object(slot, `${NS.SCHEMA}startTime`, undefined, LiteralFrom.string);
      if (conflict === "parent end") {
        slot.lastDay = new Date("2026-11-04");
        new HealthSchedule(`${p.iri}-schedule`, document, DataFactory).lastDay = new Date(
          "2026-11-04",
        );
        OptionalAs.object(parent, `${NS.SCHEMA}endDate`, "2026-11-03", LiteralFrom.string);
      }
    });
    const snapshot = await p.model();
    expect.soft(current.frequency).toBe("other");
    expect.soft(dates(current)).toEqual([]);
    expect.soft(toFhirRecords([], [current], []).records.medications[0]?.timing).toBeUndefined();
    await p.edit({ note: "Changed note" });
    expect(await p.model()).toEqual(snapshot);
  });
  it.each([
    "current",
    "past",
  ] as const)("follows links after %s fragments are renamed, without reading an unlinked schedule", async (target) => {
    const p = await medicine(selected);
    if (target === "past") await p.edit({ frequency: "monthly", date: "2026-11-08" });
    const before = await p.read();
    const current = await p.changeGraph((parts, document) => {
      for (const { id, ...fields } of parseSchedules(document)) {
        if (!!fields.supersededAt !== (target === "past")) continue;
        const next = id.replace(target === "past" ? "it-past-" : "it-schedule", "external");
        Object.assign(new HealthSchedule(next, document, DataFactory).mark(), fields);
        parts.delete(id);
        parts.add(next);
      }
      Object.assign(new HealthSchedule(`${p.iri}-past-orphan`, document, DataFactory).mark(), {
        firstDay: new Date("2025-01-01"),
        supersededAt: new Date("2026-11-04"),
        repeat: "P1D",
        time: "23:00",
        timeZone: "UTC",
      });
    });
    expect(dates(before)).toHaveLength(4);
    expect(dates(current)).toEqual(dates(before));
    expect(current.past).toEqual(before.past);
  });
});

describe("invalid or incomplete linked schedules", () => {
  it("never uses a time with an unreadable cutoff as today's prescription", async () => {
    const p = await medicine(alternating);
    const item = await p.changeGraph((_, document) => {
      const slot = new TermWrapper(`${p.iri}-schedule-2`, document, DataFactory);
      OptionalAs.object(
        slot,
        "https://jeswr.org/ns/profiles/health#supersededAt",
        "yesterday",
        LiteralFrom.string,
      );
    });
    expect(item.frequency).toBe("other");
    expect(dates(item)).toEqual([]);
    const repaired = await p.edit(selected);
    expect(repaired.frequency).toBe("weekdays");
    expect(repaired.times).toEqual(selected.times);
  });
  it("cannot combine archived parts with different dates or rules", async () => {
    const p = await medicine(selected);
    await p.edit(alternating);
    const item = await p.changeGraph((_, document) => {
      const old = parseSchedules(document).find((slot) => slot.supersededAt) as { id: string };
      new HealthSchedule(old.id, document, DataFactory).doseRule = "FREQ=MONTHLY";
    });
    expect(item.frequency).toBe("other");
    expect(dates(item)).toEqual([]);
  });
  it("leaves a foreign schedule unchanged when replacing the link", async () => {
    const p = await medicine(daily);
    await p.changeGraph((parts, document) => {
      for (const { id, ...fields } of parseSchedules(document)) {
        const next = id.replace("it-schedule", "external");
        Object.assign(new HealthSchedule(next, document, DataFactory).mark(), fields);
        parts.delete(id);
        parts.add(next);
      }
    });
    const foreign = async () => (await p.model()).filter(({ id }) => id.includes("external"));
    const before = await foreign();
    await p.edit({ times: ["16:00"] });
    expect(await foreign()).toEqual(before);
  });
});

const taken = (statement: string, ...timestamps: string[]): DoseRecord[] =>
  timestamps.map((at, i) => ({
    statement,
    scheduledAt: new Date(at),
    at: new Date(at),
    outcome: "taken",
    iri: `${root}doses.ttl#${i}`,
  }));
const range = (first: string, last: string) => ({ start: new Date(first), end: new Date(last) });
const counts = (rx: ClinicalRecord, logged: DoseRecord[], from: string, to: string) =>
  dosesTaken(rx, logged, range(from, to), new Date("2026-12-01"));
const ny = { ...selected, weekdays: [1, 7], times: ["23:00"], timeZone: "America/New_York" };
const monday = "2026-11-02T12:00Z";
const morning = { ...alternating, times: ["08:00"] };
describe("what stays due after a schedule edit", () => {
  it("assigns the New York Sunday answer only once after switching to UTC on Monday", async () => {
    const p = await medicine(ny);
    const logged = taken(p.iri, "2026-11-02T04:00Z");
    const changed = await p.edit({ timeZone: "UTC" }, monday);
    const rows = dosesToday([changed], logged, new Date(monday));
    expect(rows.map((row) => iso(row.scheduledAt))).toEqual([
      "2026-11-02T04:00",
      "2026-11-02T23:00",
    ]);
    expect.soft(rows.map((row) => row.state)).toEqual(["taken", "later"]);
    expect.soft(rows.filter((row) => row.dose)).toHaveLength(1);
    expect
      .soft(adherence(changed, logged, new Date("2026-11-03T12:00Z")))
      .toMatchObject({ taken: 1, expected: 2 });
    expect(counts(changed, logged, "2026-11-02", "2026-11-03")).toEqual({
      taken: 1,
      skipped: 0,
      expected: 2,
    });
  });
  it("keeps a removed morning log separate from the missed evening after further edits", async () => {
    const p = await medicine({ ...morning, times: ["08:00", "20:00"] });
    const logged = taken(p.iri, "2026-11-03T08:00Z");
    const day = "2026-11-03T12:00Z";
    const mid = await p.edit({ times: ["20:00"] }, day);
    const now = new Date("2026-11-04T12:00Z");
    const result = (r: ClinicalRecord) => ({
      count: adherence(r, logged, now),
      states: summaryDoses([r], logged, now).map((row) => row.state),
    });
    expect(result(mid).count).toMatchObject({ taken: 0, expected: 1 });
    const after = await p.edit({ endDate: "2026-11-27" }, now.toISOString());
    expect.soft(result(after)).toEqual(result(mid));
    expect(after.past?.at(-1)?.scheduleChanged).toEqual(new Date(day));
  });
  it("keeps a logged morning taken when a changed rule moves the time past the edit", async () => {
    const p = await medicine(morning);
    const logged = taken(p.iri, "2026-11-03T08:00Z");
    const at = new Date("2026-11-03T08:30Z");
    const r = await p.edit({ ...selected, times: ["09:00"] }, at.toISOString());
    expect(dosesToday([r], logged, at)).toMatchObject([{ state: "taken", dose: logged[0] }]);
  });
  it("does not move a removed answer to another existing dose an hour later", async () => {
    const p = await medicine({ ...morning, times: ["08:00", "09:00"] });
    const logged = taken(p.iri, "2026-11-03T08:00Z");
    const at = new Date("2026-11-03T09:30Z");
    const r = await p.edit({ times: ["09:00"] }, at.toISOString());
    expect(dosesToday([r], logged, at)).toMatchObject([{ state: "due", dose: null }]);
  });
  it("does not invent a missed morning on an off day when the repeat changes at noon", async () => {
    const p = await medicine(morning);
    const r = await p.edit(
      { frequency: "weekdays", weekdays: [1], times: ["08:00", "17:00"] },
      monday,
    );
    expect(dates(r, "2026-11-02", "2026-11-03")).toEqual(["2026-11-02T17:00"]);
    const after = await p.edit({ endDate: "2026-12-05" });
    expect(dates(after, "2026-11-02", "2026-11-03")).toEqual(["2026-11-02T17:00"]);
  });
  it.each([
    false,
    true,
  ])("respects a corrected last day before and after restarting (intervening edit %s)", async (intervening) => {
    const p = await medicine(morning);
    const logged = taken(p.iri, "2026-11-01T08:00Z");
    if (intervening) await p.edit({ times: ["10:00"] }, "2026-11-06T06:00Z");
    const n = "2026-11-10T06:00Z";
    const r = await p.edit({ endDate: "2026-11-03" }, n);
    expect.soft(summaryDoses([r], logged, new Date(n))).toHaveLength(0);
    expect.soft(adherence(r, logged, new Date(n), 30)).toMatchObject({ taken: 1, expected: 2 });
    expect
      .soft(dates(r, "2026-11-01", "2026-11-12"))
      .toEqual(["2026-11-01T08:00", "2026-11-03T08:00"]);
    const restarted = await p.edit({ endDate: "" }, "2026-11-13T06:00Z");
    expect(dates(restarted, "2026-11-01", "2026-11-14")).toEqual([
      "2026-11-01T08:00",
      "2026-11-03T08:00",
      intervening ? "2026-11-13T10:00" : "2026-11-13T08:00",
    ]);
  });
  it("coalesces edits when midnight in a new zone is before the last cutoff", async () => {
    const p = await medicine({ ...morning, times: ["20:00"], timeZone: ny.timeZone });
    const a = await p.edit({ timeZone: "UTC", times: ["18:00"] }, monday);
    const b = await p.edit({ times: ["19:00"] }, "2026-11-02T12:30Z");
    expect.soft(dates(a)).toEqual(["2026-11-02T01:00", "2026-11-03T18:00", "2026-11-05T18:00"]);
    expect.soft(dates(b)).toEqual(["2026-11-02T01:00", "2026-11-03T19:00", "2026-11-05T19:00"]);
    expect(b.past).toEqual(a.past);
  });
  it("preserves a weekly-to-daily legacy cutoff on first calendar edit", async () => {
    const p = await medicine({ ...daily, frequency: "weekly", times: ["08:00"] });
    const logged = taken(p.iri, "2026-11-01T08:00Z", "2026-11-08T08:00Z");
    const a = await p.edit({ frequency: "daily" }, "2026-11-09T06:00Z");
    const b = await p.edit({ ...morning, date: "2026-11-12" }, "2026-11-12T12:00Z");
    const slots = (r: ClinicalRecord) =>
      scheduledDoses(
        r,
        logged,
        new Date("2026-11-01"),
        new Date("2026-11-12"),
        new Date("2026-11-30"),
      ).map((row) => iso(row.scheduledAt));
    expect.soft(slots(b)).toEqual(slots(a));
    expect
      .soft(counts(b, logged, "2026-11-01", "2026-11-08"))
      .toEqual(counts(a, logged, "2026-11-01", "2026-11-08"));
    expect(counts(b, logged, "2026-11-01", "2026-11-12")).toEqual(
      counts(a, logged, "2026-11-01", "2026-11-12"),
    );
  });
  it("keeps earlier expected doses and counts as-needed doses separately", async () => {
    const p = await medicine(morning);
    const logged = taken(p.iri, "2026-11-01T08:00Z", "2026-11-03T08:00Z", "2026-11-06T12:00Z");
    (logged[2] as DoseRecord).scheduledAt = null;
    const r = await p.edit({ frequency: "none" }, "2026-11-06T12:00Z");
    expect(counts(r, logged, "2026-11-01", "2026-11-07")).toMatchObject({
      taken: 2,
      expected: 3,
      more: { taken: 1 },
    });
  });
  it.each([
    ["16:30", "15:30", "2026-11-03T00:30Z", "2026-11-02T23:30"],
    ["15:30", "16:30", "2026-11-02T23:30Z", "2026-11-03T00:30"],
  ] as const)("attributes a shifted Los Angeles %s dose just once on the new reader date", async (from, to, was, now) => {
    const p = await medicine({
      ...morning,
      times: [from],
      date: "2026-11-02",
      timeZone: "America/Los_Angeles",
    });
    const logged = taken(p.iri, was);
    const r = await p.edit({ times: [to] }, "2026-11-03T00:45Z");
    const at = new Date("2026-11-03T12:00Z");
    const perDay = (start: string, end: string) =>
      doseHistory(r, logged, new Date(start), new Date(end), at);
    const rows = [...perDay("2026-11-02", "2026-11-03"), ...perDay("2026-11-03", "2026-11-04")];
    expect.soft(rows.map((row) => iso(row.scheduledAt))).toEqual([now]);
    expect.soft(adherence(r, logged, at)).toMatchObject({ expected: 1, taken: 1 });
    const first = counts(r, logged, "2026-11-02", "2026-11-03");
    const second = counts(r, logged, "2026-11-03", "2026-11-04");
    expect.soft((first?.taken ?? 0) + (second?.taken ?? 0)).toBe(1);
    expect(now.includes("T23:") ? first : second).toMatchObject({ expected: 1, taken: 1 });
  });
  it("includes a stopped Los Angeles prescription when its final dose falls in the period", async () => {
    const p = await medicine({
      ...selected,
      weekdays: [1, 3, 5],
      times: ["08:00", "20:00"],
      timeZone: "America/Los_Angeles",
      endDate: "2026-11-02",
    });
    const r = await p.read();
    const result = appointment(
      {
        medications: [r],
        doses: taken(p.iri, "2026-11-03T04:00Z"),
        entries: [],
        foreign: [],
        conditions: [],
        immunisations: [],
      },
      range("2026-11-03", "2026-11-04"),
      new Date("2026-11-03T12:00Z"),
    );
    expect(result.stopped).toMatchObject([{ doses: { expected: 1, taken: 1 } }]);
  });
});

describe("saved reminders and the next unanswered dose", () => {
  it("generates today's reminders from the same periods as the dose list after travel", async () => {
    const p = await medicine(ny);
    const r = await p.edit({ timeZone: "UTC", times: ["03:00"] }, monday);
    const planned = dates(r, "2026-11-02", "2026-11-03");
    expect(planned).toEqual(["2026-11-02T04:00"]);
    expect(r.reminders.filter((t) => t < new Date("2026-11-03")).map(iso)).toEqual(planned);
  });
  it("includes the complete first and final prescription dates when local midnight differs", async () => {
    const p = await medicine(
      { ...daily, times: ["00:15", "23:50"], timeZone: "Pacific/Auckland" },
      "2026-11-01T07:00Z",
    );
    const r = await p.read();
    expect(r.reminders).toHaveLength(180);
    expect(iso(r.reminders[0] as Date)).toBe("2026-10-31T11:15");
    expect(iso(r.reminders.at(-1) as Date)).toBe("2027-01-29T10:50");
  });
  it("persists the next date for a course which starts beyond the reminder horizon", async () => {
    const p = await medicine({ ...daily, date: "2027-07-01" }, "2026-11-01");
    const r = await p.read();
    expect(r.reminders.slice(0, 2).map(iso)).toEqual(["2027-07-01T08:00", "2027-07-01T18:00"]);
  });
  it("has a future reminder for a sparse schedule after today's sole dose", async () => {
    const p = await medicine({ ...morning, frequency: "weeks", interval: 60 }, "2026-11-01T13:00Z");
    const r = await p.read();
    expect(r.reminders.map(iso)).toEqual(["2026-11-01T08:00", "2027-12-26T08:00"]);
  });
  it("removes only owned obsolete triggers, including previously unlinked ones", async () => {
    const p = await medicine(daily);
    const other = `${p.iri}-reminder-0`;
    await p.changeGraph((_, document) => {
      const secondOwner = new RecordDetails(`${p.iri}-other`, document, DataFactory);
      secondOwner.reminders.add(other);
      const orphan = new Reminder(`${p.iri}-reminder-201`, document, DataFactory);
      orphan.types.add(`${NS.SCHEDULING}Reminder`);
      orphan.at = new Date("2026-12-10T13:00Z");
    });
    const before = (await p.read()).reminders[0];
    const changed = await p.edit({ ...selected, times: ["17:00"] });
    const triggers = async () => {
      const { document } = await p.store.read(p.url);
      const at = [
        ...document.match(undefined, DataFactory.namedNode(`${NS.SCHEDULING}triggerTime`)),
      ];
      return { triggers: at.length, other: new Reminder(other, document, DataFactory).at };
    };
    expect
      .soft(await triggers())
      .toEqual({ triggers: changed.reminders.length + 1, other: before });
    await p.edit({ frequency: "none" });
    expect(await triggers()).toEqual({ triggers: 1, other: before });
  });
  it("skips exact answers, including a later dose marked early", async () => {
    const p = await medicine();
    const r = await p.read();
    const logged = taken(p.iri, "2026-11-01T18:00Z");
    expect(nextDose(r, new Date("2026-11-01T16:00Z"), logged)).toEqual(
      new Date("2026-11-03T08:00Z"),
    );
    expect(
      nextDose(
        { ...r, date: "", reminders: [new Date("2026-11-01T18:00Z")] },
        new Date("2026-11-01T15:00Z"),
        logged,
      ),
    ).toBeNull();
  });
  it("skips a moved time already answered in its prescription day", async () => {
    const p = await medicine(morning);
    const r = await p.edit({ ...selected, times: ["09:00"] }, "2026-11-03T08:30Z");
    const logged = taken(p.iri, "2026-11-03T08:00Z");
    expect(nextDose(r, new Date("2026-11-03T08:31Z"), logged)).toEqual(
      new Date("2026-11-05T09:00Z"),
    );
  });
});

describe("tracking for widely spaced doses", () => {
  it.each([
    ["monthly", "2026-07-31", "2026-08-31", "2026-10-31"],
    ["weeks", "2025-09-06", "2025-09-06", "2026-10-31"],
  ] as const)("loads evidence of tracking before a missed %s dose without extending a dated export", async (frequency, date, marked, missed) => {
    const p = await medicine({ ...morning, frequency, date, interval: 60 });
    const at = new Date(`${marked}T08:00Z`);
    await logDoses(p.store, owner, [
      { statement: p.iri, id: "old", at, outcome: "taken", scheduledAt: at },
    ]);
    const now = new Date("2026-11-01T12:00Z");
    const scope = range(missed, "2026-11-02");
    expect(await loadDoses(p.store, scope)).toEqual([]);
    const r = await p.read();
    expect
      .soft(adherence(r, await loadDoses(p.store, doseRange(now)), now))
      .toMatchObject({ taken: 0, expected: 1 });
    const rows = appointment(await loadAppointment(p.store, scope), scope, now).medicines;
    expect(rows[0]?.doses).toEqual({ taken: 0, skipped: 0, expected: 1 });
  });
  it("looks behind the first visible month even after a dose later in the display window", async () => {
    const p = await medicine({ ...morning, date: "2025-01-02" });
    for (const day of ["2025-02-01", "2026-11-03"]) {
      const at = new Date(`${day}T08:00Z`);
      await logDoses(p.store, owner, [
        { statement: p.iri, id: "dose", at, outcome: "taken", scheduledAt: at },
      ]);
    }
    const now = new Date("2026-11-05T12:00Z");
    const logged = await loadDoses(p.store, doseRange(now));
    expect(adherence(await p.read(), logged, now)).toMatchObject({ taken: 1, expected: 3 });
  });
  it("loads a log moved to the previous reader day even from outside the requested month", async () => {
    const p = await medicine({
      ...morning,
      date: "2026-10-31",
      times: ["17:30"],
      timeZone: "America/Los_Angeles",
    });
    const at = new Date("2026-11-01T00:30Z");
    await logDoses(p.store, owner, [
      { statement: p.iri, id: "late", at, outcome: "taken", scheduledAt: at },
    ]);
    await p.edit({ times: ["16:30"] }, "2026-11-01T01:00Z");
    const scope = range("2026-10-31", "2026-11-01");
    const reports = await loadAppointment(p.store, scope);
    expect(appointment(reports, scope, new Date("2026-11-02")).medicines[0]?.doses).toMatchObject({
      taken: 1,
      expected: 1,
    });
  });
});

it("never treats an inclusive day with a dose after the reader's midnight as stop after today", async () => {
  const p = await medicine({
    ...selected,
    weekdays: [1, 3, 5],
    times: ["08:00", "20:00"],
    timeZone: "America/Los_Angeles",
  });
  expect(stopDay(await p.read(), new Date("2026-11-02T17:00Z"))).toBeNull();
});

describe("switches between basic schedules", () => {
  const once = { ...daily, times: ["08:00"] };
  it("retains the closed days when a daily medicine stops and restarts", async () => {
    const p = await medicine(once);
    await p.edit({ endDate: "2026-11-02" }, "2026-11-02T12:00Z");
    const r = await p.edit({ endDate: "" }, "2026-11-05T06:00Z");
    expect(dates(r, "2026-11-01", "2026-11-07")).toEqual([
      "2026-11-01T08:00",
      "2026-11-02T08:00",
      "2026-11-05T08:00",
      "2026-11-06T08:00",
    ]);
  });
  it("keeps earlier misses distinct from an as-needed course and never backfills its final morning", async () => {
    const p = await medicine(once);
    const prn = await p.edit({ frequency: "none" }, "2026-11-04T06:00Z");
    const logged = taken(p.iri, "2026-11-01T08:00Z", "2026-11-04T16:00Z");
    (logged[1] as DoseRecord).scheduledAt = null;
    expect
      .soft(counts(prn, logged, "2026-11-01", "2026-11-06"))
      .toMatchObject({ taken: 1, expected: 3, more: { taken: 1 } });
    const r = await p.edit({ frequency: "daily", times: ["08:00", "18:00"] }, "2026-11-05T12:00Z");
    const active = dosesToday([r], logged, new Date("2026-11-05T12:00Z"));
    expect.soft(active.map((row) => iso(row.scheduledAt))).toEqual(["2026-11-05T18:00"]);
    expect(counts(r, logged, "2026-11-01", "2026-11-06")).toMatchObject({
      taken: 1,
      expected: 4,
      more: { taken: 1 },
    });
  });
  it("does not treat last night's New York daily dose as the next UTC evening", async () => {
    const p = await medicine({ ...once, timeZone: ny.timeZone, times: ["23:00"] });
    const logged = taken(p.iri, "2026-11-02T04:00Z");
    const r = await p.edit({ timeZone: "UTC" }, monday);
    expect(
      dosesToday([r], logged, new Date(monday)).map((row) => [iso(row.scheduledAt), row.state]),
    ).toEqual([
      ["2026-11-02T04:00", "taken"],
      ["2026-11-02T23:00", "later"],
    ]);
  });
  it("keeps closed history but starts the weekly progress counter at the switch from daily", async () => {
    const p = await medicine(once);
    const logged = taken(p.iri, "2026-11-01T08:00Z", "2026-11-08T08:00Z");
    const r = await p.edit({ frequency: "weekly" }, "2026-11-04T06:00Z");
    expect(dates(r, "2026-11-01", "2026-11-10")).toEqual([
      "2026-11-01T08:00",
      "2026-11-02T08:00",
      "2026-11-03T08:00",
      "2026-11-08T08:00",
    ]);
    expect(counts(r, logged, "2026-11-01", "2026-11-10")).toMatchObject({ taken: 2, expected: 4 });
    const counter = (record: ClinicalRecord) =>
      adherence(record, logged, new Date("2026-11-10T12:00Z"), 30);
    expect.soft(counter(r)).toMatchObject({ taken: 1, expected: 1, since: new Date("2026-11-04") });
    const extended = await p.edit({ endDate: "2026-12-02" }, "2026-11-10T06:00Z");
    expect(counter(extended)).toEqual(counter(r));
  });
  it("retains prior Sundays after changing the weekly start to a different weekday", async () => {
    const p = await medicine({ ...once, frequency: "weekly" });
    const r = await p.edit({ date: "2026-11-02" }, "2026-11-09T06:00Z");
    expect(dates(r, "2026-11-01", "2026-11-12")).toEqual([
      "2026-11-01T08:00",
      "2026-11-08T08:00",
      "2026-11-09T08:00",
    ]);
  });
});
