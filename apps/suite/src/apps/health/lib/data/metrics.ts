// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { mapConcurrent } from "@/lib/parallel";
import { localZone, shift } from "../diary-time";
import {
  type createHealthStore,
  METRICS,
  type Measurement,
  type MetricKind,
  measurements,
  monthKeys,
  type Range,
} from "../model";
import { aggregateObservations } from "../stats";
import { convertUnit } from "../units";

export type HealthStore = ReturnType<typeof createHealthStore>;
export type MetricId = "steps" | "heartRate" | "sleep" | "weight" | "blood-pressure";
export const CATALOGUE = [
  { id: "steps", label: "Steps", unit: "steps", aggregation: "sum", kinds: ["steps"] },
  { id: "heartRate", label: "Heart rate", unit: "bpm", aggregation: "mean", kinds: ["heartRate"] },
  { id: "sleep", label: "Sleep", unit: "h", aggregation: "sum", kinds: ["sleep"] },
  { id: "weight", label: "Weight", unit: "kg", aggregation: "mean", kinds: ["weight"] },
  {
    id: "blood-pressure",
    label: "Blood pressure",
    unit: "mmHg",
    aggregation: "mean",
    kinds: ["systolic", "diastolic"],
  },
] as const;
export function displayValue(kind: MetricKind, value: number): number {
  return kind === "sleep" ? convertUnit(value, "s", "h", "duration") : value;
}
export function formatMetric(kind: MetricKind, value: number): string {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: kind === "steps" ? 0 : 1,
  }).format(displayValue(kind, value));
}
export function canonicalValue(kind: MetricKind, value: number, unit: string): number {
  if (kind === "weight") return convertUnit(value, unit, "kg", "mass");
  if (kind === "sleep") return convertUnit(value, unit, "s", "duration");
  if (kind === "systolic" || kind === "diastolic")
    return convertUnit(value, unit, "mm[Hg]", "blood-pressure");
  if (unit !== METRICS[kind].unitCode) throw new TypeError("Choose a supported unit");
  return value;
}
/** Whole days in the browser's time zone, ending with the day of `now`. */
export function metricRange(range: "7d" | "30d" | "1y", now: Date): Range {
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 365;
  return { start: shift(now, 1 - days), end: shift(now, 1) };
}
/**
 * Days and weeks are the reader's own: a late walk belongs to the day it was taken. A week of a
 * daily total is the average of its days, so a week that is still going reads like the others.
 */
export function summarizeMetric(
  entries: readonly Measurement[],
  kind: MetricKind,
  period: "day" | "week",
  timeZone = localZone(),
) {
  const sorted = [...entries].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri),
  );
  const sum = METRICS[kind].sum;
  const samples = sorted.map((entry) => ({
    timestamp: entry.at.getTime(),
    value: displayValue(kind, entry.value),
  }));
  const days = aggregateObservations(
    samples,
    { period: sum ? "day" : period, timeZone },
    sum ? "sum" : "mean",
  );
  const buckets =
    sum && period === "week"
      ? aggregateObservations(
          days.map(({ key, value }) => ({ timestamp: Date.parse(`${key}T12:00:00Z`), value })),
          { period, timeZone: "UTC" },
          "mean",
        )
      : days;
  const values = buckets.map((bucket) => bucket.value);
  return {
    entries: sorted.reverse(),
    buckets,
    latest: sorted[0],
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    average: values.length
      ? values.reduce((total, value) => total + value, 0) / values.length
      : null,
  };
}
export async function loadMetric(
  store: HealthStore,
  kind: MetricKind,
  range: Range,
  period: "day" | "week" = "day",
) {
  return summarizeMetric(await store.metric(kind, range), kind, period);
}
export async function readShard(store: HealthStore, path: string) {
  try {
    return await store.read(path);
  } catch (error) {
    if (error instanceof RdfFetchError && error.status === 404) return null;
    throw error;
  }
}
/** Read each monthly document once, sharing it across all dashboard cards. */
export async function loadMeasurements(store: HealthStore, range: Range): Promise<Measurement[]> {
  const entries: Measurement[] = [];
  const shards = await mapConcurrent(
    monthKeys(range),
    (key) => readShard(store, `observations/${key}.ttl`),
    12,
  );
  for (const shard of shards) {
    if (shard)
      for (const kind of Object.keys(METRICS) as MetricKind[])
        entries.push(...measurements(shard.document, kind, range));
  }
  return entries;
}
export async function addMeasurement(
  store: HealthStore,
  id: string,
  kind: MetricKind,
  value: number,
  unit: string,
  at: Date,
  note?: string,
) {
  return store.addObservation(id, {
    kind,
    value: canonicalValue(kind, value, unit),
    at,
    source: "Manual entry",
    ...(note === undefined ? {} : { note }),
  });
}
