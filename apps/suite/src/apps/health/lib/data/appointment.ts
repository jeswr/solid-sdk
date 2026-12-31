// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { diaryDay, shift } from "../diary-time";
import type { Measurement, MetricKind, Range } from "../model";
import { type Allergy, currentAllergies, loadAllergies } from "./allergies";
import { onDates, readerDays } from "./civil-range";
import type { DiaryEntry } from "./diary";
import {
  type DoseRecord,
  doseWindow,
  isCurrent,
  loadDoses,
  scheduleDay,
  trackingStart,
} from "./doses";
import { type PressurePair, pairBloodPressure } from "./export";
import {
  type HealthStore,
  isUntimed,
  loadMeasurements,
  sleepDays,
  summarizeMetric,
} from "./metrics";
import { type ClinicalRecord, loadRecords } from "./records";

/**
 * What a summary for an appointment says, worked out from the records as they are: counts,
 * averages and dates. Nothing here says whether a value is good or bad.
 */
export type Preset = "30d" | "3m" | "1y";
/** Whole days ending today, so three months to 24 December start on 25 September. */
export function presetStart(preset: Preset, today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  if (preset === "30d") date.setUTCDate(date.getUTCDate() - 29);
  else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - (preset === "3m" ? 3 : 12));
    // The day after the same date; a shorter month's last day stands in for one it doesn't have.
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, last) + 1);
  }
  return date.toISOString().slice(0, 10);
}

export interface AppointmentRecords {
  medications: ClinicalRecord[];
  allergies?: Allergy[];
  conditions: ClinicalRecord[];
  immunisations: ClinicalRecord[];
  doses: DoseRecord[];
  entries: Measurement[];
  /** When readings in a unit that Health can't convert were taken. Other apps can store those. */
  foreign: Date[];
}
/** Recent context also covers answers moved across the start of the selected period. */
const EARLIER_DAYS = 31;
export async function loadAppointment(
  store: HealthStore,
  range: Range,
): Promise<AppointmentRecords> {
  const foreign: Date[] = [];
  const medicines = loadRecords(store, "medications");
  const [medications, conditions, immunisations, doses, entries, allergies] = await Promise.all([
    medicines,
    loadRecords(store, "conditions"),
    loadRecords(store, "immunisations"),
    loadDoses(
      store,
      { start: shift(range.start, -EARLIER_DAYS), end: range.end, trackingFrom: range.start },
      medicines,
    ),
    // The first night began the evening before the dates do. What somebody slept before midnight on
    // the last evening belongs to the night after, which only the rest of that night shows.
    loadMeasurements(store, { start: shift(range.start, -1), end: shift(range.end, 1) }, (_, at) =>
      foreign.push(at),
    ),
    loadAllergies(store),
  ]);
  return {
    ...(allergies.length ? { allergies: currentAllergies(allergies) } : {}),
    medications,
    conditions,
    immunisations,
    doses,
    entries,
    foreign,
  };
}

export interface DoseCount {
  taken: number;
  skipped: number;
  /** Doses that were due, or null when nothing says how many were. */
  expected: number | null;
  /** The day counting began, when that is later than the first day asked for. */
  since?: Date | undefined;
  /** Doses logged in the dates that the schedule doesn't account for, such as those before `since`. */
  more?: { taken: number; skipped: number } | undefined;
}
/** Count earlier prescriptions even if today's medicine is as needed. A log
 * outside a known schedule counts separately, without an invented denominator. */
export function dosesTaken(
  record: ClinicalRecord,
  logged: readonly DoseRecord[],
  range: Range,
  now: Date,
): DoseCount | null {
  const tracking = trackingStart(record, logged, now);
  if (!tracking) return null;
  const { scheduled, extra } = doseWindow(record, logged, range.start, range.end, now);
  const outcomes = (doses: readonly DoseRecord[]) => {
    const taken = doses.filter(({ outcome }) => outcome === "taken").length;
    return { taken, skipped: doses.length - taken };
  };
  const start = tracking.tracked > range.start ? tracking.tracked : range.start;
  const count = { taken: 0, skipped: 0, expected: 0 };
  for (const { scheduledAt, dose, state } of scheduled) {
    if (scheduledAt < start) {
      if (dose) extra.push(dose);
      continue;
    }
    if (state === "due" || state === "later") continue;
    count.expected++;
    if (state !== "missed") count[state]++;
  }
  if (!count.expected) return extra.length ? { ...outcomes(extra), expected: null } : null;
  const known = diaryDay(start) > (record.past?.[0] ?? record).date && start > range.start;
  return {
    ...count,
    ...(known ? { since: start } : {}),
    ...(extra.length ? { more: outcomes(extra) } : {}),
  };
}

