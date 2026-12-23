// AUTHORED-BY Claude Opus 5.6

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
  emptyHealthDocument,
  type HealthDocument,
  HealthIoError,
  MedicationStatement,
  monthKey,
  monthKeys,
  type Precondition,
  putDose,
  type Range,
} from "../model";
import { type HealthStore, readShard } from "./metrics";
import { type ClinicalRecord, scheduleFor } from "./records";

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
const ATTEMPTS = 4;
/**
 * One month's document, changed by re-reading it whenever somebody else wrote it first, so a dose
 * logged on another device at the same moment is kept rather than overwritten.
 */
async function change(
  store: HealthStore,
  path: string,
  edit: (document: HealthDocument) => boolean,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const found = await readShard(store, path);
    let condition: Precondition = { create: true };
    if (found) {
      if (!found.etag) throw new TypeError("A strong ETag is required");
      condition = { etag: found.etag };
    }
    const document = found?.document ?? emptyHealthDocument();
    if (!edit(document)) return;
    await store.initialize();
    if (!found) await store.ensureFolder("doses/");
    try {
      await store.write(path, document, condition);
      return;
    } catch (error) {
      const raced = error instanceof HealthIoError && error.status === 412;
      if (!raced || attempt === ATTEMPTS) throw error;
    }
  }
}
export interface DoseLogInput {
  /** Kept for a retry, so a lost response never logs the same dose twice. */
  id: string;
  statement: string;
  medication?: string | undefined;
  outcome: DoseOutcome;
  scheduledAt: Date | null;
  at: Date;
}
export function doseIri(store: Pick<HealthStore, "base">, input: DoseLogInput): string {
  return `${store.base}${pathOf(input)}#${input.id}`;
}
const sameDose = (dose: DoseRecord, input: Pick<DoseRecord, "statement" | "scheduledAt">) =>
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
export async function removeDose(store: HealthStore, dose: DoseRecord): Promise<void> {
  await change(store, dose.iri.split("#")[0] as string, (document) => dropDose(document, dose.iri));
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
const second = (at: Date) => Math.floor(at.getTime() / 1000) * 1000;
function dueTimes(record: ClinicalRecord, start: Date, end: Date): Date[] {
  if (!record.date) return record.reminders.filter((at) => at >= start && at < end);
  try {
    return generateDueDoses(
      scheduleFor(record.iri, record),
      { start: second(start), end: second(end) },
      record.timeZone,
    ).map((dose) => new Date(dose.scheduledAt));
  } catch {
    // A record another app wrote with a zone or date the scheduler can't use has no due times.
    return [];
  }
}
/**
 * The doses due in [start, end) and what became of each. A dose logged before its time of day was
 * changed still counts for that day.
 */
export function scheduledDoses(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
): ScheduledDose[] {
  const own = logged.filter((dose) => dose.statement === record.iri);
  const due = dueTimes(record, start, end);
  const exact = new Map(own.map((dose) => [dose.scheduledAt?.getTime(), dose]));
  const times = new Set(due.map((at) => at.getTime()));
  const moved = record.date
    ? own.filter((dose) => dose.scheduledAt && !times.has(dose.scheduledAt.getTime()))
    : [];
  const dayIn = (at: Date) => instantToWallClock(second(at), record.timeZone).wallTime.slice(0, 10);
  const today = shift(now, 0);
  return due.map((scheduledAt) => {
    const index = moved.findIndex((dose) => dayIn(dose.scheduledAt as Date) === dayIn(scheduledAt));
    const dose =
      exact.get(scheduledAt.getTime()) ??
      (index === -1 ? null : (moved.splice(index, 1)[0] as DoseRecord));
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
/** Every scheduled dose of the reader's day, in the order they fall due. */
export function dosesToday(
  records: readonly ClinicalRecord[],
  logged: readonly DoseRecord[],
  now: Date,
): ScheduledDose[] {
  return records
    .flatMap((record) => scheduledDoses(record, logged, shift(now, 0), shift(now, 1), now))
    .sort(
      (a, b) =>
        a.scheduledAt.getTime() - b.scheduledAt.getTime() ||
        a.record.name.localeCompare(b.record.name),
    );
}
export interface Adherence {
  taken: number;
  skipped: number;
  /** Doses that were due; one still open today isn't counted against anybody. */
  expected: number;
}
/**
 * How many of the last `days` days' doses were taken. Counting starts on the first day a dose was
 * logged, so days before somebody began keeping track are never shown as missed.
 */
export function adherence(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  now: Date,
  days = 7,
): Adherence | null {
  const first = logged
    .filter((dose) => dose.statement === record.iri)
    .map((dose) => (dose.scheduledAt ?? dose.at).getTime());
  if (!first.length) return null;
  const tracked = shift(new Date(Math.min(...first)), 0);
  const closed = (start: Date, end: Date) =>
    scheduledDoses(record, logged, tracked > start ? tracked : start, end, now);
  const today = closed(shift(now, 0), shift(now, 1));
  // While today still has a dose to come, the last `days` finished days are counted instead.
  const open = today.some(({ state }) => state === "due" || state === "later");
  const counted = [
    ...closed(shift(now, open ? -days : 1 - days), shift(now, 0)),
    ...(open ? [] : today),
  ];
  if (!counted.length) return null;
  return {
    taken: counted.filter(({ state }) => state === "taken").length,
    skipped: counted.filter(({ state }) => state === "skipped").length,
    expected: counted.length,
  };
}
/** Doses taken as needed, newest first. */
export function asNeededDoses(record: ClinicalRecord, logged: readonly DoseRecord[]) {
  return logged
    .filter((dose) => dose.statement === record.iri && dose.scheduledAt === null)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}
export const isCurrent = (record: ClinicalRecord, now: Date) =>
  !record.endDate || record.endDate >= diaryDay(now);
