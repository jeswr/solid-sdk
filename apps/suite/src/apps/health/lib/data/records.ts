// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { HEALTH, HealthSchedule, type ParsedSchedule, parseSchedules } from "@jeswr/solid-health";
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
import { generateDueDoses, MAX_DOSES } from "../medication";
import { type CalendarRule, readRule, ruleLabel, ruleText } from "../medication/calendar-rule";
import { DoseConversions, effectiveStart, wallAt } from "../medication/schedule";
import {
  addRecord,
  Condition,
  type DoseRecord,
  emptyHealthDocument,
  HealthClass,
  type HealthDocument,
  HealthIoError,
  Immunization,
  MedicationStatement,
  type Precondition,
  RecordDetails,
  type RecordKind,
  Reminder,
} from "../model";
import { type HealthStore, readShard } from "./metrics";
import { matchedTimes, scheduleFor } from "./prescription";

export { scheduleFor };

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
  has(key: "supersededAt" | "doseRule"): boolean {
    return (
      SetFrom.subjectPredicate(
        this,
        `https://jeswr.org/ns/profiles/health#${key}`,
        TermAs.term,
        TermFrom.itself,
      ).size > 0
    );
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
export interface PastSchedule extends CalendarRule {
  date: string;
  endDate?: string | undefined;
  timeZone: string;
  times: string[];
  until: Date;
  scheduleChanged?: Date | undefined;
}
export interface ClinicalRecord extends CalendarRule {
  past?: PastSchedule[] | undefined;
  id: string;
  iri: string;
  etag: string | null;
  kind: ClinicalKind;
  name: string;
  note: string;
  dose: string;
  date: string;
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
/** The treatment may predate its current directions. Only an unchanged
 * rule with a corrected end may extend back across a version boundary. */
export function currentScheduleStart(record: ClinicalRecord) {
  try {
    const from = record.past?.findLast(
      (version) =>
        version.date !== record.date ||
        version.frequency !== record.frequency ||
        version.timeZone !== record.timeZone ||
        ruleText(version) !== ruleText(record) ||
        version.times.join() !== record.times.join() ||
        (version.endDate &&
          version.endDate !== record.endDate &&
          version.endDate <
            wallAt(Math.floor((+version.until - 1) / 1000) * 1000, version.timeZone).slice(0, 10)),
    )?.until;
    if (!from && !record.scheduleChanged) return record.date;
    return effectiveStart(
      scheduleFor(record.iri, record),
      record.timeZone,
      Math.max(from?.getTime() ?? -Infinity, record.scheduleChanged?.getTime() ?? -Infinity),
    );
  } catch {
    return undefined;
  }
}

export function schedule(
  record: CalendarRule & Pick<ClinicalRecord, "times" | "timeZone" | "repeat">,
  weekday?: string,
) {
  const zone = record.timeZone.trim();
  const times = new Intl.ListFormat("en-GB").format(record.times);
  const at = zone ? `${times} (${zone})` : times;
  if (ruleText(record)) return `${ruleLabel(record)} at ${at}`;
  if (record.frequency === "daily") return `Daily at ${at}`;
  if (record.frequency === "weekly")
    return weekday ? `Every ${weekday} at ${at}` : `Weekly at ${at}`;
  if (record.frequency === "other" && (!record.repeat || record.repeat === "Text only"))
    return "Schedule in words only";
  if (record.frequency === "other") return `Repeats as recorded elsewhere (${record.repeat})`;
  return "As needed";
}

export type RecordDraft = CalendarRule & {
  /** A restored plan with just part of the first day in effect. */
  firstDoseAt?: Date;
} & Pick<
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
const FREQUENCIES = { P1D: "daily", P1W: "weekly" } as const;
const legacyRepeat = (rule: CalendarRule) =>
  rule.frequency === "daily" ? "P1D" : rule.frequency === "weekly" ? "P1W" : undefined;
const repeatText = (rule: CalendarRule) =>
  legacyRepeat(rule) ?? (ruleText(rule) ? `RRULE:${ruleText(rule)}` : "");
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
  previous: CalendarRule & Pick<ClinicalRecord, "frequency" | "date" | "times" | "scheduleChanged">,
  next: CalendarRule & Pick<ClinicalRecord, "frequency" | "date" | "times">,
  now: Date,
): Date | undefined {
  const same =
    previous.frequency === next.frequency &&
    ruleText(previous) === ruleText(next) &&
    previous.times.length === next.times.length &&
    // A weekly medication falls on the weekday it started.
    ((!ruleText(next) && next.frequency !== "weekly") || previous.date === next.date);
  return same ? previous.scheduleChanged : now;
}
const onDate = (date?: Date) => date?.toISOString().slice(0, 10);
interface LinkedTime {
  part: Term;
  fields: ScheduleFields;
  slot: ParsedSchedule | undefined;
}

/** The link and cutoff identify history even when another writer chose different fragment names. */
function previousTimes(links: LinkedTime[]) {
  const groups = new Map<number, PastSchedule>();
  for (const { slot } of links) {
    if (!slot?.supersededAt || !slot.firstDay || !slot.timeZone) return undefined;
    const until = slot.supersededAt;
    const rule = slot.doseRule
      ? readRule(slot.doseRule)
      : { frequency: frequencyOf(slot.repeat ?? "") };
    const date = onDate(slot.firstDay) as string;
    const endDate = onDate(slot.lastDay);
    const version: PastSchedule = groups.get(+until) ?? {
      ...rule,
      date,
      endDate,
      times: [],
      timeZone: slot.timeZone,
      until,
      scheduleChanged: slot.modified,
    };
    if (
      rule.frequency === "other" ||
      version.frequency !== rule.frequency ||
      ruleText(version) !== ruleText(rule) ||
      version.date !== date ||
      version.endDate !== endDate ||
      version.timeZone !== slot.timeZone ||
      version.scheduleChanged?.getTime() !== slot.modified?.getTime()
    )
      return undefined;
    if (slot.time && !version.times.includes(slot.time)) version.times.push(slot.time);
    groups.set(+until, version);
  }
  return [...groups.values()]
    .sort((a, b) => +a.until - +b.until)
    .map((version) => ({ ...version, times: version.times.sort() }));
}

function describe(iri: string, document: HealthDocument) {
  const fields = new RecordFields(iri, document, DataFactory);
  const repeat = fields.text("repeatFrequency") ?? "";
  const parts = [...fields.parts];
  const model = new Map(
    parts.length ? parseSchedules(document).map((slot) => [slot.id, slot]) : [],
  );
  const links = parts
    .filter((part) => part.termType !== "Literal")
    .map((part) => ({
      part,
      fields: new ScheduleFields(part, document, DataFactory),
      slot: model.get(part.value),
    }))
    .filter((schedule) => schedule.fields.types.has(HEALTH.Schedule));
  const archived = links.filter((link) => link.fields.has("supersededAt"));
  const past = previousTimes(archived);
  const schedules = links.filter((link) => !archived.includes(link));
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
    read.map(({ fields, slot }) => {
      const row = repeating(fields);
      // An older client changing a calendar to daily or weekly overwrites the
      // explicit repeat on the parent and parts but leaves the old rule behind.
      if (slot?.doseRule) row.repeatFrequency = `RRULE:${slot.doseRule}`;
      return row;
    }),
  );
  const calendar = repeat.startsWith("RRULE:");
  const timed = read.filter(({ fields }) => fields.text("startTime") !== undefined);
  const date = fields.text("startDate") || (followed && onDate(timed[0]?.slot?.firstDay)) || "";
  const endDate = fields.text("endDate") || (followed && onDate(timed[0]?.slot?.lastDay)) || "";
  // All linked times of a calendar must agree before any can be offered.
  const conflict =
    (calendar && read.some(({ fields, slot }) => !slot && fields.has("doseRule"))) ||
    (followed &&
      timed.some(
        ({ slot }) =>
          (calendar && !slot?.doseRule) ||
          (slot?.firstDay && onDate(slot.firstDay) !== date) ||
          (slot?.lastDay && onDate(slot.lastDay) !== endDate) ||
          onDate(slot?.firstDay) !== onDate(timed[0]?.slot?.firstDay) ||
          onDate(slot?.lastDay) !== onDate(timed[0]?.slot?.lastDay),
      ));
  const rule: CalendarRule =
    mixed || conflict || !past
      ? { frequency: "other" }
      : followed && calendar
        ? readRule(repeat.slice(6))
        : { frequency: frequencyOf(repeat) };
  const primary =
    read.find(({ part }) => part.value === scheduleIri(iri)) ??
    read.find(({ slot }) => slot?.modified);
  const changed = primary?.slot?.modified ?? primary?.fields.modified;
  return {
    fields,
    repeat,
    ...rule,
    past: past ?? [],
    times,
    // What a new schedule replaces. One that another app keeps for something else isn't Health's.
    schedules: (followed ? read : own).map(({ part }) => part),
    archived,
    unresolved: past ? [] : archived.map(({ part }) => part),
    date,
    endDate,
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
  const {
    fields,
    repeat,
    frequency,
    interval,
    weekdays,
    past,
    date,
    endDate,
    times,
    scheduleChanged,
    reminders,
  } = describe(iri, document);
  return {
    id: ((iri.split("#")[0] as string).split("/").at(-1) as string).replace(/\.ttl$/, ""),
    iri,
    etag,
    kind,
    name: fields.name ?? "Unnamed record",
    note: fields.note ?? "",
    dose: fields.text("text") ?? "",
    date,
    endDate,
    frequency,
    ...(weekdays ? { weekdays } : {}),
    ...(interval ? { interval } : {}),
    ...(past.length ? { past } : {}),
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
/**
 * A calendar edit replaces the rest of the prescription day. Earlier versions
 * stop at that midnight, in their own zone. A second edit after travelling can
 * have an earlier midnight, but it cannot insert a version before the last one.
 */
export function scheduleHistory(
  prior: ClinicalRecord,
  input: RecordDraft,
  now: Date,
): PastSchedule[] {
  const history = [...(prior.past ?? [])];
  if (
    input.frequency === "other" ||
    !prior.date ||
    !prior.timeZone ||
    prior.frequency === "other" ||
    !followsSchedule(prior)
  )
    return history;
  if (
    scheduleChange(prior, input, now) !== now &&
    prior.times.join() === input.times.join() &&
    prior.timeZone === input.timeZone &&
    prior.date === input.date &&
    prior.endDate === (input.endDate ?? "")
  )
    return history;
  const day = wallAt(Math.floor(+now / 1000) * 1000, prior.timeZone).slice(0, 10);
  const until = new Date(new DoseConversions(prior.timeZone).dueAt(day, "00:00"));
  // Keep the compact format for a first-day correction to an ordinary
  // daily or weekly plan. A previous trigger is evidence of an earlier day.
  // Travel, restarts and changed anchors also require a boundary.
  const restart =
    prior.endDate && prior.endDate < day && (!input.endDate || input.endDate > prior.endDate);
  const newAnchor =
    prior.frequency === "weekly" && input.frequency === "weekly" && input.date !== prior.date;
  if (
    !history.length &&
    !ruleText(input) &&
    !ruleText(prior) &&
    !restart &&
    !newAnchor &&
    prior.timeZone === input.timeZone &&
    prior.frequency !== "none" &&
    !prior.reminders.some((at) => at < until)
  )
    return history;
  if ((history.at(-1)?.until.getTime() ?? -Infinity) < +until) {
    history.push({
      frequency: prior.frequency,
      interval: prior.interval,
      weekdays: prior.weekdays,
      date: prior.date,
      endDate: prior.endDate || undefined,
      timeZone: prior.timeZone,
      times: prior.frequency === "none" ? [] : prior.times,
      until,
      scheduleChanged: prior.scheduleChanged,
    });
  }
  // A retrospective correction applies to the old periods too. Keep each
  // boundary, including those in a gap, so a restart cannot re-open the gap.
  const end = input.endDate;
  if (!end || end >= day || (prior.endDate && end >= prior.endDate)) return history;
  return history.map((version) => {
    if (version.endDate && version.endDate <= end) return version;
    if (version.date > end)
      return {
        frequency: "none",
        times: [],
        date: end,
        timeZone: version.timeZone,
        until: version.until,
      };
    return { ...version, endDate: end };
  });
}

function saveHistory(
  iri: string,
  document: HealthDocument,
  previous: ReturnType<typeof describe>,
  versions: PastSchedule[],
) {
  for (const version of versions) {
    const old = previous.past.find((entry) => +entry.until === +version.until);
    if (old && old.endDate === version.endDate && old.date === version.date) continue;
    const replaced = previous.archived.filter(
      ({ slot }) => slot?.supersededAt?.getTime() === +version.until,
    );
    if (old && old.date === version.date) {
      for (const { part } of replaced)
        new HealthSchedule(part, document, DataFactory).lastDay = new Date(
          version.endDate as string,
        );
      continue;
    }
    for (const { part } of replaced) previous.fields.parts.delete(part);
    const times = version.times.length ? version.times : [undefined];
    times.forEach((time, index) => {
      const part = DataFactory.namedNode(
        `${iri}-past-${+version.until}-${old ? "gap-" : ""}${index}`,
      );
      Object.assign(new HealthSchedule(part, document, DataFactory).mark(), {
        time,
        timeZone: version.timeZone,
        repeat: legacyRepeat(version),
        doseRule: ruleText(version) || undefined,
        firstDay: new Date(version.date),
        lastDay: version.endDate ? new Date(version.endDate) : undefined,
        modified: version.scheduleChanged,
        supersededAt: version.until,
      });
      previous.fields.parts.add(part);
    });
  }
}
/** Use prescription midnights, including changes of UTC offset. For a
 * sparse or future course also store its next full day beyond the window. */
function reminderTimes(record: ClinicalRecord, now: Date) {
  const today = wallAt(Math.floor(+now / 1000) * 1000, record.timeZone).slice(0, 10);
  const midnight = new DoseConversions(record.timeZone);
  const day = (date: string, days: number) =>
    new Date(
      midnight.dueAt(new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10), "00:00"),
    );
  const start = day(today, 0);
  const end = day(today, reminderDays(record.times));
  const within = (first: Date, last: Date) =>
    matchedTimes(record, [], first, last, now)
      .map((slot) => slot.scheduledAt)
      .filter((at) => at >= first && at < last);
  const times = within(start, end);
  if (!times.some((at) => at >= now)) {
    const next = nextDose(record, end);
    if (next) times.push(...within(next, day(wallAt(+next, record.timeZone).slice(0, 10), 1)));
  }
  return times;
}

/** A shorter course must retire obsolete trigger times as well as their
 * links. Touch only Health's numbered reminders, never a shared reminder. */
function replaceReminders(document: HealthDocument, iri: string, times: Date[]) {
  const prefix = `${iri}-reminder-`;
  const shared = new Set<string>();
  for (const { subject, object } of document.match(
    undefined,
    DataFactory.namedNode(`${NS.SCHEDULING}hasReminder`),
  ))
    if (subject.value !== iri) shared.add(object.value);
  let index = 0;
  const next = times.map((at) => {
    while (shared.has(`${prefix}${index}`)) index++;
    return { iri: `${prefix}${index++}`, at };
  });
  const keep = new Set(next.map((row) => row.iri));
  const type = `${NS.SCHEDULING}Reminder`;
  for (const { subject } of document.match(
    undefined,
    DataFactory.namedNode(`${NS.RDF}type`),
    DataFactory.namedNode(type),
  )) {
    const id = subject.value;
    if (
      !id.startsWith(prefix) ||
      !/^\d+$/.test(id.slice(prefix.length)) ||
      keep.has(id) ||
      shared.has(id)
    )
      continue;
    const reminder = new Reminder(id, document, DataFactory);
    reminder.at = undefined;
    reminder.types.delete(type);
  }
  return next;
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
  if (kind === "medications" && input.frequency !== "other") {
    // Validate the whole draft even when no reminder falls in the window.
    const start = Math.floor(+now / 1000) * 1000;
    generateDueDoses(scheduleFor(iri, input), { start, end: start }, input.timeZone);
  }
  const stored = "create" in condition ? undefined : await store.read(path);
  if ("etag" in condition && stored?.etag !== condition.etag)
    throw new HealthIoError(412, "edit record");
  const document = stored?.document ?? emptyHealthDocument();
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
  const changed = "create" in condition ? undefined : scheduleChange(previous, input, now);
  const history: PastSchedule[] =
    kind === "medications" && !kept && !("create" in condition)
      ? scheduleHistory(clinicalRecord(iri, document, kind), input, now)
      : [];
  // Retain the initial gap using the same representation as a stopped
  // and restarted course. The date still anchors the recurrence.
  if ("create" in condition && input.firstDoseAt) {
    history.push({
      frequency: "none",
      date: input.date,
      timeZone: input.timeZone,
      times: [],
      until: input.firstDoseAt,
    });
  }
  const prescription = {
    ...input,
    id,
    iri,
    kind,
    etag: null,
    reminders: [],
    past: history,
    scheduleChanged: changed,
  };
  addRecord(document, {
    iri,
    kind,
    patient: owner,
    name: input.name.trim(),
    reference,
    note: input.note,
    reminders: kept
      ? previous.reminders
      : kind === "medications"
        ? replaceReminders(document, iri, reminderTimes(prescription, now))
        : [],
  });
  const fields = new RecordFields(iri, document, DataFactory);
  if (kind === "medications" && !kept) {
    const rule = ruleText(input);
    saveHistory(iri, document, previous, history);
    // With archived daily or weekly times an older reader needs a timed
    // primary link, otherwise it can offer a discontinued time again.
    const due =
      rule || input.times.length > 1 || (legacyRepeat(input) && history.length) ? input.times : [];
    const own = due.map((_, index) => scheduleIri(iri, index));
    // Only an explicit choice of a replacement schedule gets here. Leave
    // unreadable historical subjects in the file without using them as times.
    for (const part of previous.unresolved) fields.parts.delete(part);
    const replaced = previous.schedules.filter((part) => !own.includes(part.value));
    for (const part of [...replaced, ...own.map((name) => DataFactory.namedNode(name))]) {
      if (!part.value.startsWith(scheduleIri(iri))) {
        fields.parts.delete(part);
        continue;
      }
      const time = due[own.indexOf(part.value)];
      const schedule = new ScheduleFields(part, document, DataFactory);
      schedule.clear();
      Object.assign(new HealthSchedule(part, document, DataFactory), {
        supersededAt: undefined,
        doseRule: undefined,
        firstDay: undefined,
        lastDay: undefined,
      });
      if (time) {
        const model = new HealthSchedule(part, document, DataFactory).mark();
        model.time = time;
        if (rule)
          Object.assign(model, {
            doseRule: rule,
            firstDay: new Date(input.date),
            lastDay: input.endDate ? new Date(input.endDate) : undefined,
          });
        else model.repeat = legacyRepeat(input) as NonNullable<HealthSchedule["repeat"]>;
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
    repeatFrequency: kept ? previous.repeat || "Text only" : repeatText(input),
    ...(kept ? {} : { startTime: input.times[0] as string }),
    scheduleTimezone: input.timeZone,
  }))
    fields.setText(key, value);
  // Only a medication ends; the other kinds leave an end date they didn't write alone.
  if (kind === "medications" && (input.endDate || fields.text("endDate")))
    fields.setText("endDate", input.endDate ?? "");
  await store.initialize();
  let attempted = false;
  let accepted = false;
  try {
    await store.write(path, document, condition, {
      onAttempt: () => {
        attempted = true;
      },
      onAccepted: () => {
        accepted = true;
      },
    });
  } catch (error) {
    // A disconnected response can hide a completed write. An acknowledged
    // write whose privacy check failed must never be turned into success.
    if (
      kind !== "medications" ||
      !attempted ||
      accepted ||
      (error instanceof HealthIoError && error.status < 500)
    )
      throw error;
    const read = await store.read(path).catch(() => undefined);
    if (
      !read?.etag ||
      read.document.size !== document.size ||
      ![...document].every((quad) => read.document.has(quad))
    )
      throw error;
    await store.confirm(read.url, undefined);
  }
  return iri;
}
/** Only a document Health made holds a single record, so only that can be deleted whole. */
export function canDelete(store: Pick<HealthStore, "base">, record: ClinicalRecord): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(record.id) &&
    record.iri === `${store.base}${record.kind}/${record.id}.ttl#it` &&
    record.etag !== null
  );
}
export class SharedRecordError extends Error {
  constructor() {
    super("Health can't delete a shared record. The file contains other data.");
  }
}
/** A document address alone doesn't establish that the entire file is ours.
 * Only remove the opened record and Health's own numbered slots and reminders. */
