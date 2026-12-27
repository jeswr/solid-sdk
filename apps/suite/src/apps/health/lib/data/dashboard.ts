// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { localZone, shift } from "../diary-time";
import type { Measurement, MetricKind } from "../model";
import { createBucketer } from "../stats/buckets";
import { CATALOGUE, type MetricId, summarizeMetric } from "./metrics";

/** How far back the summary looks: two months of weekly readings and a month-on-month weight. */
export const DASHBOARD_DAYS = 60;
export interface DayValue {
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  /** In display units (hours for sleep), or null when nothing was recorded. */
  value: number | null;
}
export interface PressureReading {
  at: Date;
  systolic: number;
  diastolic: number | null;
}
export function dashboardRange(now: Date) {
  return { start: shift(now, 1 - DASHBOARD_DAYS), end: new Date(now.getTime() + 1) };
}
export const average = (values: readonly number[]) =>
  values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;

/** Daily values for `count` local days, the last of them `ending` days after today. */
export function dailyValues(
  entries: readonly Measurement[],
  kind: MetricKind,
  now: Date,
  count: number,
  ending = 0,
): DayValue[] {
  return daysOf(summarizeMetric(entries, kind, "day"), now, count, ending);
}
/** Days of one summary, which several spans can share. */
function daysOf(
  { buckets }: Pick<ReturnType<typeof summarizeMetric>, "buckets">,
  now: Date,
  count: number,
  ending = 0,
): DayValue[] {
  const dayOf = createBucketer({ period: "day", timeZone: localZone() });
  const byDay = new Map(buckets.map((bucket) => [bucket.key, bucket.value]));
  return Array.from({ length: count }, (_, index) => {
    const day = dayOf(shift(now, ending - count + 1 + index).getTime());
    return { day, value: byDay.get(day) ?? null };
  });
}
/** Daily metrics need a few days on both sides before two weeks can be compared. */
export const FEWEST_DAYS: Record<MetricId, number> = {
  steps: 3,
  heartRate: 3,
  sleep: 3,
  weight: 1,
  "blood-pressure": 1,
  glucose: 3,
  temperature: 1,
  oxygen: 3,
  height: 1,
};
/** Not everybody measures these, so the summary has no empty card for them. */
const WHEN_RECORDED: ReadonlySet<MetricId> = new Set([
  "glucose",
  "temperature",
  "oxygen",
  "height",
]);
/** The cards that belong on the summary. */
export const cardsToShow = (cards: readonly DashboardCard[]): DashboardCard[] =>
  cards.filter(({ id, latest }) => latest || !WHEN_RECORDED.has(id));
/**
 * What the summary shows for each metric. Weeks are compared like with like: today's steps
 * are still being counted, so steps compare the last seven finished days with the seven before.
 */
export function buildDashboard(entries: readonly Measurement[], now: Date) {
  return CATALOGUE.map((metric) => {
    const kind: MetricKind = metric.kinds[0];
    const observations = entries.filter((entry) =>
      (metric.kinds as readonly MetricKind[]).includes(entry.kind),
    );
    const all = observations.filter((entry) => entry.kind === kind);
    const summary = summarizeMetric(all, kind, "day");
    const partial = kind === "steps" ? -1 : 0;
    const known = (days: DayValue[]) =>
      days.flatMap(({ value }) => (value === null ? [] : [value]));
    const recent = known(daysOf(summary, now, 7, partial));
    const before = known(daysOf(summary, now, 7, partial - 7));
    const comparable =
      recent.length >= FEWEST_DAYS[metric.id] && before.length >= FEWEST_DAYS[metric.id];
    const recentAverage = average(recent);
    const previousAverage = average(before);
    const pressure: PressureReading[] =
      metric.id === "blood-pressure"
        ? all
            .map((entry) => ({
              at: entry.at,
              systolic: entry.value,
              diastolic:
                observations.findLast(
                  (other) =>
                    other.kind === "diastolic" && other.at.getTime() === entry.at.getTime(),
                )?.value ?? null,
            }))
            .sort((a, b) => a.at.getTime() - b.at.getTime())
        : [];
    const week = daysOf(summary, now, 7);
    return {
      ...metric,
      observations,
      entries: all,
      latest: summary.latest,
      /** Today's total or average; null until something is recorded today. */
      today: (week.at(-1) as DayValue).value,
      week,
      month: daysOf(summary, now, 30),
      pressure,
      recent,
      average: recentAverage,
      previousAverage: comparable ? previousAverage : null,
      /** Percent, or null when there is too little to compare. */
      change:
        comparable && recentAverage !== null && previousAverage
          ? ((recentAverage - previousAverage) / previousAverage) * 100
          : null,
    };
  });
}
export type DashboardCard = ReturnType<typeof buildDashboard>[number];
