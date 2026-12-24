// AUTHORED-BY Claude Opus 5.6
import { average } from "./dashboard";
import type { MetricId } from "./metrics";

export interface PeriodChange {
  /** The averages of the first and the last stretch of the period, in display units. */
  first: number;
  last: number;
  /** The days each average covers, as YYYY-MM-DD, both ends included. */
  firstDays: readonly [from: string, to: string];
  lastDays: readonly [from: string, to: string];
}
const DAY = 86_400_000;
const keyOf = (at: number) => new Date(at).toISOString().slice(0, 10);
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
 * How a measure went from its first readings in a period to its last, with the days each average
 * is about: readings may begin late in the period, or have stopped long before `today`. Null when there is too little at
 * either end, or when the two ends would share or touch days, which says nothing about a trend.
 */
export function periodChange(
  id: MetricId,
  buckets: readonly { key: string; value: number }[],
  weekly: boolean,
  today: string,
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
  // A bucket of a year is a week that begins on its key.
  const until = weekly ? end + 6 * DAY : end;
  return {
    first: average(first) as number,
    last: average(last) as number,
    firstDays: [keyOf(start), keyOf(start + span - DAY)],
    lastDays: [
      keyOf(end + DAY * (weekly ? 7 : 1) - span),
      keyOf(Math.min(until, Date.parse(today))),
    ],
  };
}
