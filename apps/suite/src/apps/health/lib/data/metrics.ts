// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { mapConcurrent } from "@/lib/parallel";
import { diaryDay, localZone, shift } from "../diary-time";
import {
  type createHealthStore,
  emptyHealthDocument,
  type HealthDocument,
  HealthIoError,
  METRICS,
  type Measurement,
  type MetricKind,
  measurementsOfKinds,
  monthKeys,
  type Precondition,
  type Range,
  type WriteOptions,
} from "../model";
import { MEASURES } from "../model/stored-unit";
import { aggregateObservations } from "../stats";
import { createBucketer } from "../stats/buckets";
import { convertUnit } from "../units";

export type HealthStore = ReturnType<typeof createHealthStore>;
export type WriteChecks = Pick<WriteOptions, "onAttempt" | "onAccepted">;
export type MetricId =
  | "steps"
  | "heartRate"
  | "sleep"
  | "weight"
  | "blood-pressure"
  | "glucose"
  | "temperature"
  | "oxygen"
  | "height";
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
  {
    id: "glucose",
    label: "Blood glucose",
    unit: "mmol/L",
    aggregation: "mean",
    kinds: ["glucose"],
  },
  {
    id: "temperature",
    label: "Body temperature",
    unit: "°C",
    aggregation: "mean",
    kinds: ["temperature"],
  },
  { id: "oxygen", label: "Blood oxygen", unit: "%", aggregation: "mean", kinds: ["oxygen"] },
  { id: "height", label: "Height", unit: "cm", aggregation: "mean", kinds: ["height"] },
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
  const { unitCode } = METRICS[kind];
  const measure = MEASURES[kind];
  if (measure) return convertUnit(value, unit, unitCode, measure);
  if (unit !== unitCode) throw new TypeError("Choose a supported unit");
  return value;
}
/** A stored value in another unit, exactly. */
export function valueIn(kind: MetricKind, value: number, unit: string): number {
  const own = METRICS[kind].unitCode;
  const measure = MEASURES[kind];
  return measure ? convertUnit(value, own, unit, measure) : value;
}
/** Wide limits, in stored units. A reading outside them is more likely a slip than a fact. */
const USUAL: Record<MetricKind, readonly [number, number]> = {
  steps: [1, 100_000],
  heartRate: [25, 250],
  sleep: [5 * 60, 20 * 3600],
  weight: [2, 350],
  systolic: [50, 260],
  diastolic: [25, 180],
  glucose: [1.5, 35],
  temperature: [33, 43],
  oxygen: [60, 100],
  height: [40, 230],
};
export function isUnusual(kind: MetricKind, value: number): boolean {
  const [least, most] = USUAL[kind];
  return value < least || value > most;
}
/**
 * Whole days in the browser's time zone, ending with the day of `now`, or `back` as many days
 * before that.
 */
export function metricRange(range: "7d" | "30d" | "1y", now: Date, back = 0): Range {
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 365;
  return { start: shift(now, 1 - days * (back + 1)), end: shift(now, 1 - days * back) };
}
/** Readings from a file have the same address each time that file is imported. */
const IMPORTED = /#(?:apple|csv|fhir)-[^#]*$/;
export const isImported = ({ iri }: Pick<Measurement, "iri">) => IMPORTED.test(iri);
/** Sleep from Apple Health keeps its start time through a Health FHIR export and restore. */
const SLEEP_START = /#(?:apple|fhir-start)-[^#]*$/;
export const startsAsleep = ({ iri }: Pick<Measurement, "iri">) => SLEEP_START.test(iri);
const HOUR = 3_600_000;
const EVENING = 18;
const SAME_NIGHT = 4 * HOUR;
/**
 * The day each sleep reading counts towards: the one it ended on, the morning somebody woke. An
 * imported night comes in stretches, so one that ends in the evening goes with the stretch that
 * follows it within four hours; an afternoon nap, or a day's sleep after a night shift, does not.
 */
