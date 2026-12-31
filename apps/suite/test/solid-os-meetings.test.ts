// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import {
  buildMeeting,
  changeMeeting,
  readMeeting,
} from "../src/apps/calendar/lib/solid-os-meeting";
import { DC, Fields, MEETING, meetingKind, TYPE, XSD } from "../src/lib/solid-os/graph";

const url = "https://pod.example/alice/Estuary%20meeting/index.ttl";
const id = `${url}#this`;
const etag = '"v1"';
const webId = "https://pod.example/alice/profile/card#me";
const cal = "http://www.w3.org/2002/12/cal/ical#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const shared = "https://pod.example/alice/Estuary%20meeting/SharedNotes/index.ttl#this";
const details = {
  title: "Estuary census",
  location: "Beach hut",
  comment: "Keep the tide chart",
  start: "2027-02-09",
  end: "2027-02-10",
};
const sample = readFileSync(
  new URL("./fixtures/solid-os/meeting-tools.ttl", import.meta.url),
  "utf8",
);
async function savedMeeting() {
  const dataset = await parseRdf(sample, "text/turtle", { baseIRI: url });
  return { url, id, etag, dataset };
}

it("edits only the meeting summary, preserving both forms of mashlib 3.1.2's notepad link and every tool", async () => {
  const file = await savedMeeting();
  expect(file.dataset.size).toBe(23);
  const meeting = readMeeting(file);
  expect(meeting).toMatchObject({ ...details, notes: [shared] });
  const dataset = changeMeeting(meeting, { title: "Waders" });
  expect([...file.dataset].filter((q) => !dataset.has(q)).map((q) => q.predicate.value)).toEqual([
    `${cal}summary`,
  ]);
  expect(dataset.size).toBe(23);
  expect(readMeeting({ ...file, dataset })).toMatchObject({
    ...details,
    title: "Waders",
    notes: [shared],
  });
  expect(readMeeting(file)).toEqual(meeting);
});

it("writes all five fields, a colour and a real tool list headed by the meeting itself", async () => {
  const built = buildMeeting(id, details, webId);
  const dataset = await parseRdf(await serialize([...built]), "text/turtle", { baseIRI: url });
  const head = new Fields(id, dataset, DataFactory);
  expect(head.iri(TYPE)).toBe(meetingKind.type);
  expect(head.iri(`${DC}author`)).toBe(webId);
  expect(head.text(`${DC}created`)).toBeTruthy();
  expect(head.text("http://www.w3.org/ns/ui#backgroundColor")).toBe("#ddddcc");
  const list = head.one(`${MEETING}toolList`);
  if (list?.termType !== "BlankNode") throw new Error("No list");
  const cell = new Fields(list, dataset, DataFactory);
  expect(cell.iri(`${rdf}first`)).toBe(id);
  expect(cell.iri(`${rdf}rest`)).toBe(`${rdf}nil`);
  const meeting = readMeeting({ id, url, etag, dataset });
  expect(meeting).toMatchObject({ ...details, notes: [] });
  const edit = { start: "2028-02-29", end: "2028-02-29", location: "Quay", comment: "" };
  const changed = changeMeeting(meeting, edit);
  expect(readMeeting({ id, url, etag, dataset: changed })).toMatchObject({ ...details, ...edit });
  const start = new Fields(id, changed, DataFactory).one(`${cal}dtstart`);
  expect(start?.termType === "Literal" && start.datatype.value).toBe(`${XSD}date`);
  expect(new Fields(id, changed, DataFactory).one(`${cal}comment`)).toBeUndefined();
});

it("keeps undated meetings undated until someone adds a date", () => {
  const dataset = buildMeeting(
    id,
    { title: "", start: "", end: "", comment: "", location: "" },
    webId,
  );
  const node = new Fields(id, dataset, DataFactory);
  expect(node.one(`${cal}dtstart`)).toBeUndefined();
  node.values(`${MEETING}sharedNotes`).add(DataFactory.literal("Notes"));
  const meeting = readMeeting({ id, url, etag, dataset });
  expect(meeting).toMatchObject({
    title: "Meeting",
    start: "",
    end: "",
    comment: "",
    location: "",
    notes: [],
  });
  const dated = changeMeeting(meeting, details);
  expect(readMeeting({ id, url, etag, dataset: dated })).toMatchObject(details);
  const clear = changeMeeting(readMeeting({ id, url, etag, dataset: dated }), {
    start: "",
    end: "",
  });
  expect(new Fields(id, clear, DataFactory).one(`${cal}dtend`)).toBeUndefined();
  expect(() => changeMeeting(meeting, { start: "2027-02-29" })).toThrow();
  expect(() => buildMeeting(id, { ...details, end: "2027-02-08" }, webId)).toThrow();
});

it("preserves the language of a changed summary and an unfamiliar time when editing only text", async () => {
  const file = await savedMeeting();
  const head = new Fields(file.id, file.dataset, DataFactory);
  head.values(`${cal}dtstart`).clear();
  head
    .values(`${cal}dtstart`)
    .add(DataFactory.literal("2027-02-09T09:00:00+01:00", DataFactory.namedNode(`${XSD}dateTime`)));
  head.values(`${cal}summary`).clear();
  head.values(`${cal}summary`).add(DataFactory.literal("Les oiseaux", "fr"));
  const meeting = readMeeting(file);
  const changed = changeMeeting(meeting, {
    title: "Le héron",
    start: meeting.start,
    end: meeting.end,
  });
  const next = new Fields(file.id, changed, DataFactory);
  const title = next.one(`${cal}summary`);
  expect(title?.termType === "Literal" && title.language).toBe("fr");
  expect(head.one(`${cal}dtstart`)?.equals(next.one(`${cal}dtstart`))).toBe(true);
  expect(() => changeMeeting(meeting, { start: "2027-03-01", end: "" })).toThrow();
});

it("keeps the fallback title out of an untitled meeting when adding a start date", () => {
  const dataset = buildMeeting(
    id,
    { title: "", start: "", end: "", comment: "", location: "" },
    webId,
  );
  const meeting = readMeeting({ id, url, etag, dataset });
  const dated = changeMeeting(meeting, { title: meeting.title, start: details.start });
  expect(dated.size).toBe(dataset.size + 1);
  expect(new Fields(id, dated, DataFactory).one(`${cal}summary`)).toBeUndefined();
});
