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
import { scheduledDoses } from "../src/apps/health/lib/data/doses";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import {
  type ClinicalRecord,
  loadRecords,
  type RecordDraft,
  saveRecord,
} from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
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

async function medicine(draft: RecordDraft = alternating) {
  const pod = createDemoPod({ root });
  const store = createHealthDataStore(pod.fetch, root, owner);
  const iri = await saveRecord(
    store,
    owner,
    "medications",
    "pill",
    draft,
    { create: true },
    new Date(draft.date),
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
      if (conflict === "missing time") slot.time = undefined;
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
