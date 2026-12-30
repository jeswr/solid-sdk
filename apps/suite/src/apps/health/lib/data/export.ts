import { mapConcurrent } from "@/lib/parallel";
import { type AllergyDraft, currentAllergies, loadAllergies } from "./allergies";
import { allergyExportId, allergyFile } from "./allergy-file";
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import {
  CalendarTimeError,
  instantToWallClock,
  wallClockToInstant,
} from "../../../calendar/lib/tz";
import { diaryDay } from "../diary-time";
import {
  type AdministrationInput,
  type ConditionInput,
  type HealthRecords,
  type ImmunizationInput,
  type MedicationInput,
  type ObservationInput,
  serialiseFhirBundle,
} from "../fhir";
import { FHIR_DAYS } from "../fhir/timing";
import type { Measurement, Range, WorkoutSummary } from "../model";
import { type DoseRecord, loadDoses } from "./doses";
import type { HealthStore } from "./metrics";
import { isUntimed, loadMeasurements, startsAsleep } from "./metrics";
import { type ClinicalRecord, isRecordDate, loadRecords, schedule } from "./records";
import { metresOf, secondsOf, workoutKind } from "./workout-stats";

/** Why readings or records were left out of an export. */
export interface ExportSkips {
  /** A systolic or diastolic reading without exactly one partner at the same time and source. */
  unpairedBloodPressure: number;
  /** Medications, conditions or immunisations without a valid date. */
  undatedRecords: number;
  /** Logged doses of a medication that has since been deleted. */
  unnamedDoses: number;
  /** Workouts without a start and a later end, which leaves no duration to give. */
  untimedWorkouts: number;
}
/** What a whole export left out. */
export interface ExportLeftOut extends ExportSkips {
  /** Readings another app stored in a unit that Health can't convert. */
  otherUnit: number;
}
export interface ExportCounts {
  /** Readings, nights of sleep and workouts. */
  observations: number;
  medications: number;
  conditions: number;
  allergies?: number;
  immunisations: number;
  doses: number;
}

export class AllergyStatusRequired extends Error {
  constructor(name: string) {
    super(`Check the allergy status for ${name} in Medicines before downloading a file.`);
  }
}

export const SIMPLE = {
  heartRate: { metric: "heartRate", unit: "/min" },
  steps: { metric: "steps", unit: "{steps}" },
  weight: { metric: "weight", unit: "kg" },
  glucose: { metric: "bloodGlucose", unit: "mmol/L" },
  temperature: { metric: "bodyTemperature", unit: "Cel" },
  oxygen: { metric: "oxygenSaturation", unit: "%" },
  height: { metric: "height", unit: "cm" },
} as const;

export { schedule };

/** The moment of a reading, or its day alone when that is all that was recorded. */
const effectiveOf = (entry: Measurement) =>
  isUntimed(entry) ? diaryDay(entry.at) : entry.at.toISOString();
const sourceOf = (entry: Measurement) => entry.source.trim() || "Entered in Health";

