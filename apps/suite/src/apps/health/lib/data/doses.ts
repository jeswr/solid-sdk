// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { instantToWallClock } from "../../../calendar/lib/tz";
import { diaryDay, shift } from "../diary-time";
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
  putDose,
  type Regimen,
} from "../model";
import { type CivilRange, localDate, onDates, readerDays } from "./civil-range";
import { changeShard, type HealthStore, readShard, type WriteChecks } from "./metrics";
import { dueTimes, matchedTimes } from "./prescription";
import {
  type ClinicalRecord,
  deletableRecord,
  deleteRecord,
  followsSchedule,
  isRecordDate,
} from "./records";

export type { DoseOutcome, DoseRecord } from "../model";
/** How far back the medication pages look. */
export const DOSE_DAYS = 60;
interface DoseRange extends CivilRange {
  /** Find earlier evidence for counts. A plain dated export stays strictly bounded. */
  trackingFrom?: Date;
}
export const doseRange = (now: Date): DoseRange => ({
  start: shift(now, 1 - DOSE_DAYS),
  end: shift(now, 1),
  trackingFrom: shift(now, -30),
});
/** A dose is kept in the month it was due, or was taken when it had no due time. */
const pathOf = (dose: Pick<DoseRecord, "scheduledAt" | "at">) =>
  `doses/${monthKey(dose.scheduledAt ?? dose.at)}.ttl`;

export async function loadDoses(
  store: HealthStore,
  range: DoseRange,
  medications?: Promise<ClinicalRecord[]>,
): Promise<DoseRecord[]> {
  if (+range.start === +range.end) return [];
  const read = async (key: string) => {
    const shard = await readShard(store, `doses/${key}.ttl`);
    return shard ? doses(shard.document) : [];
  };
  // A moved time can cross a reader midnight and even a month boundary.
  const end = range.trackingFrom ? shift(range.end, 2) : range.end;
  const [months, listing, known] = await Promise.all([
    mapConcurrent(monthKeys({ start: range.start, end }), read),
    range.trackingFrom ? store.listing("doses/") : [],
    medications,
  ]);
  const at = (dose: DoseRecord) => dose.scheduledAt ?? dose.at;
  const result = months
    .flat()
    .filter((dose) => at(dose) >= range.start && at(dose) < end && onDates(range, at(dose)));
  const from = range.trackingFrom;
  if (!from) return result;
  // A month with no 31st, or a long interval, can put the previous log
  // arbitrarily far back. One earlier answer per medicine is sufficient.
  const started = new Set(result.filter((dose) => at(dose) < from).map((dose) => dose.statement));
  const remember = (older: DoseRecord[]) => {
    for (const dose of older.sort((a, b) => +at(b) - +at(a))) {
      if (at(dose) < range.start && !started.has(dose.statement)) {
        started.add(dose.statement);
        result.push(dose);
      }
    }
  };
  remember(months[0] as DoseRecord[]);
  const first = monthKey(range.start);
  const earlier = listing
    .flatMap((url) => {
      const key = url.slice(-11, -4);
      return /^\d{4}-(0[1-9]|1[012])$/.test(key) &&
        key < first &&
        url === `${store.base}doses/${key}.ttl`
        ? [key]
        : [];
    })
    .sort()
    .reverse();
  for (let i = 0; i < earlier.length; i += 8) {
    if (known?.every((record) => started.has(record.iri))) break;
    remember((await mapConcurrent(earlier.slice(i, i + 8), read)).flat());
  }
  return result;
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
        // The next input must see the new answer even before this month is saved.
        const answer = { ...input, iri };
        if (same) known[known.indexOf(same)] = answer;
        else known.push(answer);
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
      // A matching time alone could be a newer answer from a different tab.
      const stored = doses(document);
      const match = stored.find((other) => other.iri === dose.iri);
      if (
        !match &&
        !queued?.requireMatch &&
        (queued || !stored.some((other) => sameDose(other, dose)))
      )
        return false;
      if (!match || !sameAnswer(match, dose)) throw new HealthIoError(412, "undo dose");
      return dropDose(document, match.iri);
    },
    { folder: "doses/", ...queued },
  );
}
/** Only months immediately in this person's dose folder can be changed. */
async function monthsFor(store: HealthStore, statement: string) {
  const paths = [...new Set(await store.listing("doses/"))].filter((url) => {
    const name = url.slice(-11);
    return /^\d{4}-(?:0[1-9]|1[012])\.ttl$/.test(name) && url === `${store.base}doses/${name}`;
  });
  const months = await mapConcurrent(paths, async (path) => {
    const found = await readShard(store, path);
    if (!found) return [];
    const { document, etag } = found;
    const own = doses(document).filter((dose) => dose.statement === statement);
    if (!own.length) return [];
    if (!etag) throw new TypeError("A strong ETag is required");
    return [{ path, document, etag, own }];
  });
  return months.flat();
}

