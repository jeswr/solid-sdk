// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  calendarDay,
  dailySeries,
  laggedCorrelation,
  mean,
  robustSummary,
  rollingAverage,
  type Series,
  shiftDay,
  weekdayAggregation,
} from "@jeswr/suite-insights";
import {
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@jeswr/suite-ui";
import {
  type Activity,
  ArrowRight,
  CalendarDays,
  ChartLine,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Footprints,
  HeartPulse,
  Moon,
  Music,
  Scale,
  Smile,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { dateLocale, formatDay, formatDays } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { APPS } from "../lib/apps";
import { drawn, inSentence, type Metric, metric } from "../lib/metrics";
import {
  availableSeries,
  changeText,
  compareDays,
  describeFinding,
  FURTHEST,
  goesWith,
  lastSevenDays,
  longEnough,
  notices,
  pairVerdict,
  pickedPair,
  sameEveryWeekday,
  steadyFindings,
  weekDays,
  weeksBack,
} from "../lib/presentation";
import type { Measure } from "../lib/sources";
import { useInsights } from "../state/insights-context";
import { BarChart, chartDay, DayBars, LineChart, ScatterChart, Sparkline } from "./charts";
import { ChosenDay, GoesWith, NothingYet, OneIsNotEnough, Starters } from "./parts";

const ICONS: Record<string, typeof Activity> = {
  "health.steps": Footprints,
  "health.sleep": Moon,
  "health.heartRate": HeartPulse,
  "health.weight": Scale,
  "journal.mood": Smile,
  "music.listens": Music,
  "tasks.completed": CheckCheck,
  "calendar.events": CalendarDays,
};
const NOTICE_ICONS = { up: TrendingUp, down: TrendingDown, weekday: CalendarDays };
const iconOf = (id: string) => ICONS[id] ?? (id.startsWith("money.") ? Wallet : ChartLine);
const anchor = (id: string) => id.replace(/[^a-z0-9]+/giu, "-");
const trendLink = (id: string) => `/insights/trends#${anchor(id)}`;

/** An earlier week is a range of civil dates, even after midnight or a reload. */
function weekLink(id: string, back: number, from: string, lastDay: string | undefined) {
  if (!back || !lastDay) return trendLink(id);
  // The oldest week may have only two days. A tile never asks for extra history.
  const period = PERIODS.find((days) => days >= Math.min(150, 7 * (back + 1)));
  const query = new URLSearchParams({
    period: String(period),
    [id]: lastDay,
    [`${id}.week`]: from,
  });
  return `/insights/trends?${query}#${anchor(id)}`;
}

/** Even one mood is worth showing when it's the day the person asked about. */
function SelectedWeek({
  from,
  selected,
  values,
  format,
}: {
  from: string | undefined;
  selected: string | undefined;
  values: ReadonlyMap<string, number>;
  format: (value: number) => string;
}) {
  if (!from || !/^\d{4}-\d\d-\d\d$/.test(from)) return null;
  const start = Date.parse(`${from}T00:00:00Z`);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== from) return null;
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(from, i));
  if (!days.some((day) => values.has(day))) return null;
  const short = new Intl.DateTimeFormat(dateLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return (
    <section className="ins-picked-week" aria-label="Week from Overview">
      <h3>{formatDays(from, shiftDay(from, 6))}</h3>
      <dl>
        {days.map((day) => {
          const value = values.get(day);
          return (
            <div key={day}>
              <dt>
                <time dateTime={day} aria-current={selected === day ? "date" : undefined}>
                  {short.format(new Date(day))}
                </time>
              </dt>
              <dd>{value === undefined ? "No record" : format(value)}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** Health stores today's target. Earlier weeks are compared with that same current goal. */
function Goal({ s, days }: { s: Measure; days: readonly { value: number | null }[] }) {
  const goal = s.goal;
  if (!goal) return null;
  const recorded = days.filter((p) => p.value !== null);
  if (!recorded.length) return null;
  const sleep = s.id === "health.sleep";
  const unit = sleep ? "night" : "day";
  const count = recorded.length;
  const met = recorded.filter((p) => Number(p.value) >= goal).length;
  const target = sleep ? metric(s).format(goal) : `${goal.toLocaleString(dateLocale())} steps`;
  return (
    <div className="ins-goal">
      <p>Current goal of {target}</p>
      <p className="ins-muted">
        Met on {met} of {count} recorded {unit}
        {count === 1 ? "" : "s"}
      </p>
      <span aria-hidden="true">
        <span style={{ width: `${(met / count) * 100}%` }} />
      </span>
    </div>
  );
}

export function Overview() {
  const { sources, timeZone, now } = useInsights();
  const series = useMemo(() => availableSeries(sources, now, timeZone), [sources, now, timeZone]);
  const findings = useMemo(
    () =>
      steadyFindings(series, timeZone, 6).flatMap((finding) => {
        const told = describeFinding(finding, series);
        return told ? [{ finding, ...told }] : [];
      }),
    [series, timeZone],
  );
  const asked = useSearchParams();
  const keep = useAddress(asked);
  const furthest = useMemo(() => weeksBack(series, now, timeZone), [series, now, timeZone]);
  const back = Math.min(furthest, Math.max(0, Math.trunc(Number(asked?.get("week"))) || 0));
  const week = weekDays(now, timeZone, back);
  const goTo = (to: number) => keep(to > 0 ? { week: String(to) } : {});
  const recent = useMemo(
    () =>
      series.flatMap((s) => {
        const told = lastSevenDays(s, now, timeZone, back);
        const { from, to } = weekDays(now, timeZone, back);
        const daily = dailySeries(s.points, timeZone, s.aggregation).filter((p) => p.day <= to);
        const recorded = daily.filter((p) => p.day >= from);
        const spark = daily.slice(-30).map((p) => p.value as number);
        return told.value === null ? [] : [{ s, ...told, value: told.value, spark, recorded }];
      }),
    [series, now, timeZone, back],
  );
  const noticed = useMemo(
    () => series.flatMap((s) => notices(s, now, timeZone, series.length)),
    [series, now, timeZone],
  );
  const inUse = sources.filter((source) => source.status === "found" && source.days > 0);
  return (
    <>
      <AppHeading>Overview</AppHeading>
      {!series.length ? (
        <NothingYet sources={sources} />
      ) : (
        <>
          <section aria-label={back ? "Seven earlier days" : "Last seven days"}>
            <div className="ins-head">
              <h2>
                {back === 0
                  ? "Last 7 days"
                  : back === 1
                    ? "The 7 days before"
                    : `${back} weeks before`}
              </h2>
              <p className="ins-muted" aria-live="polite">
                {formatDays(week.from, week.to)}
              </p>
              {furthest > 0 && (
                <fieldset className="ins-weeks">
                  <legend className="ins-sr">Choose a week</legend>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-disabled={back >= furthest}
                    onClick={() => goTo(Math.min(furthest, back + 1))}
                  >
                    <ChevronLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
                    Earlier
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-disabled={back === 0}
                    onClick={() => goTo(Math.max(0, back - 1))}
                  >
                    Later
                    <ChevronRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
                  </Button>
                  {back > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(event) => {
                        // This button goes, so the keyboard stays on the one beside it.
                        event.currentTarget.parentElement?.querySelector("button")?.focus();
                        goTo(0);
                      }}
                    >
                      Last 7 days
                    </Button>
                  )}
                </fieldset>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="ins-muted">
                {back ? "Nothing recorded in these days." : "Nothing recorded in the last week."}
              </p>
            ) : (
              <ul className="ins-tiles">
                {recent.map(({ s, value, delta, days, spark, recorded }) => {
                  const Icon = iconOf(s.id);
                  const { total, format, daily } = metric(s);
                  return (
                    <li key={s.id}>
                      <h3>
                        <Icon size={16} aria-hidden="true" />
                        <Link href={weekLink(s.id, back, week.from, recorded.at(-1)?.day)}>
                          {s.label}
                        </Link>
                      </h3>
                      <p className="ins-value">
                        {format(value)}
                        {!total && daily && <span>{daily}</span>}
                      </p>
                      <p className="ins-muted">
                        {delta === null
                          ? days < 7
                            ? `From ${daysOf(days)}`
                            : "No week before to compare with"
                          : `${changeText(s, delta)}${days < 7 ? `, from ${daysOf(days)}` : ""}`}
                      </p>
                      <Goal s={s} days={recorded} />
                      {spark.length > 6 && (
                        <Sparkline
                          values={spark}
                          label={`${s.label}, last ${spark.length} days recorded`}
                          format={format}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section aria-label="What stands out">
            <h2>What stands out</h2>
            <p className="ins-muted">
              {noticed.length > 0
                ? "Only what goes beyond your usual ups and downs is listed here."
                : series.some((s) => longEnough(s, now, timeZone))
                  ? "Nothing in the last 30 days goes beyond your usual ups and downs."
                  : "It takes about six weeks of records to tell a change from your usual ups and downs."}
            </p>
            {noticed.length > 0 && (
              <ul className="ins-notices">
                {noticed.map((notice) => {
                  const Icon = NOTICE_ICONS[notice.kind];
                  return (
                    <li key={notice.id}>
                      <Icon size={18} aria-hidden="true" />
                      <Link href={trendLink(notice.seriesId)}>{notice.text}</Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section aria-label="What goes together">
            <h2>What goes together</h2>
            {series.length === 1 ? (
              <OneIsNotEnough only={series[0] as Series} sources={sources} />
            ) : findings.length === 0 ? (
              <p className="ins-muted">
                No clear links between your records yet. It takes at least two weeks of days with
                both, and usually longer. You can still{" "}
                <Link href="/insights/explore">compare any two</Link>.
              </p>
            ) : (
              <>
                <p className="ins-muted">
                  Links unlikely to be chance. That doesn't mean one causes the other.
                </p>
                <div className="ins-grid">
                  {findings.map(({ finding, title, groups }) => (
                    <article className="ins-card" key={finding.id}>
                      <h3>{title}</h3>
                      <DayBars groups={groups} />
                      <p className="ins-card-foot">
                        <span className="ins-muted">
                          {pairVerdict(finding.correlation.coefficient, finding.correlation.n)}{" "}
                          {finding.correlation.n} days
                        </span>
                        <Link
                          href={`/insights/explore?${new URLSearchParams({ x: finding.xId, y: finding.yId, lag: String(finding.lagDays) })}`}
                          aria-label={`See every day: ${title}`}
                        >
                          See every day{" "}
                          <ArrowRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
                        </Link>
                      </p>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
          {inUse.length === 1 && series.length > 1 && (
            <section aria-label="Add another app">
              <h2>Add another app</h2>
              <p className="ins-muted">
                So far there is only {inUse[0]?.label}. With a second app, Insights can show what
                goes together across them.
              </p>
              <Starters sources={sources} />
            </section>
          )}
        </>
      )}
    </>
  );
}
function Choice({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange(value: string): void;
}) {
  return (
    <div className="ins-field">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
/**
 * Keeps what was asked in the address, so that a reload, Back or a bookmark asks the same again. A
 * held arrow key passes dozens of days a second, more than browsers let an address change, so a
 * run of days is written `soon`, once it rests on one.
 */
function useAddress(asked: { toString(): string } | null) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The address as it should be, until Next has it too. */
  const wanted = useRef<string>(undefined);
  const write = useRef(() => {
    clearTimeout(timer.current);
    const search = wanted.current;
    if (search === undefined) return;
    const address = search ? `?${search}` : "";
    if (window.location.search !== address)
      window.history.replaceState(null, "", address || window.location.pathname);
  });
  useEffect(() => {
    if (asked?.toString() === wanted.current) wanted.current = undefined;
  }, [asked]);
  useEffect(() => {
    // A link can be pressed before the day is written, or while Next, still busy with the one
    // before, puts that back. Back would then return to the wrong day.
    const now = () => write.current();
    document.addEventListener("click", now, true);
    return () => {
      document.removeEventListener("click", now, true);
      // Left waiting, it would change the address of the next page.
      clearTimeout(timer.current);
    };
  }, []);
  return (next: Record<string, string>, soon = false) => {
    const search = new URLSearchParams(next).toString();
    clearTimeout(timer.current);
    // Already there. Left wanted, it would come back after the next page, at any click.
    const there = asked?.toString() === search && window.location.search.slice(1) === search;
    wanted.current = there ? undefined : search;
    if (soon) timer.current = setTimeout(write.current, 150);
    else write.current();
  };
}
const LAGS = Array.from({ length: 2 * FURTHEST + 1 }, (_, i) => {
  const lag = i - FURTHEST;
  const days = Math.abs(lag);
  return {
    id: String(lag),
    label:
      lag === 0
        ? "On the same day"
        : lag === 1
          ? "The next day"
          : lag === -1
            ? "The day before"
            : `${days} days ${lag > 0 ? "later" : "before"}`,
  };
});
export function Explore() {
  const { sources, timeZone, now } = useInsights();
  const asked = useSearchParams();
  const series = useMemo(() => availableSeries(sources, now, timeZone), [sources, now, timeZone]);
  const findings = useMemo(() => steadyFindings(series, timeZone), [series, timeZone]);
  const [xId, setX] = useState(asked?.get("x") ?? "health.steps");
  /** Asked about one thing only, it opens with what goes with that most. */
  const [strongest] = useState(() => {
    const subject = !asked?.get("y") && series.find((s) => s.id === asked?.get("x"));
    return subject ? goesWith(subject, series, findings, timeZone).links[0] : undefined;
  });
  const [yId, setY] = useState(asked?.get("y") ?? strongest?.partner.id ?? "health.sleep");
  const [lag, setLag] = useState(() => {
    const wanted = strongest ? String(strongest.lagDays) : asked?.get("lag");
    // Unasked, it answers whether a day's walking shows in that night's sleep, which is recorded on
    // the morning it ends.
    return LAGS.find((l) => l.id === wanted)?.id ?? (asked?.get("x") ? "0" : "1");
  });
  const x = series.find((s) => s.id === xId) ?? series[0];
  const y =
    series.find((s) => s.id === yId && s.id !== x?.id) ?? series.find((s) => s.id !== x?.id);
  const result = useMemo(
    () => (x && y ? laggedCorrelation(x, y, timeZone, Number(lag)) : null),
    [x, y, timeZone, lag],
  );
  const around = useMemo(
    () => (x ? goesWith(x, series, findings, timeZone) : null),
    [x, series, findings, timeZone],
  );
  const top = useRef<HTMLDivElement>(null);
  const comparison = x && y && result && compareDays(x, y, result.pairs, Number(lag));
  const xs = x && drawn(x);
  const ys = y && drawn(y);
  const when = LAGS.find((l) => l.id === lag)?.label.toLowerCase();
  const { coefficient = null, n = 0 } = result?.pearson ?? {};
  const told = result && pickedPair(result, Number(lag), series.length);
  const linked = Boolean(told?.linked);
  const [chosen, setChosen] = useState(asked?.get("day"));
  const pair = result?.pairs.find((p) => p.day === chosen);
  const keep = useAddress(asked);
  const ask = (next: { x?: string; y?: string; lag?: string }) => {
    const to = { x: x?.id ?? xId, y: y?.id ?? yId, lag, ...next };
    // Choosing what is already on the other side trades places.
    if (x && y && to.x === to.y) {
      if (next.x) to.y = x.id;
      else to.x = y.id;
    }
    setX(to.x);
    setY(to.y);
    setLag(to.lag);
    // A day chosen on one comparison says nothing about the next.
    setChosen(null);
    keep(to);
  };
  return (
    <>
      <AppHeading>Compare</AppHeading>
      {!x ? (
        <NothingYet sources={sources} />
      ) : !y || !result || !told || !xs || !ys ? (
        <OneIsNotEnough only={x} sources={sources} />
      ) : (
        <>
          <div className="ins-controls" ref={top}>
            <Choice
              id="ins-x"
              label="Compare"
              value={x.id}
              options={series}
              onChange={(id) => ask({ x: id })}
            />
            <Choice
              id="ins-y"
              label="With"
              value={y.id}
              options={series}
              onChange={(id) => ask({ y: id })}
            />
            <Choice
              id="ins-lag"
              label="When"
              value={lag}
              options={LAGS}
              onChange={(id) => ask({ lag: id })}
            />
          </div>
          <article className="ins-card">
            <div role="status">
              <h2>{linked && comparison ? comparison.title : told.verdict}</h2>
              <p className="ins-muted">
                {linked && comparison ? `${told.verdict} ` : ""}
                {told.why && `${told.why} `}
                {n >= 14 && `From ${n} days with both. `}
                {linked && "Happening together doesn't mean one causes the other."}
              </p>
            </div>
            {comparison && <DayBars groups={comparison.groups} />}
            {n > 0 && (
              <ScatterChart
                title={`${x.label} and ${y.label}`}
                description={`Each dot is one day${lag === "0" ? "" : `, with ${inSentence(y.label)} from ${when}`}.`}
                points={result.pairs.map((p) => ({
                  id: p.day,
                  label: formatDay(p.day),
                  x: xs.of(p.x as number),
                  y: ys.of(p.y as number),
                }))}
                xLabel={x.label}
                yLabel={y.label}
                xUnit=""
                yUnit=""
                formatX={xs.axis}
                formatY={ys.axis}
                formatXValue={xs.value}
                formatYValue={ys.value}
                labelColumn="Day"
                trend={linked}
                chosen={pair?.day}
                statistics={false}
                onSelect={(day) => {
                  setChosen(day);
                  keep({ x: x.id, y: y.id, lag, day }, true);
                }}
              />
            )}
            {n > 0 && (
              <ChosenDay
                day={pair ? pair.day : undefined}
                records={[
                  { series: x, day: pair ? pair.day : undefined },
                  { series: y, day: pair ? shiftDay(pair.day, Number(lag)) : undefined },
                ]}
              >
                {pair &&
                  `${x.label}: ${metric(x).format(pair.x as number)}. ${y.label}${lag === "0" ? "" : ` on ${formatDay(shiftDay(pair.day, Number(lag)))}`}: ${metric(y).format(pair.y as number)}.`}
              </ChosenDay>
            )}
            <details>
              <summary>The statistics</summary>
              <dl className="ins-figures">
                <div>
                  <dt>Days with both</dt>
                  <dd>{n}</dd>
                </div>
                <div>
                  <dt>Pearson correlation</dt>
                  <dd>{coefficient?.toFixed(2) ?? "None"}</dd>
                </div>
                <div>
                  <dt>Spearman rank correlation</dt>
                  <dd>{result.spearman.coefficient?.toFixed(2) ?? "None"}</dd>
                </div>
              </dl>
              <p className="ins-muted">
                Both run from -1 to 1, and 0 is no link. Two things that each rise or fall over the
                months can look linked without being so, and so can two that were both unusual for a
                few days. Overview leaves those out, and any link weak enough to be chance among
                everything it compares.
              </p>
            </details>
          </article>
          {around && (
            <GoesWith
              subject={x}
              around={around}
              shown={(link) => link.partner.id === y.id && String(link.lagDays) === lag}
              onChoose={(link) => {
                ask({ y: link.partner.id, lag: String(link.lagDays) });
                top.current?.scrollIntoView?.({ block: "nearest" });
              }}
            />
          )}
        </>
      )}
    </>
  );
}
/** Fewer days than this make a line and seven bars say more than is known. */
const ENOUGH_TO_DRAW = 10;
const PERIODS = [30, 90, 150, 365] as const;
const PERIOD_NAME = { 30: "30 days", 90: "3 months", 150: "5 months", 365: "1 year" };
/** The middle day, or for what is counted the average, since most days may have none. */
function typical(series: Series, values: readonly number[]) {
  const { total } = metric(series);
  return {
    usual: total ? mean(values) : robustSummary(values).median,
    recorded: total ? values.filter((value) => value > 0).length : values.length,
    over: values.length,
  };
}
const daysOf = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;
/** Keep thin samples visible even with the chart's table closed. */
function weekdayCounts(days: readonly { n: number; label: string }[]) {
  const count = days[0]?.n;
  if (count && days.every((day) => day.n === count))
    return count === 1 ? "Only one day per bar." : `Each bar averages ${daysOf(count)}.`;
  const samples = days.map(({ n, label }) => `${n} ${label}${n === 1 ? "" : "s"}`);
  return `Based on ${new Intl.ListFormat("en").format(samples)}.`;
}
/** "from 30 days", or for what is counted how many it is spread over and how many had any. */
function daysBehind({ some }: Metric, recorded: number, over: number): string {
  if (!some) return `, from ${daysOf(recorded)}`;
  return ` over ${daysOf(over)}${recorded < over ? `, with ${some} on ${recorded || "none"}` : ""}`;
}
export function Trends() {
  const { sources: recent, timeZone, now, year, store, refreshing, stale } = useInsights();
  const online = useConnectionState() === "online";
  const asked = useSearchParams();
  const [period, setPeriod] = useState<number>(
    PERIODS.find((days) => days === Number(asked?.get("period"))) ?? 90,
  );
  const longer = period === 365;
  useEffect(() => {
    if (!longer) return;
    void store.setYear(true);
    return () => void store.setYear(false);
  }, [longer, store]);
  const sources = longer && year ? year : recent;
  const today = calendarDay(now, timeZone);
  const waiting = longer && !year;
  /** The day chosen on each chart, by what it shows. In the address each has its own name too. */
  const [chosen, setChosen] = useState<Record<string, string>>(() => {
    const { period: _, ...days } = Object.fromEntries(asked ?? []);
    return days;
  });
  const keep = useAddress(asked);
  const series = useMemo(() => availableSeries(sources, now, timeZone), [sources, now, timeZone]);
  const trends = useMemo(() => {
    const start = shiftDay(calendarDay(now, timeZone), -period);
    return series.map((s: Series) => {
      const all = dailySeries(s.points, timeZone, s.aggregation);
      const daily = all.filter((p) => p.day >= start);
      return {
        s,
        byDay: new Map(all.map((p) => [p.day, p.value as number])),
        samples: daily,
        ...typical(
          s,
          daily.map((p) => p.value as number),
        ),
        // Averaged over all the days first, so the period's first week isn't thin.
        rolling: rollingAverage(all, 7, 2).filter((p) => p.day >= start && p.value !== null),
        weekdays: weekdayAggregation(daily).filter((b) => b.value !== null),
        // Overview may name a weekday that stands out, and leads here to see it.
        standsOut: notices(s, now, timeZone, series.length).some((n) => n.kind === "weekday"),
      };
    });
  }, [series, timeZone, now, period]);
  return (
    <>
      <div className="ins-title-row">
        <AppHeading>Trends</AppHeading>
        {(series.length > 0 || sources.some((s) => s.status === "empty")) && (
          <fieldset className="ins-periods">
            <legend className="ins-sr">Period</legend>
            {PERIODS.map((days) => (
              <label key={days}>
                <input
                  type="radio"
                  name="ins-period"
                  checked={period === days}
                  onChange={() => {
                    setPeriod(days);
                    keep({ period: String(days), ...chosen });
                  }}
                />
                <span>{PERIOD_NAME[days]}</span>
              </label>
            ))}
          </fieldset>
        )}
      </div>
      {longer && (
        <p className="ins-muted" role="status">
          {year
            ? `Last 365 days, ${formatDays(shiftDay(today, -365), shiftDay(today, -1))}.`
            : !online
              ? "A year isn’t saved here. Choose a shorter period or reconnect."
              : !refreshing && stale
                ? "A year isn’t available yet. Choose a shorter period or try again."
                : "Reading a year from the apps you’ve turned on…"}
        </p>
      )}
      {!waiting && series.length > 3 && (
        <nav aria-label="Jump to">
          <ul className="ins-jump">
            {series.map((s) => (
              <li key={s.id}>
                <a href={`#${anchor(s.id)}`}>{s.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {waiting ? null : !series.length ? (
        <NothingYet sources={sources} />
      ) : (
        trends.map(({ s, byDay, usual, recorded, over, rolling, weekdays, standsOut, samples }) => {
          const told = metric(s);
          const { format, daily, total } = told;
          const draw = drawn(s);
          const chosenDay = chosen[s.id];
          const day = rolling.some((p) => p.day === chosenDay) ? chosenDay : undefined;
          const onDay = (at: string) => {
            const value = byDay.get(at);
            return value === undefined ? undefined : format(value);
          };
          const Icon = iconOf(s.id);
          const same = standsOut ? null : sameEveryWeekday(s, weekdays);
          return (
            <section
              className="ins-card ins-trend"
              key={s.id}
              id={anchor(s.id)}
              aria-label={s.label}
            >
              <div className="ins-trend-head">
                <h2>
                  <Icon size={18} aria-hidden="true" />
                  {s.label}
                </h2>
                <p className="ins-muted">
                  {usual === null
                    ? "Nothing recorded in this period."
                    : `${total ? "On average" : "Usually"} ${format(usual)}${daily}${daysBehind(told, recorded, over)}${recorded < ENOUGH_TO_DRAW ? ". Too few to draw yet" : ""}`}
                </p>
              </div>
              <Goal s={s} days={samples} />
              <SelectedWeek
                from={chosen[`${s.id}.week`]}
                selected={chosenDay}
                values={byDay}
                format={format}
              />
              {recorded >= ENOUGH_TO_DRAW && (
                <div className="ins-trend-charts" data-wide={same ? "" : undefined}>
                  <div>
                    {rolling.length > 1 && (
                      <LineChart
                        title={`${s.label}, 7-day average`}
                        height={220}
                        series={[
                          {
                            id: s.id,
                            label: "7-day average",
                            points: rolling.map((p) => {
                              const value = onDay(p.day);
                              return {
                                x: p.day,
                                y: draw.of(p.value as number),
                                label: value ? `${value} that day` : "nothing recorded that day",
                              };
                            }),
                          },
                        ]}
                        unit=""
                        formatX={chartDay}
                        formatY={draw.axis}
                        formatValue={draw.value}
                        columns={["Day", "7-day average", "That day"]}
                        chosen={
                          day
                            ? { series: s.id, index: rolling.findIndex((p) => p.day === day) }
                            : undefined
                        }
                        onSelect={(_, index) => {
                          const at = rolling[index]?.day;
                          if (!at) return;
                          const days = { ...chosen, [s.id]: at };
                          setChosen(days);
                          keep({ period: String(period), ...days }, true);
                        }}
                      />
                    )}
                    <ChosenDay day={day} records={[{ series: s, day }]}>
                      {day && `${s.label}: ${onDay(day) ?? "nothing recorded"}.`}
                    </ChosenDay>
                  </div>
                  {same ? (
                    <p className="ins-muted">{same}</p>
                  ) : (
                    <BarChart
                      title={`${s.label} by weekday`}
                      description={weekdayCounts(weekdays)}
                      roundDomain
                      height={220}
                      data={weekdays.map((b) => ({
                        id: b.id,
                        label: b.label.slice(0, 3),
                        value: draw.of(b.value as number),
                      }))}
                      unit=""
                      formatY={draw.axis}
                      formatValue={draw.value}
                      columns={["Weekday", "Average"]}
                    />
                  )}
                </div>
              )}
              {series.length > 1 && (
                <p className="ins-day-links">
                  <Link href={`/insights/explore?${new URLSearchParams({ x: s.id })}`}>
                    What goes with {inSentence(s.label)}
                    <ArrowRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
                  </Link>
                </p>
              )}
            </section>
          );
        })
      )}
    </>
  );
}
export function Sources() {
  const { sources: recent, year, refreshing, setOn, temporaryChoices } = useInsights();
  // A measure seen only in the longer read still needs a switch here.
  const sources = year ?? recent;
  return (
    <>
      <AppHeading>Sources</AppHeading>
      <p className="ins-muted">
        {year
          ? "A year was read for Trends. Overview and Compare use the last five months."
          : "Insights reads the last five months, or a year when you choose it in Trends."}{" "}
        A day without a reading is left out. For spending, plays, tasks and events it counts as
        none. Insights uses only your mood from Journal.
      </p>
      <p className="ins-muted">
        Turn an app off to stop Insights reading it on this device. Hide a measure to leave it out
        of charts, comparisons and the numbers kept offline.
      </p>
      {temporaryChoices && (
        <p className="ins-notice" role="status">
          This browser can keep your choices only while Insights is open.
        </p>
      )}
      <ul className="ins-sources">
        {sources.map((source) => {
          const measures = source.series.filter((s) => s.points.length > 0 || s.suppressed);
          const shown = measures.filter((s) => !s.suppressed).map((s) => s.label);
          const missing = measures.filter((s) => s.suppressed === "unread").map((s) => s.label);
          return (
            <li key={source.id}>
              <h2>
                {APPS[source.id] ? (
                  <Link href={APPS[source.id]?.href as string}>{source.label}</Link>
                ) : (
                  source.label
                )}
              </h2>
              <Switch
                checked={source.status !== "off"}
                onCheckedChange={(on) => setOn(source.id, on)}
                aria-label={`Read ${source.label}`}
              />
              <p>
                {source.status === "found"
                  ? shown.length
                    ? new Intl.ListFormat().format(shown)
                    : !missing.length && "All measures hidden"
                  : source.status === "off"
                    ? "Off. Insights doesn't read it"
                    : source.status === "unread"
                      ? refreshing
                        ? "Reading…"
                        : "Not read yet. Refresh when you're online"
                      : source.status === "error"
                        ? source.message
                        : "Nothing recorded yet. "}
                {source.status === "empty" && APPS[source.id] && (
                  <Link href={APPS[source.id]?.start as string}>{APPS[source.id]?.task}</Link>
                )}
                {missing.length > 0 && (
                  <span role="status">
                    {" "}
                    {refreshing
                      ? "Reading…"
                      : `Refresh when you're online to show ${new Intl.ListFormat().format(missing)}.`}
                  </span>
                )}
              </p>
              <p className="ins-muted">
                {source.days > 0 && `${source.days} ${source.days === 1 ? "day" : "days"}`}
                {source.days > 0 &&
                  !!source.droppedPoints &&
                  `, ${source.droppedPoints} unreadable ${source.droppedPoints === 1 ? "record" : "records"} left out`}
              </p>
              {measures.length > 0 && (
                <details className="ins-measures">
                  <summary>Choose {source.label} measures</summary>
                  <div>
                    {measures.map((s) => (
                      <Label key={s.id}>
                        <Switch
                          checked={s.suppressed !== "hidden"}
                          onCheckedChange={(on) => setOn(s.id, on)}
                          aria-label={`Show ${s.label}`}
                        />
                        {s.label}
                      </Label>
                    ))}
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