/** Manual saves mint `#<operation>-systolic` / `#<operation>-diastolic`, which links a pair. */
const PAIR_FRAGMENT = /^(.*#[^#]+)-(systolic|diastolic)$/;

export interface PressurePair {
  systolic: Measurement;
  diastolic: Measurement;
}
/**
 * Systolic and diastolic readings that belong together, oldest first, and how many were left over.
 * They do when they were saved together (a shared operation fragment), or otherwise when exactly
 * one of each shares a timestamp and source; nothing is guessed or paired across times.
 */
export function pairBloodPressure(entries: readonly Measurement[]): {
  pairs: PressurePair[];
  unpaired: number;
} {
  type Group = { systolic: Measurement[]; diastolic: Measurement[] };
  const add = (groups: Map<string, Group>, key: string, entry: Measurement) => {
    const group = groups.get(key) ?? { systolic: [], diastolic: [] };
    group[entry.kind as keyof Group].push(entry);
    groups.set(key, group);
  };
  const saved = new Map<string, Group>();
  const pressure = new Map<string, Group>();
  const byTime = (entry: Measurement) =>
    add(pressure, `${entry.at.toISOString()}\u0000${sourceOf(entry)}`, entry);
  for (const entry of entries) {
    if (entry.kind !== "systolic" && entry.kind !== "diastolic") continue;
    const match = PAIR_FRAGMENT.exec(entry.iri);
    if (match?.[2] === entry.kind) add(saved, match[1] as string, entry);
    else byTime(entry);
  }
  const pairs: PressurePair[] = [];
  let unpaired = 0;
  const pair = ({ systolic, diastolic }: Group) => {
    const [high] = systolic;
    const [low] = diastolic;
    if (systolic.length !== 1 || diastolic.length !== 1 || !high || !low) return false;
    pairs.push({ systolic: high, diastolic: low });
    return true;
  };
  // An incomplete operation falls back to matching by time and source.
  for (const group of saved.values())
    if (!pair(group)) for (const entry of [...group.systolic, ...group.diastolic]) byTime(entry);
  for (const group of pressure.values())
    if (!pair(group)) unpaired += group.systolic.length + group.diastolic.length;
  pairs.sort((a, b) => a.systolic.at.getTime() - b.systolic.at.getTime());
  return { pairs, unpaired };
}
const hours = (seconds: number) => Math.round((seconds / 3600) * 10_000) / 10_000;
function workoutDetail(workout: WorkoutSummary) {
  const metres = metresOf(workout);
  // Another app may have written its distance as text, with a unit of its own.
  const distance = metres === null ? workout.distance : `${Math.round(metres) / 1000} km`;
  const kind = [workout.name, workoutKind(workout)].filter(Boolean).join(", ");
  return [
    `Workout: ${kind || "kind not recorded"}`,
    ...(distance ? [`Distance: ${distance}`] : []),
    ...(workout.calories === undefined ? [] : [`Calories: ${Math.round(workout.calories)} kcal`]),
  ].join("\n");
}

/**
 * Maps app data onto the FHIR export library's inputs. A paired systolic and diastolic
 * reading becomes one blood-pressure Observation (see `pairBloodPressure`).
 */
export function toFhirRecords(
  entries: readonly Measurement[],
  medications: readonly ClinicalRecord[],
  conditions: readonly ClinicalRecord[],
  doses: readonly DoseRecord[] = [],
  immunisations: readonly ClinicalRecord[] = [],
  workouts: readonly WorkoutSummary[] = [],
  allergyHistory: readonly AllergyDraft[] = [],
): { records: HealthRecords; skipped: ExportSkips; counts: ExportCounts } {
  const allergies = currentAllergies(allergyHistory);
  const skipped: ExportSkips = {
    unpairedBloodPressure: 0,
    undatedRecords: 0,
    unnamedDoses: 0,
    untimedWorkouts: 0,
  };
  const observations: ObservationInput[] = [];
  const ordered = [...entries].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri),
  );
  const observe = (
    entry: Pick<ObservationInput, "metric" | "unit" | "value"> & { detail?: string },
    effective: string,
    source: string,
  ) =>
    observations.push({
      id: `obs-${observations.length + 1}`,
      ...entry,
      effective,
      source,
    } as ObservationInput);
  for (const entry of ordered) {
    if (entry.kind === "sleep")
      observe(
        {
          metric: "sleepDuration",
          unit: "h",
          value: hours(entry.value),
          detail: isUntimed(entry)
            ? "This is only the day this sleep was noted. No time was recorded."
            : `The time is when this sleep ${startsAsleep(entry) ? "began" : "was noted"}.`,
        },
        effectiveOf(entry),
        sourceOf(entry),
      );
    else if (entry.kind !== "systolic" && entry.kind !== "diastolic")
      observe({ ...SIMPLE[entry.kind], value: entry.value }, effectiveOf(entry), sourceOf(entry));
  }
  const { pairs, unpaired } = pairBloodPressure(ordered);
  skipped.unpairedBloodPressure = unpaired;
  for (const { systolic, diastolic } of pairs)
    observe(
      {
        metric: "bloodPressure",
        unit: "mm[Hg]",
        value: { systolic: systolic.value, diastolic: diastolic.value },
      },
      effectiveOf(systolic),
      sourceOf(systolic),
    );
  for (const workout of workouts) {
    const seconds = secondsOf(workout);
    if (seconds === null) {
      skipped.untimedWorkouts += 1;
      continue;
    }
    observe(
      {
        metric: "exerciseDuration",
        unit: "min",
        value: Math.round(seconds / 6) / 10,
        detail: workoutDetail(workout),
      },
      (workout.start as Date).toISOString(),
      workout.source?.trim() || "Entered in Health",
    );
  }
  const meds: MedicationInput[] = [];
  for (const record of medications) {
    if (!isRecordDate(record.date)) {
      skipped.undatedRecords += 1;
      continue;
    }
    const { frequency, interval, weekdays } = record;
    const timed =
      frequency !== "none" &&
      frequency !== "other" &&
      record.times.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
    const end =
      record.endDate && isRecordDate(record.endDate) && record.endDate >= record.date
        ? { end: record.endDate }
        : {};
    meds.push({
      ...(timed
        ? {
            timing: {
              repeat: {
                boundsPeriod: { start: record.date, ...end },
                timeOfDay: record.times.map((t) => `${t}:00`),
                ...(frequency === "weekdays"
                  ? { dayOfWeek: (weekdays as number[]).map((day) => FHIR_DAYS[day - 1] as string) }
                  : {
                      period:
                        frequency === "days" || frequency === "weeks" ? (interval as number) : 1,
                      periodUnit:
                        frequency === "weekly" || frequency === "weeks"
                          ? "wk"
                          : frequency === "monthly"
                            ? "mo"
                            : "d",
                    }),
              },
            },
          }
        : {}),
      id: `med-${meds.length + 1}`,
      name: record.name,
      dosageText: [record.dose.trim(), schedule(record)].filter(Boolean).join(", "),
      start: record.date,
      ...end,
    });
  }
  const conds: ConditionInput[] = [];
  for (const record of conditions) {
    if (!isRecordDate(record.date)) {
      skipped.undatedRecords += 1;
      continue;
    }
    conds.push({ id: `cond-${conds.length + 1}`, name: record.name, onset: record.date });
  }
  const vaccines: ImmunizationInput[] = [];
  for (const record of immunisations) {
    if (!isRecordDate(record.date)) {
      skipped.undatedRecords += 1;
      continue;
    }
    vaccines.push({
      id: `imm-${vaccines.length + 1}`,
      name: record.name,
      occurrence: record.date,
    });
  }
  const names = new Map(medications.map((record) => [record.iri, record.name]));
  const administrations: AdministrationInput[] = [];
  for (const dose of doses) {
    const name = names.get(dose.statement);
    if (name === undefined) {
      skipped.unnamedDoses += 1;
      continue;
    }
    const taken = dose.outcome === "taken";
    administrations.push({
      id: `dose-${administrations.length + 1}`,
      name: dose.regimen?.name ?? name,
      taken,
      effective: (taken ? dose.at : (dose.scheduledAt ?? dose.at)).toISOString(),
    });
  }
  return {
    records: {
      observations,
      medications: meds,
      ...(allergies.length ? { allergies: allergies.map(allergyFile) } : {}),
      conditions: conds,
      administrations,
      immunizations: vaccines,
    },
    skipped,
    counts: {
      observations: observations.length,
      medications: meds.length,
      ...(allergies.length ? { allergies: allergies.length } : {}),
      conditions: conds.length,
      immunisations: vaccines.length,
      doses: administrations.length,
    },
  };
}

