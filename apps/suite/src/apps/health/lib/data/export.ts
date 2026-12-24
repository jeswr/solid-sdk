// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import {
  CalendarTimeError,
  instantToWallClock,
  wallClockToInstant,
} from "../../../calendar/lib/tz";
import {
  type AdministrationInput,
  type ConditionInput,
  type HealthRecords,
  type MedicationInput,
  type ObservationInput,
  serialiseFhirBundle,
} from "../fhir";
import type { Measurement, Range } from "../model";
import { type DoseRecord, loadDoses } from "./doses";
import type { HealthStore } from "./metrics";
import { loadMeasurements } from "./metrics";
import { type ClinicalRecord, isRecordDate, loadRecords } from "./records";

/** Why readings or records were left out of an export. */
export interface ExportSkips {
  /** FHIR has no export mapping for sleep here yet. */
  sleep: number;
  /** A systolic or diastolic reading without exactly one partner at the same time and source. */
  unpairedBloodPressure: number;
  /** Medications or conditions without a valid start/onset date. */
  undatedRecords: number;
  /** Logged doses of a medication that has since been deleted. */
  unnamedDoses: number;
}
export interface ExportCounts {
  observations: number;
  medications: number;
  conditions: number;
  doses: number;
}

const SIMPLE = {
  heartRate: { metric: "heartRate", unit: "/min" },
  steps: { metric: "steps", unit: "{steps}" },
  weight: { metric: "weight", unit: "kg" },
} as const;

function schedule(record: ClinicalRecord) {
  const zone = record.timeZone.trim();
  const times = new Intl.ListFormat("en-GB").format(record.times);
  const at = zone ? `${times} (${zone})` : times;
  if (record.frequency === "daily") return `Daily at ${at}`;
  if (record.frequency === "weekly") return `Weekly at ${at}`;
  if (record.frequency === "other") return `Repeats as recorded elsewhere (${record.repeat})`;
  return "As needed";
}
const sourceOf = (entry: Measurement) => entry.source.trim() || "Entered in Health";

/** Manual saves mint `#<operation>-systolic` / `#<operation>-diastolic`, which links a pair. */
const PAIR_FRAGMENT = /^(.*#[^#]+)-(systolic|diastolic)$/;

/**
 * Maps app data onto the FHIR export library's inputs. Systolic and diastolic
 * readings become one blood-pressure Observation when they were saved together
 * (a shared operation fragment), or otherwise when exactly one of each shares a
 * timestamp and source; nothing is guessed or paired across times.
 */
export function toFhirRecords(
  entries: readonly Measurement[],
  medications: readonly ClinicalRecord[],
  conditions: readonly ClinicalRecord[],
  doses: readonly DoseRecord[] = [],
): { records: HealthRecords; skipped: ExportSkips; counts: ExportCounts } {
  const skipped: ExportSkips = {
    sleep: 0,
    unpairedBloodPressure: 0,
    undatedRecords: 0,
    unnamedDoses: 0,
  };
  const observations: ObservationInput[] = [];
  type Group = { systolic: Measurement[]; diastolic: Measurement[] };
  const add = (groups: Map<string, Group>, key: string, entry: Measurement) => {
    const group = groups.get(key) ?? { systolic: [], diastolic: [] };
    group[entry.kind as keyof Group].push(entry);
    groups.set(key, group);
  };
  const saved = new Map<string, Group>();
  const pressure = new Map<string, Group>();
  const ordered = [...entries].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri),
  );
  for (const entry of ordered) {
    if (entry.kind === "sleep") skipped.sleep += 1;
    else if (entry.kind === "systolic" || entry.kind === "diastolic") {
      const match = PAIR_FRAGMENT.exec(entry.iri);
      if (match?.[2] === entry.kind) add(saved, match[1] as string, entry);
      else add(pressure, `${entry.at.toISOString()}\u0000${sourceOf(entry)}`, entry);
    } else {
      const mapping = SIMPLE[entry.kind];
      observations.push({
        id: `obs-${observations.length + 1}`,
        metric: mapping.metric,
        unit: mapping.unit,
        value: entry.value,
        effective: entry.at.toISOString(),
        source: sourceOf(entry),
      });
    }
  }
  const pairs: Group[] = [];
  for (const group of saved.values()) {
    if (group.systolic.length === 1 && group.diastolic.length === 1) pairs.push(group);
    // An incomplete operation falls back to matching by time and source.
    else
      for (const entry of [...group.systolic, ...group.diastolic])
        add(pressure, `${entry.at.toISOString()}\u0000${sourceOf(entry)}`, entry);
  }
  pairs.push(...pressure.values());
  pairs.sort(
    (a, b) =>
      ((a.systolic[0] ?? a.diastolic[0]) as Measurement).at.getTime() -
      ((b.systolic[0] ?? b.diastolic[0]) as Measurement).at.getTime(),
  );
  for (const { systolic, diastolic } of pairs) {
    const [high] = systolic;
    const [low] = diastolic;
    if (systolic.length === 1 && diastolic.length === 1 && high && low)
      observations.push({
        id: `obs-${observations.length + 1}`,
        metric: "bloodPressure",
        unit: "mm[Hg]",
        value: { systolic: high.value, diastolic: low.value },
        effective: high.at.toISOString(),
        source: sourceOf(high),
      });
    else skipped.unpairedBloodPressure += systolic.length + diastolic.length;
  }
  const meds: MedicationInput[] = [];
  for (const record of medications) {
    if (!isRecordDate(record.date)) {
      skipped.undatedRecords += 1;
      continue;
    }
    meds.push({
      id: `med-${meds.length + 1}`,
      name: record.name,
      dosageText: [record.dose.trim(), schedule(record)].filter(Boolean).join(", "),
      start: record.date,
      ...(record.endDate && isRecordDate(record.endDate) && record.endDate >= record.date
        ? { end: record.endDate }
        : {}),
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
      name,
      taken,
      effective: (taken ? dose.at : (dose.scheduledAt ?? dose.at)).toISOString(),
    });
  }
  return {
    records: { observations, medications: meds, conditions: conds, administrations },
    skipped,
    counts: {
      observations: observations.length,
      medications: meds.length,
      conditions: conds.length,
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
 * Reads readings and logged doses in `range` plus all medications and conditions, and serialises
 * a FHIR R4 Bundle. `unsaved` readings (still being written) are included too.
 */
export async function exportHealth(
  store: HealthStore,
  range: Range,
  options: { clock: () => Date; uuid: () => string; unsaved: readonly Measurement[] },
) {
  const [loaded, medications, conditions, doses] = await Promise.all([
    loadMeasurements(store, range),
    loadRecords(store, "medications"),
    loadRecords(store, "conditions"),
    loadDoses(store, range),
  ]);
  const entries = new Map(loaded.map((entry) => [entry.iri, entry]));
  for (const entry of options.unsaved)
    if (entry.at >= range.start && entry.at < range.end) entries.set(entry.iri, entry);
  const { records, skipped, counts } = toFhirRecords(
    [...entries.values()],
    medications,
    conditions,
    doses,
  );
  return {
    json: serialiseFhirBundle(records, { clock: options.clock, uuid: options.uuid }),
    skipped,
    counts,
  };
}