export function sleepDays(
  entries: readonly Measurement[],
  timeZone = localZone(),
): Map<Measurement, string> {
  const dayOf = createBucketer({ period: "day", timeZone });
  const hourOf = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" });
  const days = new Map<Measurement, string>();
  let next: { start: number; day: string } | undefined;
  const latestFirst = entries
    .filter(startsAsleep)
    .sort((a, b) => b.at.getTime() - a.at.getTime() || b.value - a.value);
  for (const entry of latestFirst) {
    const start = entry.at.getTime();
    // An imported stretch lasts from its start for as long as was slept.
    const end = Math.round(start + entry.value * 1000);
    const continues =
      next && next.start - end <= SAME_NIGHT && Number(hourOf.format(end)) >= EVENING;
    const day = next && continues ? next.day : dayOf(end);
    days.set(entry, day);
    next = { start, day };
  }
  for (const entry of entries) if (!days.has(entry)) days.set(entry, dayOf(entry.at.getTime()));
  return days;
}
const EDITED = " (edited in Health)";
/** What the source of a reading from a file says once its value or time was corrected. */
export const editedSource = (source: string) => `${source}${EDITED}`;
/** Whether an imported reading was corrected since: its file no longer has the last word. */
export const isEdited = ({ source }: Pick<Measurement, "source">) => source.endsWith(EDITED);
/** The device or file that a reading came from; for a corrected one, the one that recorded it. */
export const recordedBy = (entry: Pick<Measurement, "source">) =>
  isEdited(entry) ? entry.source.slice(0, -EDITED.length) : entry.source;
/** Kept as the note of a reading from a file that gives its day alone. */
export const NO_TIME = "Time not recorded";
/** Noon of a day's total from a file, the only sign that the file gave no time for it. */
const FROM_CSV = /#csv-[^#]*$/;
const isNoon = (at: Date) => at.getTime() === new Date(at).setHours(12, 0, 0, 0);
/** Whether only the day is known. The noon it is kept at is then nobody's time to show or send. */
export const isUntimed = ({
  iri,
  kind,
  at,
  note,
  untimed,
}: Pick<Measurement, "iri" | "kind" | "at" | "note" | "untimed">): boolean =>
  untimed === true || note === NO_TIME || (METRICS[kind].sum && FROM_CSV.test(iri) && isNoon(at));
/**
 * Steps and sleep, each with the day it counts towards. A phone and a watch both count the same
 * walk, so a day has one source: the one with the highest total. What that source recorded in
 * parts, however many, still adds up. `overlapping` is how many days had another source as well.
 */
export function oneSourceADay(
  entries: readonly Measurement[],
  kind: "steps" | "sleep",
  timeZone = localZone(),
): { counted: Map<Measurement, string>; overlapping: number } {
  const nights = kind === "sleep" ? sleepDays(entries, timeZone) : null;
  const dayOf = createBucketer({ period: "day", timeZone });
  const days = new Map<string, Map<string, { total: number; own: Measurement[] }>>();
  for (const entry of entries) {
    const day = nights?.get(entry) ?? dayOf(entry.at.getTime());
    const sources = days.get(day) ?? new Map<string, { total: number; own: Measurement[] }>();
    days.set(day, sources);
    // A corrected reading is still one of those its device or file gave.
    const source = recordedBy(entry);
    const found = sources.get(source) ?? { total: 0, own: [] };
    sources.set(source, found);
    found.total += entry.value;
    found.own.push(entry);
  }
  const counted = new Map<Measurement, string>();
  let overlapping = 0;
  for (const [day, sources] of days) {
    if (sources.size > 1) overlapping++;
    const most = [...sources.values()].reduce((best, next) =>
      next.total > best.total ? next : best,
    );
    for (const entry of most.own) counted.set(entry, day);
  }
  return { counted, overlapping };
}
/**
 * Days and weeks are the reader's own: a late walk belongs to the day it was taken. A week of a
 * daily total is the average of its days, so a week that is still going reads like the others.
 * Every reading is in `entries`; for a daily total, one source a day is in the buckets.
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
  const total = kind === "steps" || kind === "sleep" ? oneSourceADay(sorted, kind, timeZone) : null;
  // A total counts towards a day worked out above, held as that day's noon in UTC.
  const samples = total
    ? [...total.counted].map(([{ value }, day]) => ({
        timestamp: Date.parse(`${day}T12:00:00Z`),
        value: displayValue(kind, value),
      }))
    : sorted.map(({ at, value }) => ({ timestamp: at.getTime(), value }));
  const days = aggregateObservations(
    samples,
    { period: sum ? "day" : period, timeZone: total ? "UTC" : timeZone },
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
    /** Day totals before averaging a week, so goal counts never compare a week to a day. */
    days,
    /** Days of a daily total that more than one source recorded. */
    overlapping: total?.overlapping ?? 0,
    latest: sorted[0],
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    average: values.length
      ? values.reduce((total, value) => total + value, 0) / values.length
      : null,
  };
}
/**
 * The readings that count in these days. A stretch of sleep counts on the day somebody woke, so one
 * from the evening before the first day does, and one from the last evening may not.
 */