const nextDay = (date: string) => {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
};
/** The first instant of a civil day in `zone`, even where DST skips midnight. */
function startOfDay(date: string, zone: string) {
  try {
    return new Date(wallClockToInstant(`${date}T00:00:00`, zone, "earlier"));
  } catch (error) {
    if (!(error instanceof CalendarTimeError && error.code === "nonexistent-time")) throw error;
    // Midnight doesn't exist on some DST change days; the next hour does.
    return new Date(wallClockToInstant(`${date}T01:00:00`, zone, "earlier"));
  }
}
/** Today's civil date (YYYY-MM-DD) in `zone`. */
export function civilToday(now: Date, zone: string) {
  // The time helpers take whole seconds, which a running clock almost never shows.
  return instantToWallClock(Math.floor(now.getTime() / 1000) * 1000, zone).wallTime.slice(0, 10);
}
export const EARLIEST_EXPORT_DATE = "2000-01-02";
export const LATEST_EXPORT_DATE = "2099-12-30";
/** Inclusive civil dates (YYYY-MM-DD) in `zone` to a half-open instant range. */
export function exportRange(from: string, to: string, zone: string): Range {
  if (!isRecordDate(from) || !isRecordDate(to) || to < from)
    throw new RangeError("Choose a start date on or before the end date");
  // Every zone's day stays inside the time helpers' 2000–2099 instant range.
  if (from < EARLIEST_EXPORT_DATE || to > LATEST_EXPORT_DATE)
    throw new RangeError("Choose dates between 2000 and 2099");
  return { start: startOfDay(from, zone), end: startOfDay(nextDay(to), zone) };
}

