// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { leastSquares } from "@jeswr/suite-charts/scale";
import {
  type AlignedPoint,
  alignDaily,
  alignDailyPoints,
  type DailyPoint,
  dailySeries,
  type Series,
} from "./series.js";
import { type Correlation, mean, pearson, robustSummary, spearman } from "./statistics.js";
export type Confidence = "low" | "moderate" | "high";
export function laggedCorrelation(x: Series, y: Series, timeZone: string, lagDays = 0) {
  const pairs = alignDaily(x.points, y.points, {
    timeZone,
    lagDays,
    xAggregation: x.aggregation,
    yAggregation: y.aggregation,
  });
  return correlations(pairs);
}
function correlations(pairs: AlignedPoint[]) {
  const a = pairs.map((p) => p.x as number);
  const b = pairs.map((p) => p.y as number);
  return { pairs, pearson: pearson(a, b), spearman: spearman(a, b) };
}
export function correlationVerdict(result: Correlation): string {
  if (result.n < 14)
    return `There are ${result.n} paired days; at least 14 are needed to show a finding.`;
  if (result.coefficient === null) return "These values do not vary enough to compare.";
  if (Math.abs(result.coefficient) < 0.3)
    return `There is no clear relationship in these ${result.n} paired days.`;
  return `These ${result.n} paired days show a ${result.strength} ${result.coefficient < 0 ? "negative" : "positive"} relationship; this does not establish cause and effect.`;
}
export interface Finding {
  id: string;
  xId: string;
  yId: string;
  lagDays: number;
  correlation: Correlation;
  rankCorrelation: Correlation;
  confidence: Confidence;
  description: string;
  pairs: AlignedPoint[];
}
/** What is left of each side once its straight-line drift over time is taken away. */
function withoutDrift(pairs: readonly AlignedPoint[], side: "x" | "y"): number[] {
  const points = pairs.map((p) => ({ x: Date.parse(p.day) / 86_400_000, y: p[side] as number }));
  const line = leastSquares(points) as { slope: number; intercept: number };
  return points.map((p) => p.y - line.slope * p.x - line.intercept);
}
/**
 * Upper bound on how often chance alone gives a coefficient this far from zero somewhere among
 * `comparisons` unrelated pairs (Fisher's transformation with a Bonferroni correction). `n` is the
 * number of separate observations: for days that carry over into the next, use `separateDays`.
 */
export function chanceBound(coefficient: number, n: number, comparisons: number): number {
  if (n <= 3) return 1;
  const z = Math.atanh(Math.min(1, Math.abs(coefficient))) * Math.sqrt(n - 3);
  return Math.min(1, comparisons * Math.exp((-z * z) / 2));
}
/**
 * How closely each day follows the one before, from 0 up to 1. Readings some days apart are compared
 * with their neighbours, and the likeness is spread over the days between: weight taken every other
 * day changes no faster than weight taken daily.
 */
function carryOver(at: readonly number[], residuals: readonly number[]): number {
  let shared = 0;
  let spread = 0;
  for (const [i, value] of residuals.entries()) {
    const before = residuals[i - 1];
    if (before === undefined) continue;
    shared += value * before;
    spread += (value * value + before * before) / 2;
  }
  if (shared <= 0) return 0;
  const gap = ((at.at(-1) as number) - (at[0] as number)) / (at.length - 1);
  return (shared / spread) ** (1 / gap);
}
/**
 * How many unrelated days would say as much about a link as these do (Bartlett). Two measures that
 * both change slowly, such as weight and resting heart rate, often move together by chance.
 */
export function separateDays(
  days: readonly string[],
  x: readonly number[],
  y: readonly number[],
): number {
  const at = days.map((day) => Date.parse(day) / 86_400_000);
  const both = carryOver(at, x) * carryOver(at, y);
  let shared = 0;
  for (const [i, a] of at.entries())
    for (let j = 0; j < i; j++) shared += both ** (a - (at[j] as number));
  return days.length ** 2 / (days.length + 2 * shared);
}
/** How much each value differs from the one before it. */
const steps = (values: readonly number[]): number[] =>
  values.slice(1).map((value, i) => value - (values[i] as number));
/**
 * Whether a link holds without the two series' drift over time, and is stronger than chance would
 * plausibly produce among `comparisons` looks like this one. `coefficient` is the link as measured.
 * Two things that each changed once at about the same time, such as a new job and a new gym, are not
 * linked by that: at least half of the link has to be there from one day to the next too. That is
 * told by rank, so one large step, or the two of a week away, count for no more than any other.
 */