export interface Span {
  average: number;
  least: number;
  most: number;
}
const span = (values: readonly number[]): Span => ({
  average: values.reduce((total, value) => total + value, 0) / values.length,
  least: values.reduce((least, value) => Math.min(least, value)),
  most: values.reduce((most, value) => Math.max(most, value)),
});
export interface PressureRow {
  part: "all" | "morning" | "evening";
  count: number;
  systolic: Span;
  diastolic: Span;
}
export interface PressureSummary {
  rows: PressureRow[];
  /** The latest readings, newest first. */
  listed: (PressurePair & { timed: boolean })[];
  total: number;
  unpaired: number;
}
/** As many single readings as fit on about half a page. */
export const LISTED_READINGS = 20;
/** Fewer than this in the morning or the evening says little about that time of day. */
const ENOUGH = 3;
export const NOON = 12;
export const EVENING_FROM = 17;
const untimed = ({ systolic }: PressurePair) => isUntimed(systolic);
/** The monitor's own file and Apple Health may both have a reading. It was still taken once. */
function withoutCopies(pairs: readonly PressurePair[]): PressurePair[] {
  const sources = new Map<string, string>();
  return pairs.filter(({ systolic, diastolic }) => {
    const minute = Math.floor(systolic.at.getTime() / 60_000);
    const key = `${minute} ${systolic.value}/${diastolic.value}`;
    const first = sources.get(key);
    if (first === undefined) sources.set(key, systolic.source);
    return first === undefined || first === systolic.source;
  });
}
export function pressureSummary(entries: readonly Measurement[]): PressureSummary | null {
  const { pairs: all, unpaired } = pairBloodPressure(entries);
  const pairs = withoutCopies(all);
  if (!pairs.length && !unpaired) return null;
  const row = (part: PressureRow["part"], own: readonly PressurePair[]): PressureRow => ({
    part,
    count: own.length,
    systolic: span(own.map(({ systolic }) => systolic.value)),
    diastolic: span(own.map(({ diastolic }) => diastolic.value)),
  });
  const timed = pairs.filter((pair) => !untimed(pair));
  const morning = timed.filter(({ systolic }) => systolic.at.getHours() < NOON);
  const evening = timed.filter(({ systolic }) => systolic.at.getHours() >= EVENING_FROM);
  return {
    rows: [
      ...(pairs.length ? [row("all", pairs)] : []),
      ...(morning.length >= ENOUGH && evening.length >= ENOUGH
        ? [row("morning", morning), row("evening", evening)]
        : []),
    ],
    listed: pairs
      .slice(-LISTED_READINGS)
      .reverse()
      .map((pair) => ({ ...pair, timed: !untimed(pair) })),
    total: pairs.length,
    unpaired,
  };
}
export interface WeightSummary extends Span {
  count: number;
  first: Measurement;
  last: Measurement;
}
export function weightSummary(entries: readonly Measurement[]): WeightSummary | null {
  const own = entries
    .filter(({ kind }) => kind === "weight")
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const [first] = own;
  const last = own.at(-1);
  return first && last
    ? { ...span(own.map(({ value }) => value)), count: own.length, first, last }
    : null;
}
export interface DailySummary {
  kind: "heartRate" | "sleep" | "steps";
  /** The average day, in display units (hours for sleep). */
  average: number;
  /** The days with something recorded; others aren't counted as nothing. */
  days: number;
  /** The lowest and highest day, or for heart rate the lowest and highest single reading. */
  least: number;
  most: number;
  /** Days that more than one source recorded, of which only the highest total counts. */
  overlapping: number;
}
export function dailySummary(
  entries: readonly Measurement[],
  kind: DailySummary["kind"],
): DailySummary | null {
  const own = entries.filter((entry) => entry.kind === kind);
  const { average, min, max, buckets, overlapping } = summarizeMetric(own, kind, "day");
  if (average === null || min === null || max === null) return null;
  const readings = kind === "heartRate" ? span(own.map(({ value }) => value)) : null;
  return {
    kind,
    average,
    days: buckets.length,
    least: readings?.least ?? min,
    most: readings?.most ?? max,
    overlapping,
  };
}
/** Measures that few people take, and each only now and then. */
const OCCASIONAL = [
  "glucose",
  "temperature",
  "oxygen",
  "height",
] as const satisfies readonly MetricKind[];
export interface OccasionalSummary extends Span {
  kind: (typeof OCCASIONAL)[number];
  count: number;
  last: Measurement;
}
export function occasionalSummary(entries: readonly Measurement[]): OccasionalSummary[] {
  return OCCASIONAL.flatMap((kind) => {
    const own = entries.filter((entry) => entry.kind === kind);
    if (!own.length) return [];
    const last = own.reduce((latest, entry) => (entry.at > latest.at ? entry : latest));
    return [{ kind, ...span(own.map(({ value }) => value)), count: own.length, last }];
  });
}
export interface SymptomSummary {
  type: string;
  count: number;
  /** The middle severity of the entries that have one, from 0 to 10. */
  usual: number | null;
  worst: number | null;
  last: Date;
}
/** The symptoms in the diary, the most frequent first. */
export function symptomSummary(diary: readonly DiaryEntry[]): SymptomSummary[] {
  const groups = new Map<string, { at: Date; severity: number | null }[]>();
  for (const entry of diary)
    if (entry.kind === "symptom")
      groups.set(entry.symptomType, [...(groups.get(entry.symptomType) ?? []), entry]);
  return [...groups]
    .map(([type, own]) => {
      const severities = own
        .flatMap(({ severity }) => (severity === null ? [] : [severity]))
        .sort((a, b) => a - b);
      const middle = Math.floor((severities.length - 1) / 2);
      return {
        type,
        count: own.length,
        // Of an even number, the lower of the middle two: a whole number somebody did enter.
        usual: severities[middle] ?? null,
        worst: severities.at(-1) ?? null,
        last: new Date(Math.max(...own.map(({ at }) => at.getTime()))),
      };
    })
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

export interface MedicineRow {
  record: ClinicalRecord;
  doses: DoseCount | null;
}
export interface Appointment {
  medicines: MedicineRow[];
  /** Those that ended on the first day or later, and before today. */
  stopped: MedicineRow[];
  allergies?: Allergy[];
  conditions: ClinicalRecord[];
  immunisations: ClinicalRecord[];
  pressure: PressureSummary | null;
  weight: WeightSummary | null;
  daily: DailySummary[];
  occasional: OccasionalSummary[];
  /** Readings left out because they are in a unit that Health can't convert. */
  foreign: number;
}
export function appointment(records: AppointmentRecords, range: Range, now: Date): Appointment {
  const firstDay = diaryDay(range.start);
  const dayAfter = diaryDay(range.end);
  const span = readerDays(range.start, range.end);
  const within = (at: Date) => at >= span.start && at < span.end && onDates(span, at);
  const night = (day: string) => day >= firstDay && day < dayAfter;
  const nights = sleepDays(records.entries.filter(({ kind }) => kind === "sleep"));
  const entries = records.entries.filter((entry) =>
    entry.kind === "sleep" ? night(nights.get(entry) as string) : within(entry.at),
  );
  const rows = (medications: readonly ClinicalRecord[]) =>
    medications.map((record) => ({ record, doses: dosesTaken(record, records.doses, range, now) }));
  const newest = (a: ClinicalRecord, b: ClinicalRecord) => b.date.localeCompare(a.date);
  const kinds = ["heartRate", "sleep", "steps"] as const satisfies readonly MetricKind[];
  return {
    medicines: rows(records.medications.filter((record) => isCurrent(record, now))),
    stopped: rows(
      records.medications.filter(
        (record) =>
          !isCurrent(record, now) && (record.endDate as string) >= scheduleDay(record, range.start),
      ),
    ),
    ...(records.allergies ? { allergies: currentAllergies(records.allergies) } : {}),
    conditions: [...records.conditions].sort(newest),
    immunisations: [...records.immunisations].sort(newest),
    pressure: pressureSummary(entries),
    weight: weightSummary(entries),
    daily: kinds.flatMap((kind) => dailySummary(entries, kind) ?? []),
    occasional: occasionalSummary(entries),
    foreign: records.foreign.filter(within).length,
  };
}
