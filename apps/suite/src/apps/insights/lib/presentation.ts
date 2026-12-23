// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  type AlignedPoint,
  calendarDay,
  dailySeries,
  type Finding,
  mean,
  robustSummary,
  type Series,
  shiftDay,
  weekdayAggregation,
} from "@jeswr/suite-insights";
import { metric } from "./metrics";

export function availableSeries(sources: readonly { series: Series[] }[]) {
  return sources.flatMap((s) => s.series).filter((s) => s.points.length > 0);
}
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** Days with a record from `start` up to, and not including, `end`. */
function between(series: Series, timeZone: string, start: string, end: string): number[] {
  return dailySeries(series.points, timeZone, series.aggregation)
    .filter((p) => p.day >= start && p.day < end)
    .map((p) => p.value as number);
}

/** The last seven whole days beside the seven before, so both hold every weekday once. */
export function lastSevenDays(series: Series, now: Date, timeZone: string) {
  const today = calendarDay(now, timeZone);
  const start = shiftDay(today, -7);
  const recent = between(series, timeZone, start, today);
  const before = between(series, timeZone, shiftDay(today, -14), start);
  const { total } = metric(series);
  // A total counts what was recorded; an average leaves unrecorded days out.
  const sum = (values: number[]) =>
    values.length ? (mean(values) as number) * (total ? values.length : 1) : null;
  const value = sum(recent);
  const previous = sum(before);
  return {
    value,
    days: recent.length,
    delta: value === null || previous === null ? null : value - previous,
  };
}
/** "Up 960 steps on the week before", or that nothing changed worth a number. */
export function changeText(series: Series, delta: number): string {
  const { format, amount = format } = metric(series);
  const size = amount(Math.abs(delta));
  if (size === amount(0)) return "Same as the week before";
  return `${delta > 0 ? "Up" : "Down"} ${size} on the week before`;
}

/** How far apart two groups' means are, in standard errors. Needs a spread to compare with. */
function separation(a: readonly number[], b: readonly number[]): number {
  const [x, y] = [mean(a) as number, mean(b) as number];
  const variance = (values: readonly number[], centre: number) =>
    values.reduce((sum, v) => sum + (v - centre) ** 2, 0) / Math.max(1, values.length - 1);
  const error = Math.sqrt(variance(a, x) / a.length + variance(b, y) / b.length);
  return error > 0 ? Math.abs(x - y) / error : 0;
}
/** Three standard errors: about one chance result in 370, or in 18 over a week's 21 pairs of days. */
const CLEAR = 3;
export interface Notice {
  id: string;
  seriesId: string;
  kind: "up" | "down" | "weekday";
  text: string;
}
const WINDOW = 30;
/** Plain sentences about one series: a lasting change, and a weekday that stands out. */
export function notices(series: Series, now: Date, timeZone: string): Notice[] {
  const words = metric(series);
  const today = calendarDay(now, timeZone);
  const found: Notice[] = [];
  const start = shiftDay(today, -WINDOW);
  const recent = between(series, timeZone, start, today);
  const before = between(series, timeZone, shiftDay(today, -2 * WINDOW), start);
  if (recent.length >= 14 && before.length >= 14 && separation(recent, before) >= CLEAR) {
    const [now30, then30] = [mean(recent) as number, mean(before) as number];
    found.push({
      id: `${series.id}:change`,
      seriesId: series.id,
      kind: now30 > then30 ? "up" : "down",
      text: `${sentence(now30 > then30 ? words.more : words.less)} than a month ago: ${words.format(now30)}${words.daily} over the last 30 days, and ${words.format(then30)} over the 30 before.`,
    });
  }
  const daily = dailySeries(series.points, timeZone, series.aggregation).filter(
    (p) => p.day < today,
  );
  const weekdays = weekdayAggregation(daily).filter((b) => b.n >= 4);
  if (weekdays.length === 7) {
    const order = [...weekdays].sort((a, b) => (b.value as number) - (a.value as number));
    const top = order[0] as (typeof order)[number];
    const bottom = order[6] as (typeof order)[number];
    const on = (id: string) =>
      daily
        .filter((p) => String(new Date(`${p.day}T00:00:00Z`).getUTCDay()) === id)
        .map((p) => p.value as number);
    if (separation(on(top.id), on(bottom.id)) >= CLEAR)
      found.push({
        id: `${series.id}:weekday`,
        seriesId: series.id,
        kind: "weekday",
        text: `${sentence(words.most)} on ${top.label}s: ${words.format(top.value as number)} on average, against ${words.format(bottom.value as number)} on ${bottom.label}s.`,
      });
  }
  return found;
}

export interface Comparison {
  title: string;
  /** The days split at the first series' median, and the second series' average on each side. */
  groups: { label: string; value: number; text: string }[];
}
const MINIMUM_GROUP = 5;
/** `y` on the days when `x` was above its median, beside the other days. */
export function compareDays(
  x: Series,
  y: Series,
  pairs: readonly AlignedPoint[],
  lagDays: number,
): Comparison | null {
  // Tell it forwards in time: the earlier series is the one that splits the days.
  if (lagDays < 0)
    return compareDays(
      y,
      x,
      pairs.map((p) => ({ day: p.day, x: p.y, y: p.x })),
      -lagDays,
    );
  const middle = robustSummary(pairs.map((p) => p.x as number)).median as number;
  const side = (high: boolean) =>
    pairs.filter((p) => (p.x as number) > middle === high).map((p) => p.y as number);
  const [high, low] = [side(true), side(false)];
  if (high.length < MINIMUM_GROUP || low.length < MINIMUM_GROUP) return null;
  const [above, below] = [mean(high) as number, mean(low) as number];
  const [a, b] = [metric(x), metric(y)];
  const when =
    lagDays === 0 ? "on days" : lagDays === 1 ? "the day after" : `${plural(lagDays, "day")} after`;
  const limit = a.format(middle);
  const group = (label: string, value: number) => ({ label, value, text: b.format(value) });
  return {
    title: sentence(`${above >= below ? b.more : b.less} ${when} ${a.more}`),
    groups: [group(`Over ${limit}`, above), group(`Up to ${limit}`, below)],
  };
}
export function describeFinding(finding: Finding, series: readonly Series[]) {
  const x = series.find((s) => s.id === finding.xId);
  const y = series.find((s) => s.id === finding.yId);
  const comparison = x && y && compareDays(x, y, finding.pairs, finding.lagDays);
  return comparison ? { x, y, ...comparison } : null;
}
/** What Explore says about any two series, linked or not. */
export function pairVerdict(coefficient: number | null, days: number): string {
  if (days < 14)
    return `Only ${plural(days, "day")} ${days === 1 ? "has" : "have"} both. It takes at least 14 to compare.`;
  if (coefficient === null) return "One of these hardly changes, so there is nothing to compare.";
  const size = Math.abs(coefficient);
  if (size < 0.3) return "No clear link.";
  return size < 0.5 ? "A slight link." : size < 0.7 ? "A clear link." : "A strong link.";
}