export async function deletableRecord(store: HealthStore, record: ClinicalRecord) {
  if (!canDelete(store, record)) throw new TypeError("This record can't be deleted here");
  const stored = await readShard(store, record.iri.split("#")[0] as string);
  if (!stored) return null;
  if (stored.etag !== record.etag) throw new HealthIoError(412, "delete");
  const root = {
    medications: HealthClass.MedicationStatement,
    conditions: HealthClass.Condition,
    immunisations: HealthClass.Immunization,
  }[record.kind];
  const owned = new Map([[record.iri, root as string]]);
  const prefix = `${record.iri}-`;
  const shared = () => new SharedRecordError();
  for (const { subject, predicate, object } of stored.document) {
    if (subject.termType !== "NamedNode") throw shared();
    const id = subject.value;
    if (!owned.has(id)) {
      if (record.kind !== "medications" || !id.startsWith(prefix)) throw shared();
      const suffix = id.slice(prefix.length);
      if (/^reminder-\d+$/.test(suffix)) owned.set(id, `${NS.SCHEDULING}Reminder`);
      else if (/^(?:schedule(?:-\d+)?|past--?\d+-(?:gap-)?\d+)$/.test(suffix))
        owned.set(id, HEALTH.Schedule);
      else throw shared();
    }
    if (predicate.value === `${NS.RDF}type` && object.value !== owned.get(id)) throw shared();
  }
  for (const [id, type] of owned)
    if (!new ScheduleFields(id, stored.document, DataFactory).types.has(type)) throw shared();
  return stored.url;
}
export async function deleteRecord(store: HealthStore, record: ClinicalRecord): Promise<void> {
  const url = await deletableRecord(store, record);
  if (!url) return;
  try {
    await store.remove(url, record.etag as string);
  } catch (error) {
    // A failed response may follow a successful deletion. Only a definite
    // missing document settles it. An unreadable document is inconclusive.
    if ((await readShard(store, url).catch(() => undefined)) !== null) throw error;
  }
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
export function nextDose(
  record: ClinicalRecord,
  now: Date,
  logged: readonly DoseRecord[] = [],
): Date | null {
  const own = logged.filter(
    (dose) =>
      dose.statement === record.iri && dose.scheduledAt && +dose.scheduledAt >= +now - 2 * DAY,
  );
  const available = (at: number) =>
    at >= +now &&
    (!own.length ||
      !matchedTimes(record, own, new Date(at), new Date(at + 1000), now).some(
        (slot) => +slot.scheduledAt === at && slot.dose,
      ));
  if (!record.date) return record.reminders.find((at) => available(+at)) ?? null;
  const begins = record.past?.at(-1)?.until;
  return upcoming(record, begins && begins > now ? begins : now, 1, available)[0] ?? null;
}

/** First dose on each upcoming date in the prescription zone. Work in bounded windows. */
export function upcoming(
  record: RecordDraft,
  now: Date,
  count = 3,
  available?: (at: number) => boolean,
): Date[] {
  const found = new Map<string, Date>();
  let start = Math.max(Math.floor(+now / 1000) * 1000, Date.parse(record.date) - 14 * 3600000);
  const limit = Math.min(
    Date.parse("2099-12-31T23:59:59Z"),
    Date.parse(record.endDate || "2099-12-31") + 2 * DAY,
  );
  try {
    const plan = scheduleFor("preview", record);
    if (plan.kind === "as-needed") return [];
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: record.timeZone });
    while (start < limit && found.size < count) {
      const span =
        plan.kind === "interval"
          ? Math.min(365, plan.everyDays * count + 2)
          : plan.kind === "month-date"
            ? 200
            : plan.kind === "daily"
              ? 5
              : 24;
      const end = Math.min(limit, start + span * DAY);
      for (const { scheduledAt } of generateDueDoses(plan, { start, end }, record.timeZone)) {
        if (available && !available(scheduledAt)) continue;
        const day = format.format(scheduledAt);
        if (!found.has(day)) found.set(day, new Date(scheduledAt));
        if (found.size === count) break;
      }
      start = end;
    }
  } catch {
    return [];
  }
  return [...found.values()];
}
