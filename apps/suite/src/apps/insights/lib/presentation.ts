// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type AlignedPoint,
  beyondChance,
  calendarDay,
  dailySeries,
  type Finding,
  insights,
  laggedCorrelation,
  mean,
  robustSummary,
  type Series,
  shiftDay,
  weekdayAggregation,
} from "@jeswr/suite-insights";
import { formatDays } from "@/lib/dates";
import { metric } from "./metrics";
import { restsOnSpell } from "./spell";

/**
 * One value for each whole day, so today's half-finished count is never compared with a full day.
 * What is counted (spending, plays) had none on a day without a record, from the first one to
 * the last. Later days are unknown, unless the record is kept as things happen.
 */
export function wholeDays(series: Series, now: Date, timeZone: string): Series {
  const today = calendarDay(now, timeZone);
  const all = dailySeries(series.points, timeZone, series.aggregation);
  const recorded = all.filter((p) => p.day < today);
  const points = recorded.map((p) => ({ at: p.day, value: p.value as number }));
  const first = recorded[0]?.day;
  const { total, current } = metric(series);
  if (!first || !total) return { ...series, points };
  const values = new Map(points.map((p) => [p.at, p.value]));
  const filled: typeof points = [];
  const end = current ? today : (all.at(-1)?.day as string);
  for (let day = first; day < today && day <= end; day = shiftDay(day, 1))
    filled.push({ at: day, value: values.get(day) ?? 0 });
  return { ...series, points: filled };
}
/** Every series with a whole day on record, ready to compare. */
export function availableSeries(
  sources: readonly { series: Series[] }[],
  now: Date,
  timeZone: string,
): Series[] {
  return sources
    .flatMap((s) => s.series)
    .map((s) => wholeDays(s, now, timeZone))
    .filter((s) => s.points.length > 0);
}
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** Days with a record from `start` up to, and not including, `end`. */
function between(series: Series, timeZone: string, start: string, end: string): number[] {
  return dailySeries(series.points, timeZone, series.aggregation)
    .filter((p) => p.day >= start && p.day < end)
    .map((p) => p.value as number);
}

/** The seven days that end `back` weeks before yesterday, by their first and last day. */
export function weekDays(now: Date, timeZone: string, back: number) {
  const end = shiftDay(calendarDay(now, timeZone), -7 * back - 1);
  return { from: shiftDay(end, -6), to: end };
}
/** How many weeks back there is still something recorded. */
export function weeksBack(series: readonly Series[], now: Date, timeZone: string): number {
  const first = series
    .flatMap((s) => dailySeries(s.points, timeZone, s.aggregation)[0]?.day ?? [])
    .sort()[0];
  let back = 0;
  while (first && weekDays(now, timeZone, back).from > first) back++;
  return back;
}
/**
 * The last seven whole days, or those `back` weeks earlier, beside the seven before, so both hold
 * every weekday once. A total whose records stop part-way is compared with the same days of the
 * week before. A weekly average needs at least three days on each side to tell a change.
 */
export function lastSevenDays(series: Series, now: Date, timeZone: string, back = 0) {
  const today = shiftDay(calendarDay(now, timeZone), -7 * back);
  const start = shiftDay(today, -7);
  const recent = between(series, timeZone, start, today);
  const { total } = metric(series);
  const partial = total && recent.length > 0 && recent.length < 7;
  const before = between(
    series,
    timeZone,
    shiftDay(today, -14),
    partial ? shiftDay(start, recent.length - 7) : start,
  );
  const sum = (values: number[]) =>
    values.length ? (mean(values) as number) * (total ? values.length : 1) : null;
  const value = sum(recent);
  const previous = sum(before);
  return {
    value,
    days: recent.length,
    delta:
      value === null ||
      previous === null ||
      (total ? before.length < recent.length : Math.min(recent.length, before.length) < 3)
        ? null
        : value - previous,
  };
}
/** "Up 960 steps on the week before", or that nothing changed worth a number. */
export function changeText(series: Series, delta: number): string {
  const { format, amount = format } = metric(series);
  const size = amount(Math.abs(delta));
  if (size === amount(0)) return "Same as the week before";
  return `${delta > 0 ? "Up" : "Down"} ${size} on the week before`;
}

/** How much one day carries over into the next, from 0 (not at all) to 1. */
function carryOver(values: readonly number[]): number {
  const centre = mean(values) as number;
  const spread = values.reduce((sum, v) => sum + (v - centre) ** 2, 0);
  const next = values
    .slice(1)
    .reduce((sum, v, i) => sum + (v - centre) * ((values[i] as number) - centre), 0);
  return spread > 0 ? Math.min(0.99, Math.max(0, next / spread)) : 0;
}
/**
 * Whether two groups' averages differ by more than chance would plausibly give among `among`
 * looks like this one (Welch's t, brought to a normal score, with a Bonferroni correction). Days
 * that carry over into the next say less than separate ones, so they count for fewer.
 */
