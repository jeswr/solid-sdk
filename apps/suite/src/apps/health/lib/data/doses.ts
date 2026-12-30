// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { instantToWallClock } from "../../../calendar/lib/tz";
import { diaryDay, shift } from "../diary-time";
import { generateDueDoses } from "../medication";
import {
  type DoseOutcome,
  type DoseRecord,
  doses,
  dropDose,
  type HealthDocument,
  HealthIoError,
  MedicationStatement,
  monthKey,
  monthKeys,
  putDose,
  type Range,
  type Regimen,
} from "../model";
import { changeShard, type HealthStore, readShard, type WriteChecks } from "./metrics";
import {
  type ClinicalRecord,
  canDelete,
  deleteRecord,
  followsSchedule,
  isRecordDate,
  scheduleFor,
} from "./records";

export type { DoseOutcome, DoseRecord } from "../model";
/** How far back the medication pages look. */
export const DOSE_DAYS = 60;
export const doseRange = (now: Date): Range => ({
  start: shift(now, 1 - DOSE_DAYS),
  end: shift(now, 1),
});
/** A dose is kept in the month it was due, or was taken when it had no due time. */
const pathOf = (dose: Pick<DoseRecord, "scheduledAt" | "at">) =>
  `doses/${monthKey(dose.scheduledAt ?? dose.at)}.ttl`;

export async function loadDoses(store: HealthStore, range: Range): Promise<DoseRecord[]> {
  const months = await mapConcurrent(monthKeys(range), async (key) => {
    const shard = await readShard(store, `doses/${key}.ttl`);
    return shard ? doses(shard.document) : [];
  });
  return months.flat().filter((dose) => {
    const at = dose.scheduledAt ?? dose.at;
    return at >= range.start && at < range.end;
  });
}
const change = (
  store: HealthStore,
  path: string,
  edit: (document: HealthDocument) => boolean,
): Promise<void> => changeShard(store, path, edit, { folder: "doses/" });
export interface DoseLogInput {
  /** Kept for a retry, so a lost response never logs the same dose twice. */
  id: string;
  statement: string;
  regimen?: Regimen;
  medication?: string | undefined;
  outcome: DoseOutcome;
  scheduledAt: Date | null;
  at: Date;
}
export function doseIri(store: Pick<HealthStore, "base">, input: DoseLogInput): string {
  return `${store.base}${pathOf(input)}#${input.id}`;
}
/** A statement can change between the last read and the write to the dose month.
 * Save the amount with the answer, so a later read can tell. */
export const regimenOf = (record: ClinicalRecord): Regimen => ({
  name: record.name,
  directions: record.dose.trim(),
});
/** Whether another amount was taken than the medicine says now. Such a dose still answers its
 * time, since showing it as due could have somebody take it twice, and is listed for review. */
export const otherAmount = (record: ClinicalRecord, dose: DoseRecord) =>
  dose.statement === record.iri &&
  dose.regimen !== undefined &&
  dose.regimen.directions !== record.dose.trim();

const answersFor = (record: ClinicalRecord, logged: readonly DoseRecord[]) =>
  logged.filter((dose) => dose.statement === record.iri);

export const sameDose = (dose: DoseRecord, input: Pick<DoseRecord, "statement" | "scheduledAt">) =>
  dose.statement === input.statement &&
  input.scheduledAt !== null &&
  dose.scheduledAt?.getTime() === input.scheduledAt.getTime();