/**
 * Reads readings, logged doses and workouts in `range` plus all medications, conditions and
 * immunisations, and serialises a FHIR R4 Bundle. `unsaved` readings (still being written) are included too.
 */
export async function exportHealth(
  store: HealthStore,
  range: Range,
  options: {
    clock: () => Date;
    uuid: () => string;
    unsaved: readonly Measurement[];
    /** Legacy full backups include allergy notes. The download page always passes a choice. */
    includeAllergyNotes?: boolean;
  },
) {
  const otherUnit = new Set<string>();
  const [loaded, medications, conditions, doses, immunisations, workouts, allergies] =
    await Promise.all([
      loadMeasurements(store, range, (iri) => otherUnit.add(iri)),
      loadRecords(store, "medications"),
      loadRecords(store, "conditions"),
      loadDoses(store, range),
      loadRecords(store, "immunisations"),
      store.loadWorkouts(),
      loadAllergies(store),
    ]);
  const unknown = allergies.find((item) => item.status === "unknown");
  if (unknown) throw new AllergyStatusRequired(unknown.name);
  const entries = new Map(loaded.map((entry) => [entry.iri, entry]));
  for (const entry of options.unsaved)
    if (entry.at >= range.start && entry.at < range.end) entries.set(entry.iri, entry);
  const { records, skipped, counts } = toFhirRecords(
    [...entries.values()],
    medications,
    conditions,
    doses,
    immunisations,
    // One without a time belongs to no range, so it is left out and counted, not lost silently.
    workouts.filter(({ start }) => !start || (start >= range.start && start < range.end)),
    options.includeAllergyNotes === false
      ? allergies.map((item) => ({ ...item, note: "" }))
      : allergies,
  );
  const current = currentAllergies(allergies);
  const ids = await mapConcurrent(current, ({ id }) => allergyExportId(store.base, id));
  records.allergies?.forEach((resource, index) => {
    resource.id = ids[index] as string;
  });
  const leftOut: ExportLeftOut = { ...skipped, otherUnit: otherUnit.size };
  return {
    json: serialiseFhirBundle(records, { clock: options.clock, uuid: options.uuid }),
    skipped: leftOut,
    counts,
  };
}
