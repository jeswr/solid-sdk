// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildSchedule,
  HEALTH,
  HealthSchedule,
  parseSchedules,
  type ScheduleData,
} from "../src/index.js";

const id = "https://pod.test/health/medications/pill.ttl#it-schedule";
const changed = "2026-11-10T08:05:00.000Z";
// What the Health app's records.ts writes for one time of day.
const app = (triples: string) =>
  new Store(
    new Parser().parse(`
@prefix dct: <http://purl.org/dc/terms/> .
@prefix schema: <https://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
<${id}> a schema:Schedule ; ${triples} .`),
  );
const morning = `schema:startTime "08:00" ; schema:repeatFrequency "P1D" ; schema:scheduleTimezone "Europe/London"`;
const data: ScheduleData = { time: "08:00", repeat: "P1D", timeZone: "Europe/London" };
const triples = (store: Store) =>
  [...store]
    .map(
      ({ predicate, object }) =>
        `${predicate.value} ${JSON.stringify([object.value, object.termType === "Literal" && object.datatype.value])}`,
    )
    .sort();

describe("schedules of a medicine", () => {
  it.each([
    ["a time of day", morning, data],
    [
      "a time of day, and when the schedule changed",
      `${morning} ; dct:modified "${changed}"^^xsd:dateTime`,
      { ...data, modified: new Date(changed) },
    ],
    [
      "only when the schedule changed",
      `dct:modified "${changed}"^^xsd:dateTime`,
      { modified: new Date(changed) },
    ],
  ])("reads and writes what the Health app does: %s", (_, stored, value) => {
    expect(triples(buildSchedule(id, value))).toEqual(triples(app(stored)));
    expect(parseSchedules(app(stored))).toEqual([{ id, ...value }]);
  });

  it.each([
    ["not a time of day", { ...data, time: "24:00" }],
    ["a time with seconds", { ...data, time: "08:00:00" }],
    ["another repeat", { ...data, repeat: "P2D" as "P1D" }],
    ["a time without its repeat", { ...data, repeat: undefined }],
    ["a time without its time zone", { ...data, timeZone: " " }],
    ["a repeat without a time", { repeat: "P1D" as const, modified: changed }],
    ["nothing at all", {}],
    ["a change without a time zone", { ...data, modified: "2026-11-10T08:05:00" }],
  ])("refuses to write %s", (_, value) => {
    expect(() => buildSchedule(id, value as ScheduleData)).toThrow(TypeError);
  });
  it("needs a fragment of a document", () => {
    expect(() => buildSchedule("https://pod.test/pill.ttl", data)).toThrow(/fragment/);
  });

  it.each([
    ["two times", `${morning} ; schema:startTime "20:00"`],
    ["a time of another type", morning.replace('"08:00"', '"08:00:00"^^xsd:time')],
    [
      "a time it can't read, though it says when it changed",
      `schema:startTime "8am" ; dct:modified "${changed}"^^xsd:dateTime`,
    ],
    ["an unknown repeat", morning.replace("P1D", "PT8H")],
    [
      "a change without a time zone",
      `${morning} ; dct:modified "2026-11-10T08:05:00"^^xsd:dateTime`,
    ],
  ])("leaves out %s", (_, stored) => {
    expect(parseSchedules(app(stored))).toEqual([]);
  });
  it("leaves out nameless schedules, and stops at its limit", () => {
    const store = app(morning);
    store.addQuad(
      DataFactory.blankNode(),
      DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
      DataFactory.namedNode(HEALTH.Schedule),
    );
    expect(parseSchedules(store)).toHaveLength(1);
    expect(() => parseSchedules(store, 1)).toThrow(/budget/);
    expect(new HealthSchedule(id, store, DataFactory).time).toBe("08:00");
  });
});

// AUTHORED-BY GPT-6.3 Astra
it("round trips a bounded former schedule without claiming a daily repeat", () => {
  const rule = {
    time: "08:00",
    timeZone: "Europe/London",
    doseRule: "FREQ=WEEKLY;BYDAY=MO,WE",
    firstDay: new Date("2024-02-29"),
    lastDay: new Date("2026-02-28"),
    supersededAt: new Date(changed),
  };
  expect(parseSchedules(buildSchedule(id, rule))).toEqual([{ id, ...rule }]);
  expect(() => buildSchedule(id, { ...rule, repeat: "P1D" })).toThrow();
});

it("allows an archived as-needed period without any clock time or repeat", () => {
  const pause = {
    firstDay: new Date("2026-01-01"),
    supersededAt: new Date(changed),
    timeZone: "America/New_York",
  };
  expect(parseSchedules(buildSchedule(id, pause))).toEqual([{ id, ...pause }]);
  expect(() => buildSchedule(id, { ...pause, time: "12:00" })).toThrow();
});
