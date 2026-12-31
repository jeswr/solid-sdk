// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { addIriTriple, addLiteralTriple } from "@jeswr/rdf-serialize/wrapper";
import { asDate } from "@jeswr/solid-scheduling/events";
import { DataFactory, Store } from "n3";
import {
  DC,
  Fields,
  MEETING,
  meetingKind,
  type SolidOsFile,
  TYPE,
  XSD,
} from "@/lib/solid-os/graph";

export const CAL = "http://www.w3.org/2002/12/cal/ical#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const fields = { title: "summary", location: "location", comment: "comment" } as const;
export interface Details {
  title: string;
  location: string;
  comment: string;
}
export interface MeetingDetails extends Details {
  start: string;
  end: string;
}
export interface Meeting extends MeetingDetails {
  file: SolidOsFile;
  notes: string[];
}

// These fields are shared by meetingDetailsForm.ttl and the schedule wizard.
export function readDetails(head: Fields, fallback: string): Details {
  return {
    title: head.text(`${CAL}summary`) ?? fallback,
    location: head.text(`${CAL}location`) ?? "",
    comment: head.text(`${CAL}comment`) ?? "",
  };
}

export function writeDetails(head: Fields, edit: Partial<Details>, before?: Details) {
  for (const key of Object.keys(fields) as (keyof Details)[]) {
    const value = edit[key];
    const predicate = CAL + fields[key];
    if (value === undefined || value === before?.[key]) continue;
    if (value) head.setText(predicate, value);
    else head.values(predicate).clear();
  }
}

export function readMeeting(file: SolidOsFile): Meeting {
  const head = new Fields(file.id, file.dataset, DataFactory);
  return {
    file,
    ...readDetails(head, "Meeting"),
    start: head.text(`${CAL}dtstart`) ?? "",
    end: head.text(`${CAL}dtend`) ?? "",
    notes: [...head.values(`${MEETING}sharedNotes`)]
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value),
  };
}

/** Keep dates as civil days. A meeting can exist before anyone has agreed
 * on a date. Timed meetings from other writers keep their exact times. */
function writeDates(head: Fields, before: MeetingDetails, edit: Partial<MeetingDetails>) {
  const start = edit.start ?? before.start;
  const end = edit.end ?? before.end;
  if (start === before.start && end === before.end) return;
  for (const date of [before.start, before.end, start, end]) if (date) asDate(date);
  if (end && start > end) throw new Error("Check the end date.");
  for (const [key, value] of [
    ["start", start],
    ["end", end],
  ] as const) {
    if (before[key] === value) continue;
    const predicate = `${CAL}dt${key}`;
    head.values(predicate).clear();
    if (value) addLiteralTriple(head, predicate, value, `${XSD}date`);
  }
}

export function changeMeeting(meeting: Meeting, edit: Partial<MeetingDetails>) {
  const dataset = new Store([...meeting.file.dataset]);
  const head = new Fields(meeting.file.id, dataset, DataFactory);
  writeDetails(head, edit, meeting);
  writeDates(head, meeting, edit);
  return dataset;
}

export function buildMeeting(id: string, details: MeetingDetails, author: string) {
  const dataset = new Store();
  const head = new Fields(id, dataset, DataFactory);
  addIriTriple(head, TYPE, meetingKind.type);
  addIriTriple(head, `${DC}author`, author);
  addLiteralTriple(head, `${DC}created`, new Date().toISOString(), `${XSD}dateTime`);
  addLiteralTriple(head, "http://www.w3.org/ns/ui#backgroundColor", "#ddddcc", `${XSD}color`);
  // meeting-pane 4.1.0 meetingPane.js:64–67. The first tab is the meeting itself.
  const first = DataFactory.blankNode();
  head.values(`${MEETING}toolList`).add(first);
  const list = new Fields(first, dataset, DataFactory);
  addIriTriple(list, `${RDF}first`, id);
  addIriTriple(list, `${RDF}rest`, `${RDF}nil`);
  writeDetails(head, details);
  writeDates(head, { ...details, start: "", end: "" }, details);
  return dataset;
}