/** Saves several doses of one month in one write. */
export async function logDoses(
  store: HealthStore,
  owner: string,
  inputs: readonly DoseLogInput[],
): Promise<void> {
  const months = new Map<string, DoseLogInput[]>();
  for (const input of inputs) {
    const path = pathOf(input);
    months.set(path, [...(months.get(path) ?? []), input]);
  }
  for (const [path, group] of months)
    await change(store, path, (document) => {
      const known = doses(document);
      let changed = false;
      for (const input of group) {
        // One outcome per due dose, whichever device recorded it: the latest tap wins.
        const existing = known.find((dose) => sameDose(dose, input));
        const iri = existing?.iri ?? doseIri(store, input);
        const same = existing ?? known.find((dose) => dose.iri === iri);
        if (same && same.outcome === input.outcome) continue;
        putDose(document, { ...input, iri, patient: owner });
        changed = true;
      }
      return changed;
    });
}
export const sameAnswer = (a: DoseRecord, b: DoseRecord) =>
  a.statement === b.statement &&
  (!a.regimen || !b.regimen || a.regimen.directions === b.regimen.directions) &&
  a.outcome === b.outcome &&
  a.at.getTime() === b.at.getTime() &&
  a.scheduledAt?.getTime() === b.scheduledAt?.getTime();

export async function removeDose(
  store: HealthStore,
  dose: DoseRecord,
  queued?: WriteChecks & { requireMatch?: boolean },
): Promise<void> {
  await changeShard(
    store,
    dose.iri.split("#")[0] as string,
    (document) => {
      // Only an online tap can be saved under an existing address. The offline
      // sender always creates its own ID. Check the answer on every attempt.
      const match = doses(document).find(
        (other) => other.iri === dose.iri || (!queued && sameDose(other, dose)),
      );
      if (!match && !queued?.requireMatch) return false;
      if (!match || !sameAnswer(match, dose)) throw new HealthIoError(412, "undo dose");
      return dropDose(document, match.iri);
    },
    { folder: "doses/", ...queued },
  );
}
/**
 * Deletes a record and, for a medication, every dose logged for it. The doses go first, so a
 * failure part of the way leaves the medication in the list to try again; nothing is touched when
 * the record changed since it was opened.
 */
export async function deleteForGood(store: HealthStore, record: ClinicalRecord): Promise<void> {
  if (record.kind === "medications" && canDelete(store, record)) {
    const stored = await readShard(store, record.iri.split("#")[0] as string);
    if (stored && stored.etag !== record.etag) throw new HealthIoError(412, "delete");
    const months = (await store.listing("doses/")).filter((url) => /\/\d{4}-\d\d\.ttl$/.test(url));
    for (const path of months)
      await change(store, path, (document) => {
        const own = doses(document).filter((dose) => dose.statement === record.iri);
        for (const dose of own) dropDose(document, dose.iri);
        return own.length > 0;
      });
  }
  await deleteRecord(store, record);
}
/** The product a medication record names, so a logged dose names the same one. */
export async function medicationOf(store: HealthStore, record: ClinicalRecord) {
  const { document } = await store.read(record.iri.split("#")[0] as string);
  return new MedicationStatement(record.iri, document, DataFactory).medication;
}

export type DoseState = "taken" | "skipped" | "due" | "later" | "missed";
export interface ScheduledDose {
  record: ClinicalRecord;
  scheduledAt: Date;
  dose: DoseRecord | null;
  state: DoseState;
}
/** How far a time can be moved and still be the same dose, when the schedule changed as well. */
const CLOSE = 2 * 3_600_000;
const second = (at: Date) => Math.floor(at.getTime() / 1000) * 1000;
function dueTimes(
  record: ClinicalRecord,
  start: Date,
  end: Date,
  scope: "window" | "schedule-days",
): Date[] {
  if (!record.date) return record.reminders.filter((at) => at >= start && at < end);
  try {
    return generateDueDoses(
      scheduleFor(record.iri, record),
      { start: second(start), end: second(end) },
      record.timeZone,
      scope,
    ).map((dose) => new Date(dose.scheduledAt));
  } catch {
    // Only a record another app wrote with a zone or date nobody can follow gets here. Its screens
    // say so (`followsSchedule`); the other medications are unaffected.
    return [];
  }
}
/**
 * The doses due in [start, end) and what became of each. A dose logged before its time of day was
 * moved still counts for that day, for whichever unanswered time is closest. Once the schedule
 * itself changed, a dose logged before that answers only a time close to its own that had passed by
 * then. With the morning dose taken and its time removed, the evening one is still to come.
 * An archived version supplies earlier slots. For a legacy change without one, only the logged
 * doses are known for those days.
 */
