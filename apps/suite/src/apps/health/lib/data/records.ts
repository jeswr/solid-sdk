// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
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
import { generateDueDoses, type MedicationSchedule } from "../medication";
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
  get parts(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.DCT}hasPart`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
/**
 * The schedule as a resource of its own (schema:Schedule), a part of the medication record, whose
 * dcterms:modified is when the days doses fall on last changed.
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
  get modified(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}modified`, LiteralAs.date);
  }
  set modified(value: Date | undefined) {
    OptionalAs.object(this, `${NS.DCT}modified`, value, LiteralFrom.dateTime);
  }
}
const scheduleIri = (iri: string) => `${iri}-schedule`;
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
  time: string;
  timeZone: string;
  /** The last day of a medication that has a known end; empty while it goes on. */
  endDate?: string | undefined;
  /** When the days this medication is due on last changed; absent if they never did. */
  scheduleChanged?: Date | undefined;
  reminders: Date[];
}
export type RecordDraft = Pick<
  ClinicalRecord,
  "name" | "note" | "dose" | "date" | "endDate" | "frequency" | "time" | "timeZone"
>;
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
    return { ...base, kind: "interval", everyDays: 7, times: [input.time] };
  return { ...base, kind: "daily", times: [input.time] };
}
const FREQUENCIES = { P1D: "daily", P1W: "weekly" } as const;
const frequencyOf = (repeat: string): ClinicalRecord["frequency"] =>
  Object.hasOwn(FREQUENCIES, repeat)
    ? FREQUENCIES[repeat as keyof typeof FREQUENCIES]
    : repeat
      ? "other"
      : "none";
/** When the schedule last changed, once `next` replaces `previous`. A new time of day isn't one. */
export function scheduleChange(
  previous: Pick<ClinicalRecord, "frequency" | "date" | "scheduleChanged">,
  next: Pick<ClinicalRecord, "frequency" | "date">,
  now: Date,
): Date | undefined {
  const same =
    previous.frequency === next.frequency &&
    // A weekly medication falls on the weekday it started.
    (next.frequency !== "weekly" || previous.date === next.date);
  return same ? previous.scheduleChanged : now;
}
function describe(iri: string, document: HealthDocument) {
  const fields = new RecordFields(iri, document, DataFactory);
  const repeat = fields.text("repeatFrequency") ?? "";
  const frequency = frequencyOf(repeat);
  const changed = new ScheduleFields(scheduleIri(iri), document, DataFactory).modified;
  return {
    fields,
    repeat,
    frequency,
    date: fields.text("startDate") ?? "",
    scheduleChanged: changed && Number.isFinite(changed.getTime()) ? changed : undefined,
    reminders: [...fields.reminders].flatMap((reminder) => {
      const at = new Reminder(reminder, document, DataFactory).at;
      return at ? [{ iri: reminder, at }] : [];
    }),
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
    const { fields, repeat, frequency, date, scheduleChanged, reminders } = describe(
      entry.value,
      document,
    );
    result.push({
      id: (path.split("/").at(-1) as string).replace(/\.ttl$/, ""),
      iri: entry.value,
      etag,
      kind,
      name: fields.name ?? "Unnamed record",
      note: fields.note ?? "",
      dose: fields.text("text") ?? "",
      date,
      endDate: fields.text("endDate") ?? "",
      frequency,
      ...(frequency === "other" ? { repeat } : {}),
      time: fields.text("startTime") ?? "08:00",
      timeZone: fields.text("scheduleTimezone") ?? "UTC",
      ...(scheduleChanged ? { scheduleChanged } : {}),
      reminders: reminders.map(({ at }) => at),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveRecord(
  store: HealthStore,
  owner: string,
  kind: ClinicalKind,
  id: string,
  input: RecordDraft,
  condition: Precondition,
  now: Date,
  subject?: string,
) {
  if (subject === undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))
    throw new TypeError("Invalid record ID");
  if (!input.name.trim()) throw new TypeError("Enter a name");
  if (!isRecordDate(input.date)) throw new TypeError("Choose a valid date");
  if (input.endDate && (!isRecordDate(input.endDate) || input.endDate < input.date))
    throw new TypeError("Choose an end date on or after the start date");
  const iri = subject ?? `${store.base}${kind}/${id}.ttl#it`;
  const path = iri.split("#")[0] as string;
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const due =
    kind === "medications"
      ? generateDueDoses(
          scheduleFor(iri, input),
          { start: start.getTime(), end: start.getTime() + 90 * 86400000 },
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
  if (kind === "medications" && !("create" in condition)) {
    const changed = scheduleChange(previous, input, now);
    if (changed) {
      const schedule = new ScheduleFields(scheduleIri(iri), document, DataFactory);
      schedule.types.add(`${NS.SCHEMA}Schedule`);
      schedule.modified = changed;
      fields.parts.add(scheduleIri(iri));
    }
  }
  for (const [key, value] of Object.entries({
    text: input.dose,
    startDate: input.date,
    repeatFrequency: { daily: "P1D", weekly: "P1W", none: "", other: previous.repeat }[
      input.frequency
    ],
    startTime: input.time,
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
const DAY = 86_400_000;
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
