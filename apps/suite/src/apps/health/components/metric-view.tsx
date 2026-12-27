// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { average } from "../lib/data/dashboard";
import type { StoredGoals } from "../lib/data/goals";
import { CATALOGUE, metricRange } from "../lib/data/metrics";
import { periodChange } from "../lib/data/period-change";
import { canChange } from "../lib/data/readings";
import { diaryDay, shift } from "../lib/diary-time";
import { unitOf } from "../lib/display-units";
import {
  chartScale,
  chartValueText,
  isTotal,
  monthsLabel,
  reachesHours,
  readingText,
  shortDay,
  spanLabel,
  unitText,
  valueText,
  whenLabel,
} from "../lib/format";
import type { Measurement, MetricKind } from "../lib/model";
import { useGoals } from "../state/goals";
import { useHealth, useMetric } from "../state/health-context";
import { BucketTable, TrendChart } from "./charts";
import { GoalsSheet } from "./goals-sheet";
import { useMeasurement } from "./health-app";
import { UnitNote } from "./unit-note";
import { UnitsButton } from "./units-button";

const RANGES = [
  ["7d", "Week"],
  ["30d", "Month"],
  ["1y", "Year"],
] as const;
const PAGE = 20;
// Reduced rather than spread: a year of heart rate readings is too many arguments for one call.
const least = (a: number, b: number) => Math.min(a, b);
const most = (a: number, b: number) => Math.max(a, b);
export function MetricView({ metric }: { metric: string }) {
  const card = CATALOGUE.find((item) => item.id === metric);
  if (!card)
    return (
      <div className="hlt-page">
        <h1>Metric not found</h1>
        <EmptyState
          title="Choose a metric"
          body="Open a metric from your summary."
          primaryAction={
            <Button asChild>
              <Link href="/health">Go to summary</Link>
            </Button>
          }
        />
      </div>
    );
  return <MetricContent key={metric} card={card} />;
}
interface Entry {
  key: string;
  text: string;
  at: Date;
  note: string | undefined;
  source: string;
  /** What is stored for it: systolic before diastolic. */
  readings: Measurement[];
}
/** Both halves of a blood pressure reading make one entry. */
function entriesOf(
  kind: MetricKind,
  first: readonly Measurement[],
  second: readonly Measurement[],
): Entry[] {
  const common = (entry: Measurement, match?: Measurement) => ({
    key: entry.iri,
    at: entry.at,
    note: entry.note ?? match?.note,
    source: entry.source,
    readings: match ? [entry, match] : [entry],
  });
  if (kind !== "systolic")
    return first.map((entry) => ({ ...common(entry), text: readingText(kind, entry.value) }));
  const lower = [...second];
  const pairs = first.map((entry) => {
    const index = lower.findIndex((other) => other.at.getTime() === entry.at.getTime());
    const match = index === -1 ? undefined : lower.splice(index, 1)[0];
    return {
      ...common(entry, match),
      text: `${valueText("systolic", entry.value)} / ${match ? valueText("diastolic", match.value) : "—"} mmHg`,
    };
  });
  const rest = lower.map((entry) => ({
    ...common(entry),
    text: `— / ${valueText("diastolic", entry.value)} mmHg`,
  }));
  return [...pairs, ...rest].sort((a, b) => b.at.getTime() - a.at.getTime());
}
/** What the line does over the period, in words: higher or lower, never better or worse. */
function ChangeText({
  changes,
  format,
  now,
}: {
  /** One, or systolic before diastolic. */
  changes: readonly ReturnType<typeof periodChange>[];
  format(value: number): string;
  now: Date;
}) {
  const known = changes.flatMap((change) => (change ? [change] : []));
  if (!known.length || known.length < changes.length) return null;
  const days = (end: "firstDays" | "lastDays") => {
    const spans = known.map((change) =>
      spanLabel(
        new Date(`${change[end][0]}T12:00:00`),
        new Date(`${change[end][1]}T12:00:00`),
        now,
      ),
    );
    return new Set(spans).size === 1 ? spans[0] : null;
  };
  const [before, after] = [days("firstDays"), days("lastDays")];
  // The halves of a blood pressure that were read on different days can't share one sentence.
  if (!before || !after) return null;
  const text = (end: "first" | "last") =>
    known.length > 1
      ? `${known.map((change) => Math.round(change[end])).join(" / ")} mmHg`
      : format((known[0] as (typeof known)[number])[end]);
  const [first, last] = [text("first"), text("last")];
  const moved =
    (known[0] as (typeof known)[number]).last - (known[0] as (typeof known)[number]).first;
  return (
    <p className="hlt-trend-copy">
      {first === last
        ? `The same on average, ${last}, for ${before} and ${after}.`
        : `${known.length > 1 ? "From" : moved > 0 ? "Up from" : "Down from"} an average of ${first} (${before}) to ${last} (${after}).`}
    </p>
  );
}
function MetricContent({ card }: { card: (typeof CATALOGUE)[number] }) {
  const [range, setRange] = useState<"7d" | "30d" | "1y">("30d");
  const [table, setTable] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const kind: MetricKind = card.kinds[0];
  const hasGoal = kind === "steps" || kind === "sleep" || kind === "weight";
  const { goals, stored, load, save } = useGoals(hasGoal);
  const [editing, setEditing] = useState<StoredGoals | null>(null);
  const target = hasGoal ? goals[kind] : undefined;
  const goal =
    target === undefined
      ? undefined
      : {
          value: kind === "sleep" ? target / 3600 : target,
          label: `${kind === "weight" ? "Target weight" : "Daily goal"} ${readingText(kind, target)}`,
        };
  /** How many periods before the current one. */
  const [back, setBack] = useState(0);
  const primary = useMetric(kind, range, back);
  // A null secondary metric keeps hook order fixed without duplicate shard reads.
  const secondary = useMetric(card.kinds[1] ?? null, range, back);
  const { invalidate, removeReading, store } = useHealth();
  const heading = useRef<HTMLHeadingElement>(null);
  const deleted = useRef(false);
  const add = useMeasurement();
  const pressure = card.id === "blood-pressure";
  const weekly = range === "1y";
  const now = new Date();
  const period = metricRange(range, now, back);
  const lastDay = shift(period.end, -1);
  const span = weekly ? monthsLabel(period.start, lastDay) : spanLabel(period.start, lastDay, now);
  const move = (by: number) => {
    setBack(back + by);
    setShown(PAGE);
  };
  const primaryData =
    primary.status === "ready" || primary.status === "empty" ? primary.data : null;
  const secondaryData =
    pressure && (secondary.status === "ready" || secondary.status === "empty")
      ? secondary.data
      : null;
  const series = [
    {
      label: pressure ? "Systolic" : card.label,
      aggregation: card.aggregation,
      buckets: primaryData?.buckets ?? [],
    },
    ...(pressure
      ? [
          {
            label: "Diastolic",
            aggregation: card.aggregation,
            buckets: secondaryData?.buckets ?? [],
          },
        ]
      : []),
  ];
  const format = (value: number) => chartValueText(kind, value);
  const axis = chartScale(kind);
  // Steps are still being counted today, so an unfinished day is no low point.
  const partial = card.id === "steps" && !weekly && series[0]?.buckets.length !== 1;
  const settled = series.map(({ buckets }) =>
    buckets
      .filter((bucket) => !partial || bucket.key !== diaryDay(now))
      .map((bucket) => bucket.value),
  );
  // A day of a total is a sum; for anything else the extremes are single readings, as listed below.
  const extremes = isTotal(kind)
    ? settled
    : [primaryData, ...(pressure ? [secondaryData] : [])].map(
        (data) => data?.entries.map(({ value }) => value) ?? [],
      );
  const extreme = isTotal(kind) ? (weekly ? " week" : " day") : "";
  const both = (groups: readonly number[][], pick: (values: number[]) => number | null) => {
    const texts = groups.map((values) => {
      const value = values.length ? pick(values) : null;
      return value === null ? "—" : pressure ? String(Math.round(value)) : format(value);
    });
    return pressure ? `${texts.join(" / ")} mmHg` : (texts[0] as string);
  };
  const changes = series.map(({ buckets }) =>
    periodChange(
      card.id,
      buckets.filter((bucket) => !partial || bucket.key !== diaryDay(now)),
      weekly,
      diaryDay(lastDay),
    ),
  );
  const entries = entriesOf(kind, primaryData?.entries ?? [], secondaryData?.entries ?? []);
  const latest = entries[0];
  const first = entries.at(-1);
  const days = weekly ? 365 : range === "7d" ? 7 : 30;
  const reached =
    goal && kind !== "weight" && primaryData
      ? primaryData.days.filter(({ value }) =>
          kind === "sleep" ? reachesHours(value, goal.value) : value >= goal.value,
        ).length
      : undefined;
  const missing = days - (primaryData?.days.length ?? 0);
  const leftOut = new Set([...(primaryData?.leftOut ?? []), ...(secondaryData?.leftOut ?? [])]);
  const sources = new Set(entries.map(({ source }) => source));
  return (
    <div className="hlt-page">
      <Link href="/health" className="hlt-back">
        <span className="suite-rtl-mirror">←</span> Summary
      </Link>
      <header className="hlt-page-header">
        <h1>{card.label}</h1>
        <Button className="hlt-main-action" onClick={() => add(card.id)}>
          <Plus size={16} aria-hidden="true" />
          <span>Add {card.label.toLowerCase()}</span>
        </Button>
      </header>
      <div className="hlt-chart-toolbar">
        <fieldset className="hlt-ranges" aria-label="Time range">
          {RANGES.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={range === value ? "secondary" : "ghost"}
              aria-pressed={range === value}
              onClick={() => {
                setRange(value);
                setBack(0);
                setShown(PAGE);
              }}
            >
              {label}
            </Button>
          ))}
        </fieldset>
        <div className="hlt-chart-choices">
          {unitOf(kind) && <UnitsButton />}
          <button type="button" className="hlt-text-button" onClick={() => setTable(!table)}>
            {table ? "Show as chart" : "Show as table"}
          </button>
        </div>
      </div>
      <section className="hlt-week-nav" aria-label="Period">
        <Button variant="ghost" size="sm" aria-label="Earlier" onClick={() => move(1)}>
          <ChevronLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
        </Button>
        <p role="status">{span}</p>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Later"
          disabled={back === 0}
          onClick={() => move(-1)}
        >
          <ChevronRight className="suite-rtl-mirror" size={20} aria-hidden="true" />
        </Button>
      </section>
      {hasGoal && (
        <div className="hlt-metric-goal">
          <div>
            {goal && (
              <p>
                <strong>{goal.label}</strong>
              </p>
            )}
            {reached !== undefined && (
              <p className="hlt-small hlt-muted">
                Reached on {reached} of {days} days.
                {missing > 0 && ` ${missing} ${missing === 1 ? "day" : "days"} without readings.`}
              </p>
            )}
          </div>
          <button
            type="button"
            className="hlt-text-button"
            disabled={!stored}
            onClick={() => setEditing(stored)}
          >
            {goal ? "Edit goals" : "Set goals"}
          </button>
        </div>
      )}
      {primary.status === "loading" || secondary.status === "loading" ? (
        <LoadingSkeleton preset="detail" label="Loading metric history" />
      ) : primary.status === "error" || secondary.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : !latest ? (
        <>
          <EmptyState
            title={leftOut.size ? "No readings to show in this range" : "No readings in this range"}
            body={
              weekly
                ? "Add a reading, or import some from Apple Health or a spreadsheet."
                : "Choose a longer range, look earlier or add a reading."
            }
            primaryAction={
              <Button onClick={() => add(card.id)}>Add {card.label.toLowerCase()}</Button>
            }
          />
          <UnitNote count={leftOut.size} />
        </>
      ) : (
        <>
          <section className="hlt-panel" aria-label={`${card.label} trend`}>
            <p className="hlt-latest">
              {back ? "Last in this period" : isTotal(kind) ? "Most recent entry" : "Latest"}:{" "}
              <strong>{latest.text}</strong>{" "}
              <span className="hlt-muted">{whenLabel(latest.readings[0] as Measurement, now)}</span>
            </p>
            {weekly && first && (
              <p className="hlt-muted hlt-small">
                Readings from {shortDay(first.at, now)}. Each week shows its average.
              </p>
            )}
            {table ? (
              <BucketTable
                series={series}
                unit={unitText(kind)}
                weekly={weekly}
                format={(value) => format(value).replace(unitText(kind), "").trim()}
              />
            ) : (
              <TrendChart
                bounds={[diaryDay(period.start), diaryDay(lastDay)]}
                goal={goal}
                series={series}
                unit={axis.unit}
                scale={axis.of}
                format={format}
                weekly={weekly}
                label={`${card.label}, ${back ? `${weekly ? "each week's average" : "each day"}, ${span}` : weekly ? "each week's average over the last year" : `each day over the last ${range === "7d" ? "7" : "30"} days`}.`}
              />
            )}
            <ChangeText changes={changes} format={format} now={now} />
          </section>
          <dl className="hlt-stats">
            {(
              [
                [isTotal(kind) ? "Daily average" : "Average", settled, average],
                [`Lowest${extreme}`, extremes, (values: number[]) => values.reduce(least)],
                [`Highest${extreme}`, extremes, (values: number[]) => values.reduce(most)],
              ] as const
            ).map(([name, groups, pick]) => (
              <div className="hlt-stat" key={name}>
                <dt>{name}</dt>
                <dd>{both(groups, pick)}</dd>
              </div>
            ))}
          </dl>
          <UnitNote count={leftOut.size} />
          {primaryData && primaryData.overlapping > 0 && (
            <p className="hlt-muted hlt-small">
              Where more than one device, app or file has the same day, the one with the highest
              total counts. They aren't added together.
            </p>
          )}
          <section>
            <div className="hlt-section-heading">
              <h2 ref={heading} tabIndex={-1}>
                Entries
              </h2>
              {sources.size === 1 && (
                <span className="hlt-muted">Source: {[...sources][0] || "not recorded"}</span>
              )}
            </div>
            <div className="hlt-entry-list">
              {entries.slice(0, shown).map((entry) => (
                <article key={entry.key} className="hlt-entry">
                  <div>
                    <strong>{entry.text}</strong>
                    {entry.note && <p>{entry.note}</p>}
                  </div>
                  <div className="hlt-entry-end">
                    <p className="hlt-muted hlt-small">
                      {whenLabel(entry.readings[0] as Measurement, now)}
                      {sources.size > 1 && ` · ${entry.source || "Source not recorded"}`}
                    </p>
                    {entry.readings.every((reading) => canChange(store, reading)) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            variant="ghost"
                            label={`Actions for ${entry.text}, ${whenLabel(entry.readings[0] as Measurement, now)}`}
                          >
                            <MoreHorizontal size={18} aria-hidden="true" />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          onCloseAutoFocus={(event) => {
                            if (!deleted.current) return;
                            // The row has gone, so focus goes to the list it was in.
                            deleted.current = false;
                            event.preventDefault();
                            (heading.current ?? document.getElementById("main-content"))?.focus();
                          }}
                        >
                          <DropdownMenuItem onSelect={() => add(card.id, entry.readings)}>
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              deleted.current = true;
                              void removeReading(entry.readings, entry.text);
                            }}
                          >
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {entries.length > shown && (
              <Button variant="outline" className="hlt-more" onClick={() => setShown(shown + 50)}>
                Show more
              </Button>
            )}
          </section>
        </>
      )}
      {editing && (
        <GoalsSheet stored={editing} load={load} save={save} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