function clearlyApart(a: readonly number[], b: readonly number[], among: number): boolean {
  const [x, y] = [mean(a) as number, mean(b) as number];
  const variance = (values: readonly number[], centre: number) =>
    values.reduce((sum, v) => sum + (v - centre) ** 2, 0) / (values.length - 1);
  const count = (values: readonly number[]) => {
    const carried = carryOver(values);
    return (values.length * (1 - carried)) / (1 + carried);
  };
  const [m, n] = [count(a), count(b)];
  const freedom = Math.min(m, n) - 1;
  const error = variance(a, x) / m + variance(b, y) / n;
  if (freedom < 1 || error === 0) return false;
  const squared = freedom * Math.log(1 + (x - y) ** 2 / error / freedom);
  return among * Math.exp(-squared / 2) <= 0.05;
}
export interface Notice {
  id: string;
  seriesId: string;
  kind: "up" | "down" | "weekday";
  text: string;
}
const WINDOW = 30;
/** Fewer days than this on either side of a month say little about a change. */
const WINDOW_DAYS = 14;
/** The last thirty whole days, and the thirty before them. */
function twoMonths(series: Series, now: Date, timeZone: string) {
  const today = calendarDay(now, timeZone);
  const start = shiftDay(today, -WINDOW);
  const recent = between(series, timeZone, start, today);
  const before = between(series, timeZone, shiftDay(today, -2 * WINDOW), start);
  return { recent, before, enough: recent.length >= WINDOW_DAYS && before.length >= WINDOW_DAYS };
}
/** Whether a lasting change could be told by now, so that silence means there was none. */
export const longEnough = (series: Series, now: Date, timeZone: string) =>
  twoMonths(series, now, timeZone).enough;
/** Fewer weeks than this say little about any one weekday. */
const WEEKS = 8;
const WEEKDAY_PAIRS = 21;
/**
 * Plain sentences about one series: a lasting change, and a weekday that stands out. `among` is
 * how many series are being looked at, since something always stands out if one looks at enough.
 */
