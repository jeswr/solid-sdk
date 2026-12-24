// AUTHORED-BY Claude Opus 5.6
import { average } from "./dashboard";
import type { MetricId } from "./metrics";

export interface PeriodChange {
  /** The averages of the first and the last stretch of the period, in display units. */
  first: number;
  last: number;
}
const DAY = 86_400_000;
/** Days at each end that are compared: a week of a month, four weeks of a year. */
const stretch = (weekly: boolean) => (weekly ? 28 : 7);
/** A few days of a daily measure say little about a week; one weighing a week does. */
const FEWEST: Record<MetricId, number> = {
  steps: 3,
  heartRate: 3,
  sleep: 3,
  weight: 1,
  "blood-pressure": 1,
};
/**
 * How a measure went from the start of a period to its end. Null when there is too little at
 * either end, or when the two ends would share or touch days, which says nothing about a trend.
 */
export function periodChange(
  id: MetricId,
  buckets: readonly { key: string; value: number }[],
  weekly: boolean,
): PeriodChange | null {
  const days = buckets.map(({ key, value }) => ({ at: Date.parse(key), value }));
  const [start, end] = [days[0]?.at ?? 0, days.at(-1)?.at ?? 0];
  const span = stretch(weekly) * DAY;
  if (end - start < span * 2) return null;
  const values = (group: typeof days) => group.map(({ value }) => value);
  const first = values(days.filter(({ at }) => at < start + span));
  const last = values(days.filter(({ at }) => at > end - span));
  const fewest = weekly ? 1 : FEWEST[id];
  if (first.length < fewest || last.length < fewest) return null;
  return { first: average(first) as number, last: average(last) as number };
}