export function scheduledDoses(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
  bounded = false,
): ScheduledDose[] {
  if (record.past?.length) {
    let from = start;
    const result: ScheduledDose[] = [];
    for (const version of record.past) {
      if (version.until > from) {
        const past = { ...record, ...version, past: undefined, scheduleChanged: undefined };
        result.push(
          ...scheduledDoses(past, logged, from, version.until < end ? version.until : end, now),
        );
        from = version.until;
      }
      if (from >= end) return result;
    }
    // The archived version ends at midnight. A midday edit must not hide that morning
    // when we look back tomorrow. Keep the edit instant for matching moved answers.
    return result.concat(
      scheduledDoses({ ...record, past: undefined }, logged, from, end, now, true),
    );
  }
  const own = answersFor(record, logged);
  const exact = new Map(own.map((dose) => [dose.scheduledAt?.getTime(), dose]));
  const today = shift(now, 0);
  const since = record.scheduleChanged;
  // A reader's midnight can split a day of the prescription. Match every slot on
  // that day first, or a morning log outside the window can answer the evening too.
  const due = dueTimes(record, start, end, "schedule-days").filter(
    (at) => bounded || !since || at >= since || at >= today || exact.has(at.getTime()),
  );
  const times = new Set(due.map((at) => at.getTime()));
  const moved = record.date
    ? own.filter((dose) => dose.scheduledAt && !times.has(dose.scheduledAt.getTime()))
    : [];
  const dayIn = (at: Date) => instantToWallClock(second(at), record.timeZone).wallTime.slice(0, 10);
  const open = due.filter((at) => !exact.has(at.getTime()));
  const answers = new Map<number, DoseRecord>();
  const used = new Set<DoseRecord>();
  const days = moved.length ? open.map((at) => ({ at: at.getTime(), day: dayIn(at) })) : [];
  const pairs = (days.length ? moved : [])
    .flatMap((dose) => {
      const was = dose.scheduledAt as Date;
      const day = dayIn(was);
      return days
        .filter((entry) => entry.day === day)
        .map(({ at }) => ({ at, dose, apart: Math.abs(at - was.getTime()) }))
        .filter(
          ({ at, apart }) =>
            !since || dose.at >= since || (apart <= CLOSE && at <= since.getTime()),
        );
    })
    .sort((a, b) => a.apart - b.apart);
  for (const { at, dose } of pairs)
    if (!answers.has(at) && !used.has(dose)) {
      answers.set(at, dose);
      used.add(dose);
    }
  return due
    .filter((at) => at >= start && at < end)
    .map((scheduledAt) => {
      const at = scheduledAt.getTime();
      const dose = exact.get(at) ?? answers.get(at) ?? null;
      const state = dose
        ? dose.outcome
        : scheduledAt > now
          ? "later"
          : scheduledAt < today
            ? "missed"
            : "due";
      return { record, scheduledAt, dose, state };
    });
}
/**
 * What a medication's page lists: every dose that was due, and every other scheduled dose that was
 * logged, whatever the schedule says now, so that each can be seen and undone. Oldest first.
 */
export function doseHistory(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
): ScheduledDose[] {
  const due = scheduledDoses(record, logged, start, end, now);
  const shown = new Set(due.map(({ dose }) => dose?.iri));
  const others = answersFor(record, logged).flatMap((dose): ScheduledDose[] => {
    const { scheduledAt, outcome: state } = dose;
    return scheduledAt && scheduledAt >= start && scheduledAt < end && !shown.has(dose.iri)
      ? [{ record, scheduledAt, dose, state }]
      : [];
  });
  return [...due, ...others].sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
}
function inOrder(
  records: readonly ClinicalRecord[],
  logged: readonly DoseRecord[],
  now: Date,
  start: Date,
): ScheduledDose[] {
  const end = shift(now, 1);
  return records
    .flatMap((record) => scheduledDoses(record, logged, start, end, now))
    .sort(
      (a, b) =>
        a.scheduledAt.getTime() - b.scheduledAt.getTime() ||
        a.record.name.localeCompare(b.record.name),
    );
}
/** Every scheduled dose of the reader's day, in the order they fall due. */
export function dosesToday(
  records: readonly ClinicalRecord[],
  logged: readonly DoseRecord[],
  now: Date,
): ScheduledDose[] {
  return inOrder(records, logged, now, shift(now, 0));
}
/** At midnight, keep unanswered doses from yesterday for up to 24 hours. The row just
 * answered can stay in place as an Undo button until the person leaves the summary. */