export function notices(series: Series, now: Date, timeZone: string, among = 1): Notice[] {
  const words = metric(series);
  const today = calendarDay(now, timeZone);
  const found: Notice[] = [];
  const { recent, before, enough } = twoMonths(series, now, timeZone);
  if (enough && clearlyApart(recent, before, among)) {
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
  const weekdays = weekdayAggregation(daily).filter((b) => b.n >= WEEKS);
  if (weekdays.length === 7) {
    const order = [...weekdays].sort((a, b) => (b.value as number) - (a.value as number));
    const top = order[0] as (typeof order)[number];
    const bottom = order[6] as (typeof order)[number];
    const on = (id: string) =>
      daily
        .filter((p) => String(new Date(`${p.day}T00:00:00Z`).getUTCDay()) === id)
        .map((p) => p.value as number);
    if (clearlyApart(on(top.id), on(bottom.id), among * WEEKDAY_PAIRS))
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
function splitDays(pairs: readonly AlignedPoint[]) {
  const middle = robustSummary(pairs.map((p) => p.x as number)).median as number;
  const side = (high: boolean) =>
    pairs.filter((p) => (p.x as number) > middle === high).map((p) => p.y as number);
  const [high, low] = [side(true), side(false)];
  if (high.length < MINIMUM_GROUP || low.length < MINIMUM_GROUP) return null;
  return { middle, above: mean(high) as number, below: mean(low) as number };
}
const reversed = (pairs: readonly AlignedPoint[]) =>
  pairs.map((p) => ({ day: p.day, x: p.y, y: p.x }));

/**
 * Apply the same five per cent display threshold as the weekday bars. Check both directions
 * so swapping the measures cannot turn a negligible difference into a recommendation.
 */
function smallDifference(pairs: readonly AlignedPoint[]) {
  return [splitDays(pairs), splitDays(reversed(pairs))].some(
    (split) =>
      split &&
      Math.abs(split.above - split.below) <=
        SAME * Math.max(Math.abs(split.above), Math.abs(split.below)),
  );
}
/** `y` on the days when `x` was above its median, beside the other days. */
export function compareDays(
  x: Series,
  y: Series,
  pairs: readonly AlignedPoint[],
  lagDays: number,
): Comparison | null {
  // Tell it forwards in time: the earlier series is the one that splits the days.
  if (lagDays < 0) return compareDays(y, x, reversed(pairs), -lagDays);
  const split = splitDays(pairs);
  if (!split) return null;
  const { middle, above, below } = split;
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
/** The links to tell of, strongest first, without those that one spell of days accounts for. */
export function steadyFindings(
  series: readonly Series[],
  timeZone: string,
  limit = Number.POSITIVE_INFINITY,
): Finding[] {
  return insights(series, { timeZone, limit: Number.POSITIVE_INFINITY })
    .filter((finding) => !restsOnSpell(finding.pairs) && !smallDifference(finding.pairs))
    .slice(0, limit);
}
export function describeFinding(finding: Finding, series: readonly Series[]) {
  const x = series.find((s) => s.id === finding.xId);
  const y = series.find((s) => s.id === finding.yId);
  const comparison = x && y && compareDays(x, y, finding.pairs, finding.lagDays);
  return comparison && !smallDifference(finding.pairs) ? { x, y, ...comparison } : null;
}
export interface Link {
  partner: Series;
  /** How many days later the partner's day is. */
  lagDays: number;
  title: string;
  verdict: string;
}
/**
 * Everything one series was compared with: what goes with it, strongest first, what doesn't, and
 * what has too few days in common to say.
 */
export function goesWith(
  subject: Series,
  series: readonly Series[],
  findings: readonly Finding[],
  timeZone: string,
): { links: Link[]; none: Series[]; tooFew: Series[] } {
  const links = findings.flatMap((finding): Link[] => {
    const first = finding.xId === subject.id;
    if (!first && finding.yId !== subject.id) return [];
    const told = describeFinding(finding, series);
    if (!told) return [];
    const { coefficient, n } = finding.correlation;
    return [
      {
        partner: first ? told.y : told.x,
        lagDays: first || finding.lagDays === 0 ? finding.lagDays : -finding.lagDays,
        title: told.title,
        verdict: `${pairVerdict(coefficient, n)} ${n} days`,
      },
    ];
  });
  const left = series.filter((s) => s !== subject && !links.some((link) => link.partner === s));
  // The list above leaves out a pair whose days can't be split evenly. Compare still shows such a
  // link, so it must not be said here that there is none.
  const rest = left.filter((partner) => {
    for (const lagDays of [0, 1, -1]) {
      const result = laggedCorrelation(subject, partner, timeZone, lagDays);
      const { linked, verdict } = pickedPair(result, lagDays, series.length);
      if (!linked) continue;
      const title = compareDays(subject, partner, result.pairs, lagDays)?.title;
      if (title)
        links.push({ partner, lagDays, title, verdict: `${verdict} ${result.pearson.n} days` });
      return false;
    }
    return true;
  });
  const days = (s: Series) =>
    new Set(dailySeries(s.points, timeZone, s.aggregation).map((p) => p.day));
  const own = days(subject);
  const enough = (s: Series) => [...days(s)].filter((day) => own.has(day)).length >= ENOUGH_BOTH;
  return { links, none: rest.filter(enough), tooFew: rest.filter((s) => !enough(s)) };
}
/** Days with both that a comparison needs. */
const ENOUGH_BOTH = 14;
/** Weekday averages closer than this look the same, and seven equal bars say nothing. */
const SAME = 0.05;
/** Said in place of seven bars that would look the same. Null where they differ. */
export function sameEveryWeekday(
  series: Series,
  weekdays: readonly { value: number | null }[],
): string | null {
  const { total, format } = metric(series);
  const values = weekdays.map((b) => b.value as number);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  if (total || values.length < 7 || high - low > SAME * Math.abs(high)) return null;
  const [from, to] = [format(low), format(high)];
  return `About the same every day of the week: ${from === to ? from : `from ${from} to ${to}`} on average.`;
}
/** How strong a link between two series is, in words. */
export function pairVerdict(coefficient: number | null, days: number): string {
  if (days < ENOUGH_BOTH)
    return `Only ${plural(days, "day")} ${days === 1 ? "has" : "have"} both. It takes at least 14 to compare.`;
  if (coefficient === null) return "One of these hardly changes, so there is nothing to compare.";
  const size = Math.abs(coefficient);
  if (size < 0.3) return "No clear link.";
  return size < 0.5 ? "A slight link." : size < 0.7 ? "A clear link." : "A strong link.";
}
/** The days apart that Overview looks at, and all that Compare offers. */
const NEAR = 1;
export const FURTHEST = 7;
/**
 * What Compare says about two series someone picked. It holds a link to the same test as Overview:
 * steady without drift, alike by rank, beyond chance among everything there is to compare, and
 * there without any one spell of days.
 */
export function pickedPair(
  { pairs, pearson, spearman }: ReturnType<typeof laggedCorrelation>,
  lagDays: number,
  among: number,
): { linked: boolean; verdict: string; why?: string } {
  const { coefficient, n } = pearson;
  const verdict = pairVerdict(coefficient, n);
  if (n < ENOUGH_BOTH || coefficient === null || Math.abs(coefficient) < 0.3)
    return { linked: false, verdict };
  const lags = 2 * (Math.abs(lagDays) <= NEAR ? NEAR : FURTHEST) + 1;
  const rank = spearman.coefficient ?? 0;
  const likely =
    Math.abs(rank) >= 0.3 &&
    Math.sign(rank) === Math.sign(coefficient) &&
    beyondChance(pairs, coefficient, ((among * (among - 1)) / 2) * lags);
  if (!likely)
    return {
      linked: false,
      verdict: "This could be chance.",
      why: "They move together a little, but a few odd days or a slow drift in both could look the same.",
    };
  const spell = restsOnSpell(pairs);
  if (spell)
    return {
      linked: false,
      verdict: "No steady link.",
      why: `Much of this comes from ${formatDays(spell.from, spell.to)}. On the other days they go together much less.`,
    };
  if (smallDifference(pairs))
    return {
      linked: false,
      verdict: "Little difference.",
      why: "The averages for one of these measures differ by 5% or less between the two groups of days.",
    };
  return { linked: true, verdict };
}
