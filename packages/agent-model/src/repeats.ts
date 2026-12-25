// AUTHORED-BY Claude Opus 5.6
/**
 * Questions that the agent answers again by itself, on the days and at the time its owner chose.
 * They are kept in one document beside the conversations, at most one for each conversation. The
 * app writes it and the agent reads it, so what a stored one means is worked out here for both.
 */

import type { DatasetCore } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { DCT, SCHEMA } from "./vocab.js";

/** The document's name in the folder of conversations. */
export const REPEATS_NAME = "repeats.ttl";
/** More than these are not read: each one costs its owner a model call every time. */
export const MAX_REPEATS = 20;
/** Monday first, as `Intl` names them in English. */
export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface Repeat {
  /** The conversation that the answers go to. */
  conversation: string;
  /** The owner's message in it that is answered each time. */
  question: string;
  owner: string;
  /** In the order of the week, and never empty. */
  days: readonly Weekday[];
  /** "08:00", on the clock of `timeZone`. */
  time: string;
  timeZone: string;
  /** When the owner chose this. Nothing from before then is made up for. */
  since: string;
}

const PROV_ATTRIBUTED = "http://www.w3.org/ns/prov#wasAttributedTo";
/** What an entry has exactly one of; with two, nobody can say which was meant. */
const SINGLE = [
  `${DCT}source`,
  PROV_ATTRIBUTED,
  `${SCHEMA}startTime`,
  `${SCHEMA}scheduleTimezone`,
  `${DCT}created`,
];
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SCHEDULE = `${SCHEMA}Schedule`;
class ScheduleNode extends TermWrapper {
  iri(predicate: string) {
    return OptionalFrom.subjectPredicate(this, predicate, NamedNodeAs.string);
  }
  text(predicate: string) {
    return OptionalFrom.subjectPredicate(this, predicate, LiteralAs.string);
  }
  iris(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string);
  }
  setIri(predicate: string, value: string) {
    OptionalAs.object(this, predicate, value, NamedNodeFrom.string);
  }
  setText(predicate: string, value: string) {
    OptionalAs.object(this, predicate, value, LiteralFrom.string);
  }
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const QUESTION = /^(?:0|[1-9]\d{0,14})\.ttl$/;
const folderOf = (question: string) => question.slice(0, question.lastIndexOf("/") + 1);
/** One entry for each conversation, named after its folder. */
const entryOf = (document: string, conversation: string) =>
  `${document}#${conversation.replace(/\/$/, "").split("/").at(-1)}`;
function knownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}
/** Whether every part of it can be used: anything can stand in a document. */
export function validRepeat(repeat: Repeat): boolean {
  return (
    repeat.days.length > 0 &&
    TIME.test(repeat.time) &&
    knownZone(repeat.timeZone) &&
    Number.isFinite(Date.parse(repeat.since)) &&
    folderOf(repeat.question) === repeat.conversation &&
    QUESTION.test(repeat.question.slice(repeat.conversation.length))
  );
}

/** What stands in the document at `document`. An entry that can't be used is left out. */
export function repeatsIn(dataset: DatasetCore, document: string): Repeat[] {
  const container = document.slice(0, document.lastIndexOf("/") + 1);
  const repeats: Repeat[] = [];
  for (const { subject } of dataset.match(
    null,
    DataFactory.namedNode(RDF_TYPE),
    DataFactory.namedNode(SCHEDULE),
  )) {
    if (SINGLE.some((one) => dataset.match(subject, DataFactory.namedNode(one)).size !== 1))
      continue;
    const node = new ScheduleNode(subject.value, dataset, DataFactory);
    try {
      const question = node.iri(`${DCT}source`) ?? "";
      const conversation = folderOf(question);
      const chosen = node.iris(`${SCHEMA}byDay`);
      const repeat: Repeat = {
        conversation,
        question,
        owner: node.iri(PROV_ATTRIBUTED) ?? "",
        days: WEEKDAYS.filter((day) => chosen.has(SCHEMA + day)),
        time: node.text(`${SCHEMA}startTime`) ?? "",
        timeZone: node.text(`${SCHEMA}scheduleTimezone`) ?? "",
        since: node.text(`${DCT}created`) ?? "",
      };
      const inside = /^[^/?#]+\/$/.test(conversation.slice(container.length));
      if (
        conversation.startsWith(container) &&
        inside &&
        subject.value === entryOf(document, conversation) &&
        validRepeat(repeat)
      )
        repeats.push(repeat);
    } catch {
      // A value of another kind, such as a link where the time belongs.
    }
  }
  return repeats
    .sort((a, b) => a.since.localeCompare(b.since) || a.question.localeCompare(b.question))
    .slice(0, MAX_REPEATS);
}
/** Take out what is known for a conversation. */
export function dropRepeat(dataset: DatasetCore, document: string, conversation: string): void {
  const entry = DataFactory.namedNode(entryOf(document, conversation));
  for (const quad of [...dataset.match(entry)]) dataset.delete(quad);
}
/** Put one in, in place of what its conversation had. */
export function putRepeat(dataset: DatasetCore, document: string, repeat: Repeat): void {
  if (!validRepeat(repeat)) throw new Error("Choose a time and at least one day");
  dropRepeat(dataset, document, repeat.conversation);
  const node = new ScheduleNode(entryOf(document, repeat.conversation), dataset, DataFactory);
  node.setIri(RDF_TYPE, SCHEDULE);
  node.setIri(`${DCT}source`, repeat.question);
  node.setIri(PROV_ATTRIBUTED, repeat.owner);
  const days = node.iris(`${SCHEMA}byDay`);
  for (const day of repeat.days) days.add(SCHEMA + day);
  node.setText(`${SCHEMA}startTime`, repeat.time);
  node.setText(`${SCHEMA}scheduleTimezone`, repeat.timeZone);
  node.setText(`${DCT}created`, repeat.since);
}

/** The date, weekday and time on the clock of a time zone. */
function clock(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return {
    day: parts.weekday as Weekday,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}
/**
 * The time that has come today, as "2026-12-28T08:00" on the repeat's own clock, or undefined. An
 * agent that wasn't running at that time still answers later the same day, and never for days
 * before. Comparing what clocks show keeps this right when they change for summer.
 */
export function dueTime(repeat: Repeat, at: Date): string | undefined {
  const now = clock(at, repeat.timeZone);
  if (!repeat.days.includes(now.day) || now.time < repeat.time) return undefined;
  const chosen = clock(new Date(repeat.since), repeat.timeZone);
  if (`${chosen.date}T${chosen.time}` >= `${now.date}T${repeat.time}`) return undefined;
  return `${now.date}T${repeat.time}`;
}