export function withinDays(
  entries: readonly Measurement[],
  kind: MetricKind,
  { start, end }: Range,
): Measurement[] {
  if (kind !== "sleep") return entries.filter(({ at }) => at >= start && at < end);
  const [first, after] = [diaryDay(start), diaryDay(end)];
  const days = sleepDays(entries);
  return entries.filter((entry) => {
    const day = days.get(entry) as string;
    return day >= first && day < after;
  });
}
export async function loadMetric(
  store: HealthStore,
  kind: MetricKind,
  range: Range,
  period: "day" | "week" = "day",
) {
  /** Readings in the range whose unit Health can't convert. */
  const leftOut: string[] = [];
  const foreign = (iri: string, at: Date) => {
    if (at >= range.start && at < range.end) leftOut.push(iri);
  };
  if (kind !== "sleep")
    return { ...summarizeMetric(await store.metric(kind, range, foreign), kind, period), leftOut };
  // The first night began the evening before the range does, and only the rest of the last evening's
  // night shows that it belongs to the day after.
  const entries = await store.metric(
    kind,
    { start: shift(range.start, -1), end: shift(range.end, 1) },
    foreign,
  );
  return { ...summarizeMetric(withinDays(entries, kind, range), kind, period), leftOut };
}
export async function readShard(store: HealthStore, path: string) {
  try {
    return await store.read(path);
  } catch (error) {
    if (error instanceof RdfFetchError && error.status === 404) return null;
    throw error;
  }
}
const ATTEMPTS = 4;
type MaybePromise<T> = T | Promise<T>;
/**
 * One month's document, changed by re-reading it whenever somebody else wrote it first, so what
 * another device saved at the same moment is kept rather than overwritten. `edit` says whether
 * there is anything to write, or returns the document to write instead; `folder` is made first when it is one that opening Health doesn't.
 */
export async function changeShard(
  store: HealthStore,
  path: string,
  edit: (document: HealthDocument) => MaybePromise<boolean | HealthDocument>,
  {
    folder,
    ...options
  }: WriteChecks &
    Pick<WriteOptions, "onUnconfirmed"> & {
      folder?: "doses/";
    } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    options.onAttempt?.();
    const found = await readShard(store, path);
    let condition: Precondition = { create: true };
    if (found) {
      if (!found.etag) throw new TypeError("A strong ETag is required");
      condition = { etag: found.etag };
    }
    const document = found?.document ?? emptyHealthDocument();
    const edited = await edit(document);
    if (!edited) return;
    await store.initialize();
    if (!found && folder) await store.ensureFolder(folder);
    try {
      await store.write(path, edited === true ? document : edited, condition, options);
      return;
    } catch (error) {
      const raced = error instanceof HealthIoError && error.status === 412;
      if (!raced || attempt === ATTEMPTS) throw error;
    }
  }
}
/**
 * Read each monthly document once, sharing it across all dashboard cards. `foreign` is told of
 * each reading that is left out because Health can't convert its unit.
 */
export async function loadMeasurements(
  store: HealthStore,
  range: Range,
  foreign: (iri: string, at: Date) => void = () => {},
): Promise<Measurement[]> {
  const entries: Measurement[] = [];
  const shards = await mapConcurrent(
    monthKeys(range),
    (key) => readShard(store, `observations/${key}.ttl`),
    12,
  );
  for (const shard of shards) {
    if (shard)
      entries.push(
        ...measurementsOfKinds(
          shard.document,
          Object.keys(METRICS) as MetricKind[],
          range,
          foreign,
        ),
      );
  }
  return entries;
}
export const MANUAL = "Manual entry";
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
    source: MANUAL,
    ...(note === undefined ? {} : { note }),
  });
}