interface RemovedDoses {
  path: string;
  doses: DoseRecord[];
  removed: HealthDocument;
}
/** Restore only the fields actually removed. A later correction always wins. */
async function restoreMonth(store: HealthStore, undo: RemovedDoses) {
  await change(store, undo.path, (document) => {
    const current = doses(document);
    let changed = false;
    for (const dose of undo.doses) {
      if (current.some((other) => other.iri === dose.iri || sameDose(other, dose))) continue;
      for (const quad of undo.removed.match(DataFactory.namedNode(dose.iri))) {
        document.add(quad);
        changed = true;
      }
    }
    return changed;
  });
}
/** Keep failed restorations only in this open editor. Retrying a month
 * never replaces a newer answer or changes a different medicine. */
export class IncompleteDoseRemoval extends Error {
  constructor(
    readonly recover: () => Promise<boolean>,
    cause: unknown,
  ) {
    super("Couldn't restore every dose. Keep this form open and try again when connected.", {
      cause,
    });
  }
}
async function restoreHistory(store: HealthStore, record: ClinicalRecord, changes: RemovedDoses[]) {
  const pending = new Set(changes);
  const recover = async () => {
    const url = record.iri.split("#")[0] as string;
    if (!(await readShard(store, url))) return false;
    let failure: unknown;
    for (const undo of pending) {
      try {
        await restoreMonth(store, undo);
        pending.delete(undo);
      } catch (error) {
        failure = error;
      }
    }
    if (pending.size) throw failure;
    return true;
  };
  try {
    await recover();
  } catch (error) {
    throw new IncompleteDoseRemoval(recover, error);
  }
}
/**
 * A pod has conditional writes per document. Snapshot every affected month,
 * refuse concurrent changes, and compensate earlier writes if a later one fails.
 * Keep the prescription available to review whenever deletion is incomplete.
 */