export function summaryDoses(
  records: readonly ClinicalRecord[],
  logged: readonly DoseRecord[],
  now: Date,
  receipt?: { statement: string; time: number },
): ScheduledDose[] {
  const today = shift(now, 0);
  const cutoff = now.getTime() - 86_400_000;
  return inOrder(records, logged, now, shift(now, -1)).filter(
    ({ record, scheduledAt, dose }) =>
      scheduledAt >= today ||
      (scheduledAt.getTime() > cutoff &&
        (!dose || (receipt?.statement === record.iri && receipt.time === scheduledAt.getTime()))),
  );
}
export interface Adherence {
  taken: number;
  skipped: number;
  /** Doses that were due; one still open today isn't counted against anybody. */
  expected: number;
  /** The day counting began, when a changed schedule made that later than the days asked for. */
  since?: Date | undefined;
}
/**
 * How many of the last `days` days' doses were taken. Counting starts on the first day a dose was
 * logged. A legacy schedule change with no earlier version starts a new count.
 */
export function adherence(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  now: Date,
  days = 7,
): Adherence | null {
  const first = answersFor(record, logged).map((dose) => (dose.scheduledAt ?? dose.at).getTime());
  if (!first.length) return null;
  const began = shift(new Date(Math.min(...first)), 0);
  const changed = !record.past && record.scheduleChanged ? shift(record.scheduleChanged, 0) : began;
  const tracked = changed > began ? changed : began;
  const closed = (start: Date, end: Date) =>
    scheduledDoses(record, logged, tracked > start ? tracked : start, end, now);
  const today = closed(shift(now, 0), shift(now, 1));
  // While today still has a dose to come, the last `days` finished days are counted instead.
  const open = today.some(({ state }) => state === "due" || state === "later");
  const from = shift(now, open ? -days : 1 - days);
  const counted = [...closed(from, shift(now, 0)), ...(open ? [] : today)];
  if (!counted.length) return null;
  return {
    taken: counted.filter(({ state }) => state === "taken").length,
    skipped: counted.filter(({ state }) => state === "skipped").length,
    expected: counted.length,
    ...(changed > began && changed > from ? { since: changed } : {}),
  };
}
/** Doses taken as needed, newest first. */
export function asNeededDoses(record: ClinicalRecord, logged: readonly DoseRecord[]) {
  return answersFor(record, logged)
    .filter((dose) => dose.scheduledAt === null)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}
/** The day `at` falls on in a medication's schedule, which counts days in its own time zone. */
export function scheduleDay(record: ClinicalRecord, at: Date): string {
  if (record.frequency === "none" || record.frequency === "other") return diaryDay(at);
  try {
    return instantToWallClock(second(at), record.timeZone).wallTime.slice(0, 10);
  } catch {
    return diaryDay(at);
  }
}
export const isCurrent = (record: ClinicalRecord, now: Date) =>
  !record.endDate || record.endDate >= scheduleDay(record, now);
/**
 * The end date that stops a medication after the reader's today: the schedule's day of the last
 * dose due today. Null when it can't be saved with one, because it hasn't begun, or because
 * another app stored it without a start date or with one that can't be followed.
 */
export function stopDay(record: ClinicalRecord, now: Date): string | null {
  if (!isRecordDate(record.date) || !followsSchedule(record)) return null;
  const today = shift(now, 0);
  const day = scheduleDay(record, dueTimes(record, today, shift(now, 1), "window").at(-1) ?? today);
  return day >= record.date ? day : null;
}
