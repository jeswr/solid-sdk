// AUTHORED-BY Claude Fable 5.2
import { CalendarEventView } from "@jeswr/solid-scheduling";
import { DataFactory, type Store } from "n3";
import { expect, it } from "vitest";
import {
  buildCalendar,
  buildEvent,
  type CalendarEvent,
  deserializeDataset,
  NS,
  parseCalendar,
  parseEvent,
  serializeDataset,
} from "../src/apps/calendar/lib/model";

const { namedNode } = DataFactory;
const TYPE = namedNode(`${NS.RDF}type`);
const event = {
  name: "Réunion",
  start: new Date("2026-03-01T10:00:00Z"),
  end: new Date("2026-03-01T11:00:00Z"),
} as unknown as CalendarEvent;
// Valid http(s) IRIs that the URL parser respells: a non-ASCII path, an uppercase host with
// a default port.
const spellings = [
  [
    "https://pod.example/calendar/work/réunion.ttl",
    "https://pod.example/calendar/work/r%C3%A9union.ttl",
  ],
  ["https://POD.example:443/calendar/work/a.ttl", "https://pod.example/calendar/work/a.ttl"],
] as const;

it.each(
  spellings,
)("reads and writes an event under a respelled resource URL (%s)", async (given, canonical) => {
  const built = buildEvent(given, event) as Store;
  expect([...built.match(namedNode(`${canonical}#it`), TYPE, null)]).not.toHaveLength(0);
  // The stored document is fetched, and so parsed, under its canonical URL.
  const stored = await deserializeDataset(await serializeDataset(built), canonical);
  expect(parseEvent(given, stored)?.name).toBe("Réunion");
  expect(parseEvent(canonical, stored)?.name).toBe("Réunion");
});

it.each(
  spellings,
)("reads and writes a calendar under a respelled resource URL (%s)", async (given, canonical) => {
  const built = buildCalendar(given, { title: "Work", color: `#${"112233"}` });
  const stored = await deserializeDataset(await serializeDataset(built), canonical);
  expect(parseCalendar(given, stored)).toEqual({ title: "Work", color: `#${"112233"}` });
});

it("refuses a calendar title made only of control characters and whitespace", () => {
  const url = "https://pod.example/calendar/work.ttl";
  for (const title of ["\u0001", " \u0007\u009f ", "\u007f"])
    expect(() => buildCalendar(url, { title })).toThrow("Calendar title is required");
  expect(parseCalendar(url, buildCalendar(url, { title: "A\u0001B" }))?.title).toBe("AB");
});

it("pins that the generated view's mark() removes the schema:Event type the Suite writes", () => {
  const url = "https://pod.example/calendar/work/e.ttl";
  const store = buildEvent(url, event) as Store;
  const schemaEvent = namedNode(`${NS.SCHEMA}Event`);
  const subject = namedNode(`${url}#it`);
  expect(store.has(DataFactory.quad(subject, TYPE, schemaEvent))).toBe(true);
  // Which is why the facade never calls it: see the note on EventDoc and in the model README.
  new CalendarEventView(subject.value, store, DataFactory).mark();
  expect(store.has(DataFactory.quad(subject, TYPE, schemaEvent))).toBe(false);
});