export async function deleteForGood(store: HealthStore, record: ClinicalRecord): Promise<void> {
  if (record.kind !== "medications") return deleteRecord(store, record);
  if (!(await deletableRecord(store, record))) return;
  const months = await monthsFor(store, record.iri);
  const undone: RemovedDoses[] = [];
  if (months.length) await store.initialize();
  try {
    for (const { path, document, etag, own } of months) {
      if (!(await deletableRecord(store, record))) throw new HealthIoError(412, "delete");
      const removed = emptyHealthDocument();
      for (const dose of own) {
        const before = [...document.match(DataFactory.namedNode(dose.iri))];
        dropDose(document, dose.iri);
        for (const quad of before) if (!document.has(quad)) removed.add(quad);
      }
      try {
        await store.write(
          path,
          document,
          { etag },
          {
            onAttempt: () => undone.push({ path, doses: own, removed }),
          },
        );
      } catch (error) {
        // A rejected conditional write made no change. A lost reply might have.
        if (error instanceof HealthIoError && error.status === 412 && undone.at(-1)?.path === path)
          undone.pop();
        throw error;
      }
    }
    if ((await monthsFor(store, record.iri)).length) throw new HealthIoError(412, "delete doses");
    await deleteRecord(store, record);
  } catch (error) {
    // Do not roll a concurrent definitive deletion back. Keep trying the
    // other months if a single restoration is refused or the network drops.
    if (undone.length) await restoreHistory(store, record, undone);
    throw error;
  }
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

/** Match on whole prescription days, then attribute each answer to just one
 * reader date. Unscheduled and removed doses still have their original date. */
export function doseWindow(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
  civil = true,
) {
  const span = civil ? readerDays(start, end) : { start, end };
  const times = matchedTimes(record, logged, start, span.end, now);
  const assigned = new Set(times.map((time) => time.dose));
  const today = localDate(now);
  const selected = (at: Date) => at >= start && at < span.end && onDates(span, at);
  const scheduled = times
    .filter(({ scheduledAt }) => selected(scheduledAt))
    .map(
      ({ scheduledAt, dose }): ScheduledDose => ({
        record,
        scheduledAt,
        dose,
        state: dose
          ? dose.outcome
          : scheduledAt > now
            ? "later"
            : localDate(scheduledAt) < today
              ? "missed"
              : "due",
      }),
    );
  const extra = answersFor(record, logged).filter((dose) => {
    const at = dose.scheduledAt ?? dose.at;
    return selected(at) && !assigned.has(dose);
  });
  return { scheduled, extra };
}

/** The doses due in [start,end), with each answer assigned at most once. */
export function scheduledDoses(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
): ScheduledDose[] {
  return doseWindow(record, logged, start, end, now, false).scheduled;
}

/** All scheduled answers stay visible for Undo, even after their time is removed. */
export function doseHistory(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  start: Date,
  end: Date,
  now: Date,
): ScheduledDose[] {
  const { scheduled, extra } = doseWindow(record, logged, start, end, now);
  for (const dose of extra)
    if (dose.scheduledAt)
      scheduled.push({ record, scheduledAt: dose.scheduledAt, dose, state: dose.outcome });
  return scheduled.sort((a, b) => +a.scheduledAt - +b.scheduledAt);
}

/** A moved dose can also move the reader date on which tracking began. The
 * first archived version retains any earlier, unversioned editing cutoff. */
export function trackingStart(record: ClinicalRecord, logged: readonly DoseRecord[], now: Date) {
  const own = answersFor(record, logged);
  if (!own.length) return null;
  const when = (dose: DoseRecord) => +(dose.scheduledAt ?? dose.at);
  const first = own.reduce((min, dose) => Math.min(when(dose), min), Infinity);
  const assigned = new Map<DoseRecord, number>();
  for (const { scheduledAt, dose } of matchedTimes(
    record,
    own,
    new Date(first),
    new Date(first + 2 * 86400000),
    now,
  )) {
    if (dose) assigned.set(dose, +scheduledAt);
  }
  const earliest = own.reduce(
    (min, dose) => Math.min(+shift(new Date(assigned.get(dose) ?? when(dose)), 0), min),
    Infinity,
  );
  const began = new Date(earliest);
  const edit = (record.past?.[0] ?? record).scheduleChanged;
  const changed = edit ? shift(edit, 0) : began;
  return { began, changed, tracked: changed > began ? changed : began };
}

function inOrder(
  records: readonly ClinicalRecord[],
  logged: readonly DoseRecord[],
  now: Date,
  start: Date,
): ScheduledDose[] {
  const end = shift(now, 1);
  return records
    .flatMap((record) => doseWindow(record, logged, start, end, now).scheduled)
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
  const today = localDate(now);
  const cutoff = now.getTime() - 86_400_000;
  const from = new Date(Math.min(+shift(now, -1), cutoff));
  return inOrder(records, logged, now, from).filter(
    ({ record, scheduledAt, dose }) =>
      localDate(scheduledAt) === today ||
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
 * logged. As before, switching between daily and weekly starts a fresh
 * progress count. The appointment and history still include both versions.
 */
export function adherence(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  now: Date,
  days = 7,
): Adherence | null {
  const tracking = trackingStart(record, logged, now);
  if (!tracking) return null;
  const { began } = tracking;
  const previous = record.past?.findLast((version) => version.frequency !== record.frequency);
  const reset =
    previous &&
    ((record.frequency === "daily" && previous.frequency === "weekly") ||
      (record.frequency === "weekly" && previous.frequency === "daily"))
      ? shift(previous.until, 0)
      : null;
  const changed = reset && reset > tracking.changed ? reset : tracking.changed;
  const tracked = changed > began ? changed : began;
  const closed = (start: Date, end: Date) =>
    doseWindow(record, logged, tracked > start ? tracked : start, end, now).scheduled;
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
/** An end date includes the whole prescription day. If a dose on that
 * date falls tomorrow here, the action must name its actual final time. */
export function stopChoice(record: ClinicalRecord, now: Date) {
  if (!isRecordDate(record.date) || !followsSchedule(record)) return null;
  const today = shift(now, 0);
  const tomorrow = shift(now, 1);
  const day = scheduleDay(record, dueTimes(record, +today, +tomorrow).at(-1) ?? today);
  if (day < record.date) return null;
  const lastDose = dueTimes({ ...record, endDate: day }, +tomorrow, +shift(now, 3)).at(-1);
  return { day, lastDose };
}
export function stopDay(record: ClinicalRecord, now: Date): string | null {
  const choice = stopChoice(record, now);
  return choice && !choice.lastDose ? choice.day : null;
}
