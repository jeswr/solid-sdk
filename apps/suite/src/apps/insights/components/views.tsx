// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  calendarDay,
  dailySeries,
  insights,
  laggedCorrelation,
  mean,
  robustSummary,
  rollingAverage,
  type Series,
  shiftDay,
  weekdayAggregation,
} from "@jeswr/suite-insights";
import {
  EmptyState,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import {
  type Activity,
  ArrowRight,
  CalendarDays,
  ChartLine,
  CheckCheck,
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
import { useMemo, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { metric } from "../lib/metrics";
import {
  availableSeries,
  changeText,
  compareDays,
  describeFinding,
  lastSevenDays,
  notices,
  pairVerdict,
} from "../lib/presentation";
import { useInsights } from "../state/insights-context";
import { BarChart, chartDay, DayBars, LineChart, ScatterChart, Sparkline } from "./charts";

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

function NoSeries() {
  return (
    <EmptyState
      title="Nothing to go on yet"
      body="Insights looks for patterns across Health, Money, Journal, Music, Tasks and Calendar. Use any two of them for a couple of weeks and come back."
      primaryAction={<Link href="/health">Open Health</Link>}
    />
  );
}
export function Overview() {
  const { sources, timeZone, now } = useInsights();
  const series = useMemo(() => availableSeries(sources, now, timeZone), [sources, now, timeZone]);
  const findings = useMemo(
    () =>
      insights(series, { timeZone, limit: 6 }).flatMap((finding) => {
        const told = describeFinding(finding, series);
        return told ? [{ finding, ...told }] : [];
      }),
    [series, timeZone],
  );
  const recent = useMemo(
    () =>
      series.flatMap((s) => {
        const week = lastSevenDays(s, now, timeZone);
        const spark = dailySeries(s.points, timeZone, s.aggregation)
          .slice(-30)
          .map((p) => p.value as number);
        return week.value === null ? [] : [{ s, ...week, value: week.value, spark }];
      }),
    [series, now, timeZone],
  );
  const noticed = useMemo(
    () => series.flatMap((s) => notices(s, now, timeZone, series.length)),
    [series, now, timeZone],
  );
  return (
    <>
      <AppHeading>Overview</AppHeading>
      {!series.length ? (
        <NoSeries />
      ) : (
        <>
          <section aria-label="Last seven days">
            <h2>Last 7 days</h2>
            {recent.length === 0 ? (
              <p className="ins-muted">Nothing recorded in the last week.</p>
            ) : (
              <ul className="ins-tiles">
                {recent.map(({ s, value, delta, days, spark }) => {
                  const Icon = iconOf(s.id);
                  const { total, format, daily } = metric(s);
                  return (
                    <li key={s.id}>
                      <h3>
                        <Icon size={16} aria-hidden="true" />
                        <Link href={trendLink(s.id)}>{s.label}</Link>
                      </h3>
                      <p className="ins-value">
                        {format(value)}
                        {!total && daily && <span>{daily}</span>}
                      </p>
                      <p className="ins-muted">
                        {delta === null
                          ? "No week before to compare with"
                          : `${changeText(s, delta)}${!total && days < 7 ? `, from ${days} ${days === 1 ? "day" : "days"}` : ""}`}
                      </p>
                      {spark.length > 6 && <Sparkline values={spark} label={`${s.label} lately`} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {noticed.length > 0 && (
            <section aria-label="What stands out">
              <h2>What stands out</h2>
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
            </section>
          )}
          <section aria-label="What goes together">
            <h2>What goes together</h2>
            {findings.length === 0 ? (
              <p className="ins-muted">
                No clear links between your records yet. It takes at least two weeks of days with
                both, and usually longer. You can still{" "}
                <Link href="/insights/explore">compare any two</Link>.
              </p>
            ) : (
              <>
                <p className="ins-muted">
                  These happen together. That doesn't mean one causes the other.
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
                          See every day <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </p>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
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
const LAGS = Array.from({ length: 15 }, (_, i) => {
  const lag = i - 7;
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
  const [xId, setX] = useState(asked?.get("x") ?? "health.steps");
  const [yId, setY] = useState(asked?.get("y") ?? "health.sleep");
  const [lag, setLag] = useState(() => {
    const wanted = asked?.get("lag");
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
  const comparison = x && y && result && compareDays(x, y, result.pairs, Number(lag));
  const when = LAGS.find((l) => l.id === lag)?.label.toLowerCase();
  const { coefficient = null, n = 0 } = result?.pearson ?? {};
  const linked = n >= 14 && coefficient !== null && Math.abs(coefficient) >= 0.3;
  return (
    <>
      <AppHeading>Compare</AppHeading>
      {!x || !y || !result ? (
        <NoSeries />
      ) : (
        <>
          <div className="ins-controls">
            <Choice id="ins-x" label="Compare" value={x.id} options={series} onChange={setX} />
            <Choice
              id="ins-y"
              label="With"
              value={y.id}
              options={series.filter((s) => s.id !== x.id)}
              onChange={setY}
            />
            <Choice id="ins-lag" label="When" value={lag} options={LAGS} onChange={setLag} />
          </div>
          <article className="ins-card">
            <div role="status">
              <h2>{linked && comparison ? comparison.title : pairVerdict(coefficient, n)}</h2>
              <p className="ins-muted">
                {linked ? `${pairVerdict(coefficient, n)} ` : ""}
                {n >= 14 && `From ${n} days with both. `}
                {linked && "Happening together doesn't mean one causes the other."}
              </p>
            </div>
            {comparison && <DayBars groups={comparison.groups} />}
            {n > 0 && (
              <ScatterChart
                title={`${x.label} and ${y.label}`}
                description={`Each dot is one day${lag === "0" ? "" : `, with ${y.label.toLowerCase()} from ${when}`}.`}
                points={result.pairs.map((p) => ({
                  id: p.day,
                  label: formatDay(p.day),
                  x: p.x as number,
                  y: p.y as number,
                }))}
                xLabel={x.label}
                yLabel={y.label}
                xUnit=""
                yUnit=""
                formatX={metric(x).axis}
                formatY={metric(y).axis}
                trend={linked}
              />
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
                months can look linked without being so. Overview leaves those out, and any link
                weak enough to be chance among everything it compares.
              </p>
            </details>
          </article>
        </>
      )}
    </>
  );
}
/** Fewer days than this make a line and seven bars say more than is known. */
const ENOUGH_TO_DRAW = 10;
const PERIODS = [30, 90, 150] as const;
/** The middle day, or for what is counted the average, since most days may have none. */
function typical(series: Series, values: readonly number[]) {
  const { total } = metric(series);
  return {
    usual: total ? mean(values) : robustSummary(values).median,
    recorded: total ? values.filter((value) => value > 0).length : values.length,
  };
}
export function Trends() {
  const { sources, timeZone, now } = useInsights();
  const [period, setPeriod] = useState<number>(90);
  const series = useMemo(() => availableSeries(sources, now, timeZone), [sources, now, timeZone]);
  const trends = useMemo(() => {
    const start = shiftDay(calendarDay(now, timeZone), -period);
    return series.map((s: Series) => {
      const all = dailySeries(s.points, timeZone, s.aggregation);
      const daily = all.filter((p) => p.day >= start);
      return {
        s,
        ...typical(
          s,
          daily.map((p) => p.value as number),
        ),
        // Averaged over all the days first, so the period's first week isn't thin.
        rolling: rollingAverage(all, 7, 2).filter((p) => p.day >= start && p.value !== null),
        weekdays: weekdayAggregation(daily).filter((b) => b.value !== null),
      };
    });
  }, [series, timeZone, now, period]);
  return (
    <>
      <div className="ins-title-row">
        <AppHeading>Trends</AppHeading>
        {series.length > 0 && (
          <fieldset className="ins-periods">
            <legend className="ins-sr">Period</legend>
            {PERIODS.map((days) => (
              <label key={days}>
                <input
                  type="radio"
                  name="ins-period"
                  checked={period === days}
                  onChange={() => setPeriod(days)}
                />
                <span>{days === 150 ? "5 months" : days === 90 ? "3 months" : "30 days"}</span>
              </label>
            ))}
          </fieldset>
        )}
      </div>
      {!series.length ? (
        <NoSeries />
      ) : (
        trends.map(({ s, usual, recorded, rolling, weekdays }) => {
          const { format, axis, daily, total } = metric(s);
          const Icon = iconOf(s.id);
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
                    : `${total ? "On average" : "Usually"} ${format(usual)}${daily}, from ${recorded} ${recorded === 1 ? "day" : "days"}${recorded < ENOUGH_TO_DRAW ? ". Too few to draw yet" : ""}`}
                </p>
              </div>
              {recorded >= ENOUGH_TO_DRAW && (
                <div className="ins-trend-charts">
                  {rolling.length > 1 && (
                    <LineChart
                      title={`${s.label}, 7-day average`}
                      height={220}
                      series={[
                        {
                          id: s.id,
                          label: s.label,
                          points: rolling.map((p) => ({ x: p.day, y: p.value as number })),
                        },
                      ]}
                      unit=""
                      formatX={chartDay}
                      formatY={axis}
                    />
                  )}
                  <BarChart
                    title={`${s.label} by weekday`}
                    height={220}
                    data={weekdays.map((b) => ({
                      id: b.id,
                      label: b.label.slice(0, 3),
                      value: b.value as number,
                    }))}
                    unit=""
                    formatY={axis}
                  />
                </div>
              )}
            </section>
          );
        })
      )}
    </>
  );
}
const WHERE: Record<string, string> = {
  health: "/health",
  money: "/money",
  journal: "/journal",
  music: "/music",
  tasks: "/tasks",
  calendar: "/calendar",
};
export function Sources() {
  const { sources } = useInsights();
  return (
    <>
      <AppHeading>Sources</AppHeading>
      <p className="ins-muted">
        Insights reads the last five months from these apps. A day without steps, sleep or another
        reading is left out, not counted as zero. For spending, plays, tasks and events it counts as
        none. From Journal it reads only the mood you picked.
      </p>
      <ul className="ins-sources">
        {sources.map((source) => (
          <li key={source.id}>
            <h2>
              {WHERE[source.id] ? (
                <Link href={WHERE[source.id] as string}>{source.label}</Link>
              ) : (
                source.label
              )}
            </h2>
            <p>
              {source.status === "found"
                ? new Intl.ListFormat().format(
                    source.series.filter((s) => s.points.length > 0).map((s) => s.label),
                  )
                : source.status === "empty"
                  ? "Nothing recorded yet"
                  : source.message}
            </p>
            <p className="ins-muted">
              {source.status === "found" && `${source.days} ${source.days === 1 ? "day" : "days"}`}
              {!!source.droppedPoints &&
                `, ${source.droppedPoints} unreadable ${source.droppedPoints === 1 ? "record" : "records"} left out`}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
