// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { HEALTH, HealthSchedule } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { generateDueDoses, MAX_DOSES, type MedicationSchedule } from "../medication";
import {
  addRecord,
  Condition,
  emptyHealthDocument,
  type HealthDocument,
  Immunization,
  MedicationStatement,
  type Precondition,
  RecordDetails,
  type RecordKind,
  Reminder,
} from "../model";
import type { HealthStore } from "./metrics";

/** Extra textual record fields use the same typed accessors as the model. */
class RecordFields extends RecordDetails {
  text(key: string): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}${key}`, LiteralAs.string);
  }
  setText(key: string, value: string): void {
    OptionalAs.object(this, `${NS.SCHEMA}${key}`, value, LiteralFrom.string);
  }
  /** Another app may have given a part no name, or written text here. */
  get parts(): Set<Term> {
    return SetFrom.subjectPredicate(this, `${NS.DCT}hasPart`, TermAs.term, TermFrom.itself);
  }
}
type ScheduleKey = "startTime" | "repeatFrequency" | "scheduleTimezone";
/**
 * One time of day a medication is due, as a schema:Schedule that is part of its record and can be
 * read alone: a medication with several times has one for each. On the first, dcterms:modified is
 * when the days doses fall on, or how many there are, last changed. It is written with the model of
 * @jeswr/solid-health, made in Concord. That reads a repeated or loosely written value as missing,
 * which would leave a dose out here, so what another app stored is read as far as it makes sense.
 */
class ScheduleFields extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.RDF}type`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  text(key: ScheduleKey): string | undefined {
    const [stored] = SetFrom.subjectPredicate(
      this,
      `${NS.SCHEMA}${key}`,
      TermAs.term,
      TermFrom.itself,
    );
    return stored?.termType === "Literal" ? stored.value : undefined;
  }
  /** Forgets the time, and not when the schedule changed. */
  clear(): void {
    for (const key of ["startTime", "repeatFrequency", "scheduleTimezone"] satisfies ScheduleKey[])
      OptionalAs.object(this, `${NS.SCHEMA}${key}`, undefined, LiteralFrom.string);
  }
  get modified(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}modified`, LiteralAs.date);
  }
  set modified(value: Date | undefined) {
    OptionalAs.object(this, `${NS.DCT}modified`, value, LiteralFrom.dateTime);
  }
}
/** The address of the first schedule, and of the ones after it. */
const scheduleIri = (iri: string, index = 0) => `${iri}-schedule${index ? `-${index + 1}` : ""}`;
export type ClinicalKind = Exclude<RecordKind, "records">;
export interface ClinicalRecord {
  id: string;
  iri: string;
  etag: string | null;
  kind: ClinicalKind;
  name: string;
  note: string;
  dose: string;
  date: string;
  /** "other" is a repeat another app stored that Health can't follow. */
  frequency: "daily" | "weekly" | "none" | "other";
  /** The stored repeat itself, such as "P2D", when `frequency` is "other". */
  repeat?: string | undefined;
  /** The times of day it is due, as HH:MM: at least one, sorted, none twice. */
  times: string[];
  timeZone: string;
  /** The last day of a medication that has a known end; empty while it goes on. */
  endDate?: string | undefined;
  /** When the days this medication is due on last changed; absent if they never did. */
  scheduleChanged?: Date | undefined;
  reminders: Date[];
}
export function schedule(
  record: Pick<ClinicalRecord, "frequency" | "times" | "timeZone" | "repeat">,
) {
  const zone = record.timeZone.trim();
  const times = new Intl.ListFormat("en-GB").format(record.times);
  const at = zone ? `${times} (${zone})` : times;
  if (record.frequency === "daily") return `Daily at ${at}`;
  if (record.frequency === "weekly") return `Weekly at ${at}`;
  if (record.frequency === "other") return `Repeats as recorded elsewhere (${record.repeat})`;
  return "As needed";
}

export type RecordDraft = Pick<
  ClinicalRecord,
  "name" | "note" | "dose" | "date" | "endDate" | "frequency" | "times" | "timeZone"
>;
/** How many times a day the form offers; one stored elsewhere with more keeps them. */
export const MAX_TIMES = 6;
/** What a draft's times are stored as. As needed has no use for more than the first. */
export function timesOf({ frequency, times }: Pick<RecordDraft, "frequency" | "times">): string[] {
  const sorted = [...new Set(times)].sort();
  return frequency === "none" ? sorted.slice(0, 1) : sorted;
}
type Repeating = Record<ScheduleKey, string | undefined>;
/**
 * The times a record is due at, and its repeat. The record's own fields describe the first of its
 * schedules. An app that only knows those may have changed them since, and then no schedule matches
 * and the record's own win. A schedule that repeats differently from the record is one Health can't
 * follow yet: `mixed` says so, so that no dose is quietly left out.
 */
function storedTimes(own: Repeating, schedules: readonly Repeating[]) {
  const timed = schedules.filter(({ startTime }) => startTime !== undefined);
  const alike = timed.filter(
    (schedule) =>
      schedule.repeatFrequency === own.repeatFrequency &&
      schedule.scheduleTimezone === own.scheduleTimezone,
  );
  const agrees =
    own.startTime === undefined
      ? alike.length > 0
      : alike.some(({ startTime }) => startTime === own.startTime);
  if (!agrees) return { times: [own.startTime ?? "08:00"], mixed: false, followed: false };
  return {
    followed: true,
    times: [...new Set(alike.map(({ startTime }) => startTime as string))].sort(),
    mixed: alike.length < timed.length,
  };
}
const DAY = 86_400_000;
/** Reminders are stored for 90 days ahead, or for as many as the scheduler works out in one go. */
const reminderDays = (times: readonly string[]) =>
  Math.min(90, Math.floor(MAX_DOSES / times.length) - 3);
const DAY_MINUTES = 24 * 60;
const clockText = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
/**
 * A time to offer beside the others: the middle of the longest wait between two of them on one
 * day, or else of the night, so 08:00 is joined by 20:00 and those two by 14:00.
 */
export function anotherTime(times: readonly string[]): string {
  const minutes = times
    .filter((time) => /^\d\d:\d\d$/.test(time))
    .map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)))
    .sort((a, b) => a - b);
  const first = minutes[0];
  if (first === undefined) return "08:00";
  const waits = minutes.map((from, index) => ({
    from,
    length: (minutes[index + 1] ?? first + DAY_MINUTES) - from,
  }));
  const night = waits.pop() as (typeof waits)[number];
  const { from, length } = waits
    .filter((wait) => wait.length >= 120)
    .reduce((best, wait) => (wait.length > best.length ? wait : best), { ...night, length: 0 });
  // A quarter of an hour is as exact as a suggestion needs to be.
  return clockText(
    length
      ? Math.floor((from + length / 2) / 15) * 15
      : Math.floor(night.from + night.length / 2) % DAY_MINUTES,
  );
}
/** Gregorian record dates are independent of the medication scheduler's horizon. */
export function isRecordDate(date: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export function scheduleFor(id: string, input: RecordDraft): MedicationSchedule {
  const base = {
    id,
    startDate: input.date,
    ...(input.endDate ? { endDate: input.endDate } : {}),
  };
  if (input.frequency === "none" || input.frequency === "other")
    return { ...base, kind: "as-needed" };
  if (input.frequency === "weekly")
    return { ...base, kind: "interval", everyDays: 7, times: input.times };
  return { ...base, kind: "daily", times: input.times };
}
const FREQUENCIES = { P1D: "daily", P1W: "weekly" } as const;
const REPEATS = { daily: "P1D", weekly: "P1W", none: "", other: undefined } as const;
const frequencyOf = (repeat: string): ClinicalRecord["frequency"] =>
  Object.hasOwn(FREQUENCIES, repeat)
    ? FREQUENCIES[repeat as keyof typeof FREQUENCIES]
    : repeat
      ? "other"
      : "none";
/**
 * When the schedule last changed, once `next` replaces `previous`. Moving a dose to another time of
 * day isn't a change; one more or one fewer a day is.
 */
export function scheduleChange(
  previous: Pick<ClinicalRecord, "frequency" | "date" | "times" | "scheduleChanged">,
  next: Pick<ClinicalRecord, "frequency" | "date" | "times">,
  now: Date,
): Date | undefined {
  const same =
    previous.frequency === next.frequency &&
    previous.times.length === next.times.length &&
    // A weekly medication falls on the weekday it started.
    (next.frequency !== "weekly" || previous.date === next.date);
  return same ? previous.scheduleChanged : now;
}
function describe(iri: string, document: HealthDocument) {
  const fields = new RecordFields(iri, document, DataFactory);
  const repeat = fields.text("repeatFrequency") ?? "";
  const schedules = [...fields.parts]
    .filter((part) => part.termType !== "Literal")
    .map((part) => ({ part, fields: new ScheduleFields(part, document, DataFactory) }))
    .filter((schedule) => schedule.fields.types.has(HEALTH.Schedule));
  // Health's own, once it stored any with a time, say it all. Another app's may serve another end.
  const own = schedules.filter(({ part }) => part.value.startsWith(scheduleIri(iri)));
  const read = own.some((schedule) => schedule.fields.text("startTime")) ? own : schedules;
  const repeating = (source: { text(key: ScheduleKey): string | undefined }): Repeating => ({
    startTime: source.text("startTime"),
    repeatFrequency: source.text("repeatFrequency"),
    scheduleTimezone: source.text("scheduleTimezone"),
  });
  const { times, mixed, followed } = storedTimes(
    repeating(fields),
    read.map((schedule) => repeating(schedule.fields)),
  );
  const frequency = mixed ? "other" : frequencyOf(repeat);
  const changed = new ScheduleFields(scheduleIri(iri), document, DataFactory).modified;
  return {
    fields,
    repeat,
    frequency,
    times,
    // What a new schedule replaces. One that another app keeps for something else isn't Health's.
    schedules: (followed ? read : own).map(({ part }) => part),
    date: fields.text("startDate") ?? "",
    scheduleChanged: changed && Number.isFinite(changed.getTime()) ? changed : undefined,
    reminders: [...fields.reminders].flatMap((reminder) => {
      const at = new Reminder(reminder, document, DataFactory).at;
      return at ? [{ iri: reminder, at }] : [];
    }),
  };
}
/** One record as its document describes it. Ask reads records with this too. */
export function clinicalRecord(
  iri: string,
  document: HealthDocument,
  kind: ClinicalKind,
  etag: string | null = null,
): ClinicalRecord {
  const { fields, repeat, frequency, date, times, scheduleChanged, reminders } = describe(
    iri,
    document,
  );
  return {
    id: ((iri.split("#")[0] as string).split("/").at(-1) as string).replace(/\.ttl$/, ""),
    iri,
    etag,
    kind,
    name: fields.name ?? "Unnamed record",
    note: fields.note ?? "",
    dose: fields.text("text") ?? "",
    date,
    endDate: fields.text("endDate") ?? "",
    frequency,
    ...(frequency === "other" ? { repeat } : {}),
    times,
    timeZone: fields.text("scheduleTimezone") ?? "UTC",
    ...(scheduleChanged ? { scheduleChanged } : {}),
    reminders: reminders.map(({ at }) => at),
  };
}
export async function loadRecords(
  store: HealthStore,
  kind: ClinicalKind,
): Promise<ClinicalRecord[]> {
  const result: ClinicalRecord[] = [];
  const found = (await store.loadRecordDocuments(kind)).flatMap((source) =>
    source.records.map((entry) => ({ entry, source })),
  );
  for (const { entry, source } of found) {
    const path = entry.value.split("#")[0] as string;
    // A record named after another document is that document's to describe.
    const { document, etag } = path === source.url ? source : await store.read(path);
    result.push(clinicalRecord(entry.value, document, kind, etag));
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveRecord(
  store: HealthStore,
  owner: string,
  kind: ClinicalKind,
  id: string,
  draft: RecordDraft,
  condition: Precondition,
  now: Date,
  subject?: string,
) {
  const input = { ...draft, times: timesOf(draft) };
  if (subject === undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))
    throw new TypeError("Invalid record ID");
  if (!input.name.trim()) throw new TypeError("Enter a name");
  if (!isRecordDate(input.date)) throw new TypeError("Choose a valid date");
  if (input.endDate && (!isRecordDate(input.endDate) || input.endDate < input.date))
    throw new TypeError("Choose an end date on or after the start date");
  if (!input.times.length) throw new TypeError("Enter a time");
  const iri = subject ?? `${store.base}${kind}/${id}.ttl#it`;
  const path = iri.split("#")[0] as string;
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const due =
    kind === "medications"
      ? generateDueDoses(
          scheduleFor(iri, input),
          { start: start.getTime(), end: start.getTime() + reminderDays(input.times) * DAY },
          input.timeZone,
        )
      : [];
  const document =
    "create" in condition ? emptyHealthDocument() : (await store.read(path)).document;
  const reference =
    "create" in condition
      ? `${iri}-concept`
      : kind === "medications"
        ? new MedicationStatement(iri, document, DataFactory).medication
        : kind === "conditions"
          ? new Condition(iri, document, DataFactory).code
          : new Immunization(iri, document, DataFactory).vaccine;
  if (!reference) throw new TypeError("This record has no clinical reference to preserve");
  const previous = describe(iri, document);
  // A repeat Health can't follow, and the reminders that go with it, stay as they were stored.
  const kept = input.frequency === "other";
  addRecord(document, {
    iri,
    kind,
    patient: owner,
    name: input.name.trim(),
    reference,
    note: input.note,
    reminders: kept
      ? previous.reminders
      : due.map((dose, index) => ({
          iri: `${iri}-reminder-${index}`,
          at: new Date(dose.scheduledAt),
        })),
  });
  const fields = new RecordFields(iri, document, DataFactory);
  if (kind === "medications" && !kept) {
    const changed = "create" in condition ? undefined : scheduleChange(previous, input, now);
    // One time needs no schedule of its own: the record's own fields say it all.
    const due = input.times.length > 1 ? input.times : [];
    const own = due.map((_, index) => scheduleIri(iri, index));
    const replaced = previous.schedules.filter((part) => !own.includes(part.value));
    for (const part of [...replaced, ...own.map((name) => DataFactory.namedNode(name))]) {
      const time = due[own.indexOf(part.value)];
      const schedule = new ScheduleFields(part, document, DataFactory);
      schedule.clear();
      if (time) {
        const model = new HealthSchedule(part, document, DataFactory).mark();
        model.time = time;
        model.repeat = REPEATS[input.frequency] as NonNullable<HealthSchedule["repeat"]>;
        model.timeZone = input.timeZone;
        fields.parts.add(part);
      } else if (part.value !== scheduleIri(iri)) {
        schedule.types.delete(HEALTH.Schedule);
        fields.parts.delete(part);
      }
    }
    // The first one stays without a time, to say when the schedule changed.
    const firstPart = DataFactory.namedNode(scheduleIri(iri));
    const first = new ScheduleFields(firstPart, document, DataFactory);
    if (changed) {
      first.types.add(HEALTH.Schedule);
      first.modified = changed;
      fields.parts.add(firstPart);
    } else if (!due.length && !first.modified) {
      first.types.delete(HEALTH.Schedule);
      fields.parts.delete(firstPart);
    }
  }
  for (const [key, value] of Object.entries({
    text: input.dose,
    startDate: input.date,
    repeatFrequency: kept ? previous.repeat : (REPEATS[input.frequency] as string),
    ...(kept ? {} : { startTime: input.times[0] as string }),
    scheduleTimezone: input.timeZone,
  }))
    fields.setText(key, value);
  // Only a medication ends; the other kinds leave an end date they didn't write alone.
  if (kind === "medications" && (input.endDate || fields.text("endDate")))
    fields.setText("endDate", input.endDate ?? "");
  await store.initialize();
  await store.write(path, document, condition);
  return iri;
}
/** Only a document Health made holds a single record, so only that can be deleted whole. */
export function canDelete(store: Pick<HealthStore, "base">, record: ClinicalRecord): boolean {
  return record.iri === `${store.base}${record.kind}/${record.id}.ttl#it` && record.etag !== null;
}
export async function deleteRecord(store: HealthStore, record: ClinicalRecord): Promise<void> {
  if (!canDelete(store, record)) throw new TypeError("This record can't be deleted here");
  await store.remove(record.iri.split("#")[0] as string, record.etag as string);
}
/** Whether Health can work out when a medication is due; another app may store a bad date or zone. */
export function followsSchedule(record: ClinicalRecord): boolean {
  if (!record.date || record.frequency === "none" || record.frequency === "other") return true;
  try {
    const start = Date.parse(`${record.date}T00:00:00Z`);
    generateDueDoses(scheduleFor(record.iri, record), { start, end: start + DAY }, record.timeZone);
    return true;
  } catch {
    return false;
  }
}
/**
 * Recur from the schedule, so reminders remain correct beyond the saved 90-day horizon. Null when
 * nothing is due, or when `followsSchedule` says the schedule can't be worked out.
 */
export function nextDose(record: ClinicalRecord, now: Date): Date | null {
  if (!record.date) return record.reminders.find((at) => at >= now) ?? null;
  // The start day begins at most 14 hours before midnight UTC, wherever the reader is.
  const start = Math.max(
    Math.floor(now.getTime() / 1000) * 1000,
    Date.parse(`${record.date}T00:00:00Z`) - 14 * 3_600_000,
  );
  try {
    const dose = generateDueDoses(
      scheduleFor(record.iri, record),
      { start, end: start + 9 * DAY },
      record.timeZone,
    )[0];
    return dose ? new Date(dose.scheduledAt) : null;
  } catch {
    return null;
  }
}
