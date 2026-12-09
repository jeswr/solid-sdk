// AUTHORED-BY Claude Fable 5.2
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { parseTurtle, TEST_POD_ROOT } from "../core/testing.js";
import { SCHEMA } from "../core/vocab.js";
import { calendarEvents } from "./adapter.js";
import type { GCalEvent } from "./fixtures.js";
import { parseRecurrence } from "./recurrence.js";
import { GoogleCalendarEvent, RecurrenceRule } from "./vocab-map.js";

const DOC = `${TEST_POD_ROOT}integrations/google-calendar/calendar/events.ttl`;
const iri = (id: string) => `${DOC}#event-${id}`;
const master: GCalEvent = {
  id: "weekly",
  summary: "Standup",
  start: { dateTime: "2026-06-01T09:00:00Z" },
  end: { dateTime: "2026-06-01T09:30:00Z" },
  recurrence: ["RRULE:FREQ=WEEKLY"],
};
const exceptions = (dataset: Parameters<typeof calendarEvents>[3] & object) => [
  ...new RecurrenceRule(`${iri("weekly")}/recurrence-0`, dataset, DataFactory).exceptions,
];
const objects = (
  dataset: Parameters<typeof calendarEvents>[3] & object,
  subject: string,
  term: string,
) =>
  [
    ...dataset.match(
      DataFactory.namedNode(subject),
      DataFactory.namedNode(`${SCHEMA}${term}`),
      null,
    ),
  ].map((quad) => quad.object.value);

describe("Google Calendar instances without an original start", () => {
  it("excludes only cancelled instances that say which occurrence they replace", () => {
    const { dataset, skipped } = calendarEvents(
      [
        master,
        { id: "weekly_1", status: "cancelled", recurringEventId: "weekly" },
        { id: "weekly_2", status: "cancelled", recurringEventId: "weekly", originalStartTime: {} },
        {
          id: "weekly_3",
          status: "cancelled",
          recurringEventId: "weekly",
          originalStartTime: { dateTime: "2026-06-15T09:00:00Z" },
        },
      ] as GCalEvent[],
      DOC,
    );
    expect(skipped).toBe(0);
    expect(exceptions(dataset)).toEqual(["2026-06-15T09:00:00Z"]);
    for (const id of ["weekly_1", "weekly_2", "weekly_3"])
      expect(dataset.match(DataFactory.namedNode(iri(id))).size).toBe(0);
  });

  it("links a moved instance to its master without inventing an original start or a title", () => {
    const { dataset, skipped } = calendarEvents(
      [
        master,
        {
          id: "weekly_moved",
          recurringEventId: "weekly",
          start: { dateTime: "2026-06-08T11:00:00Z" },
          end: { dateTime: "2026-06-08T11:30:00Z" },
        },
      ] as GCalEvent[],
      DOC,
    );
    expect(skipped).toBe(0);
    const moved = new GoogleCalendarEvent(iri("weekly_moved"), dataset, DataFactory);
    expect(moved.name).toBe("(no title)");
    expect(objects(dataset, iri("weekly_moved"), "superEvent")).toEqual([iri("weekly")]);
    expect(objects(dataset, iri("weekly_moved"), "previousStartDate")).toEqual([]);
    expect(exceptions(dataset)).toEqual([]);
  });

  it("ignores stored instance links that are not IRI-to-IRI when rebuilding exclusions", () => {
    const existing = parseTurtle(
      [
        `_:anonymous <${SCHEMA}superEvent> <${iri("weekly")}> ; <${SCHEMA}previousStartDate> "2026-06-22T09:00:00Z" .`,
        `<${iri("odd")}> <${SCHEMA}superEvent> "weekly" ; <${SCHEMA}previousStartDate> "2026-06-29T09:00:00Z" .`,
        `<${iri("linked")}> <${SCHEMA}superEvent> <${iri("weekly")}> ; <${SCHEMA}previousStartDate> <${iri("not-a-date")}> .`,
      ].join("\n"),
      DOC,
    );
    const { dataset, skipped } = calendarEvents([master], DOC, undefined, existing);
    expect(skipped).toBe(0);
    expect(exceptions(dataset)).toEqual([]);
    expect(new GoogleCalendarEvent(iri("weekly"), dataset, DataFactory).name).toBe("Standup");
    // The unrelated stored statements are carried over untouched.
    expect(dataset.match(null, DataFactory.namedNode(`${SCHEMA}superEvent`), null).size).toBe(3);
  });
});

describe("Google Calendar recurrence lines", () => {
  it("rejects a recurrence entry that is not a string", () => {
    expect(() => parseRecurrence([5 as unknown as string])).toThrow(
      "Unsupported or malformed Calendar recurrence; checkpoint unchanged.",
    );
    expect(() =>
      calendarEvents([{ ...master, recurrence: [null as unknown as string] }], DOC),
    ).toThrow("Unsupported or malformed Calendar recurrence");
  });
});