export function beyondChance(
  pairs: readonly AlignedPoint[],
  coefficient: number,
  comparisons: number,
): boolean {
  if (pairs.length < 14) return false;
  const [restX, restY] = [withoutDrift(pairs, "x"), withoutDrift(pairs, "y")];
  const steady = pearson(restX, restY).coefficient;
  if (steady === null || Math.sign(steady) !== Math.sign(coefficient)) return false;
  const daily = spearman(steps(restX), steps(restY)).coefficient as number;
  if (daily * Math.sign(steady) < Math.abs(steady) / 2) return false;
  const days = separateDays(
    pairs.map((p) => p.day),
    restX,
    restY,
  );
  return chanceBound(Math.min(Math.abs(steady), Math.abs(coefficient)), days, comparisons) <= 0.05;
}
/**
 * Exploratory ranking: strongest lag per unordered pair, with at least 14 paired days. A pair is
 * reported only if it holds without the two series' drift over time, and is stronger than chance
 * would plausibly produce among all the pairs and lags compared.
 */
export function insights(
  series: readonly Series[],
  options: { timeZone: string; lags?: readonly number[]; limit?: number },
): Finding[] {
  const findings: Finding[] = [];
  const daily = series.map((s) => dailySeries(s.points, options.timeZone, s.aggregation));
  const lags = new Set(options.lags ?? [-1, 0, 1]);
  const comparisons = ((series.length * (series.length - 1)) / 2) * lags.size;
  for (let i = 0; i < series.length; i++) {
    for (let j = i + 1; j < series.length; j++) {
      const x = series[i] as Series;
      const y = series[j] as Series;
      for (const lagDays of lags) {
        const result = correlations(
          alignDailyPoints(daily[i] as DailyPoint[], daily[j] as DailyPoint[], { lagDays }),
        );
        const r = result.pearson;
        const rank = result.spearman.coefficient;
        if (
          r.n < 14 ||
          r.coefficient === null ||
          Math.abs(r.coefficient) < 0.3 ||
          rank === null ||
          Math.abs(rank) < 0.3 ||
          Math.sign(rank) !== Math.sign(r.coefficient)
        )
          continue;
        const threshold = robustSummary(result.pairs.map((p) => p.x as number)).median as number;
        const high = result.pairs
          .filter((p) => (p.x as number) > threshold)
          .map((p) => p.y as number);
        const low = result.pairs
          .filter((p) => (p.x as number) <= threshold)
          .map((p) => p.y as number);
        if (high.length < 7 || low.length < 7) continue;
        if (!beyondChance(result.pairs, r.coefficient, comparisons)) continue;
        const diff = (mean(high) as number) - (mean(low) as number);
        const format = (v: number) =>
          new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(v);
        const confidence = r.n >= 60 ? "high" : r.n >= 30 ? "moderate" : "low";
        findings.push({
          id: JSON.stringify([x.id, y.id, lagDays]),
          xId: x.id,
          yId: y.id,
          lagDays,
          correlation: r,
          rankCorrelation: result.spearman,
          confidence,
          pairs: result.pairs,
          description: `On days with ${sentenceLabel(x.label)} above ${format(threshold)} ${x.unit}, ${sentenceLabel(y.label)} ${lagDays === 0 ? "on the same day" : `${Math.abs(lagDays)} day${Math.abs(lagDays) === 1 ? "" : "s"} ${lagDays > 0 ? "later" : "earlier"}`} averaged ${format(Math.abs(diff))} ${y.unit} ${diff < 0 ? "less" : "more"} than on other observed days (n=${r.n}, ${r.strength}).`,
        });
      }
    }
  }
  const seenPairs = new Set<string>();
  return findings
    .sort(
      (a, b) =>
        Math.abs(b.correlation.coefficient as number) * Math.sqrt(b.correlation.n) -
          Math.abs(a.correlation.coefficient as number) * Math.sqrt(a.correlation.n) ||
        a.id.localeCompare(b.id),
    )
    .filter(({ xId, yId }) => {
      const pair = JSON.stringify([xId, yId].sort());
      if (seenPairs.has(pair)) return false;
      seenPairs.add(pair);
      return true;
    })
    .slice(0, options.limit ?? 6);
}

/** Sentence-case the first word, preserving initialisms and currency codes. */
function sentenceLabel(label: string): string {
  return label.replace(/^([A-Z])(?=[a-z])/u, (letter) => letter.toLowerCase());
}
