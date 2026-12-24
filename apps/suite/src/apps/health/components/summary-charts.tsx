// AUTHORED-BY Claude Opus 5.6
"use client";
import { dateLocale } from "@/lib/dates";
import type { DayValue, PressureReading } from "../lib/data/dashboard";
import { chartValueText, dayLabel, reachesHours, shortDay } from "../lib/format";
import type { MetricKind } from "../lib/model";

const noon = (day: string) => new Date(`${day}T12:00:00`);
const spoken = (days: readonly DayValue[], kind: MetricKind, now: Date) =>
  days
    .map(
      ({ day, value }) =>
        `${dayLabel(noon(day), now)} ${value === null ? "nothing recorded" : chartValueText(kind, value)}`,
    )
    .join(", ");
const letter = (day: string) =>
  noon(day).toLocaleDateString(dateLocale(), { weekday: "short" }).slice(0, 2);

/** Seven daily totals. Today's bar is outlined while the day is still going. */
export function WeekBars({
  days,
  kind,
  now,
  goal,
  partial = false,
}: {
  days: readonly DayValue[];
  kind: MetricKind;
  now: Date;
  /** In the same units as the bars. */
  goal?: number | undefined;
  partial?: boolean;
}) {
  const top = Math.max(goal ?? 0, ...days.map(({ value }) => value ?? 0)) * 1.08 || 1;
  return (
    <div
      className="hlt-bars"
      role="img"
      aria-label={`Last 7 days: ${spoken(days, kind, now)}.${goal ? ` Goal ${chartValueText(kind, goal)}.` : ""}`}
    >
      <div className="hlt-bars-plot">
        {goal !== undefined && (
          <span className="hlt-bars-goal" style={{ bottom: `${(goal / top) * 100}%` }} />
        )}
        {days.map(({ day, value }, index) => (
          <span key={day} className="hlt-bars-column">
            {value !== null && (
              <span
                className="hlt-bar"
                data-partial={(partial && index === days.length - 1) || undefined}
                data-reached={
                  (goal !== undefined &&
                    (kind === "sleep" ? reachesHours(value, goal) : value >= goal)) ||
                  undefined
                }
                style={{ height: `${Math.max(2, (value / top) * 100)}%` }}
              />
            )}
          </span>
        ))}
      </div>
      <div className="hlt-bars-days">
        {days.map(({ day }, index) => (
          <span key={day} data-today={index === days.length - 1 || undefined}>
            {letter(day)}
          </span>
        ))}
      </div>
    </div>
  );
}

const WIDTH = 280;
const HEIGHT = 96;
/** A line through daily averages. Days without a reading are bridged, never drawn as zero. */
export function DayLine({
  days,
  kind,
  now,
}: {
  days: readonly DayValue[];
  kind: MetricKind;
  now: Date;
}) {
  const known = days.flatMap(({ day, value }, index) =>
    value === null ? [] : [{ day, value, index }],
  );
  if (!known.length) return null;
  const values = known.map(({ value }) => value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // A flat line sits in the middle rather than on the floor.
  const pad = Math.max((high - low) * 0.15, 0.5);
  const x = (index: number) => 6 + (index / (days.length - 1)) * (WIDTH - 12);
  const y = (value: number) => HEIGHT - ((value - low + pad) / (high - low + 2 * pad)) * HEIGHT;
  const last = known.at(-1) as (typeof known)[number];
  const first = days[0] as DayValue;
  return (
    <div className="hlt-line">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${shortDay(noon(first.day), now)} to today: between ${chartValueText(kind, low)} and ${chartValueText(kind, high)}, most recently ${chartValueText(kind, last.value)}.`}
      >
        <polyline
          points={known.map(({ index, value }) => `${x(index)},${y(value)}`).join(" ")}
          vectorEffect="non-scaling-stroke"
        />
        {days.length <= 7 &&
          known.map(({ day, index, value }) => (
            <circle key={day} cx={x(index)} cy={y(value)} r="2.5" />
          ))}
        <circle cx={x(last.index)} cy={y(last.value)} r="4.5" />
      </svg>
      <p className="hlt-line-ends" aria-hidden="true">
        <span>{shortDay(noon(first.day), now)}</span>
        <span>
          {chartValueText(kind, low)} to {chartValueText(kind, high)}
        </span>
        <span>Today</span>
      </p>
    </div>
  );
}

/** Each reading as a bar from its lower to its upper number. */
export function PressureBars({
  readings,
  now,
}: {
  readings: readonly PressureReading[];
  now: Date;
}) {
  const shown = readings.slice(-6);
  const lows = shown.map(({ systolic, diastolic }) => diastolic ?? systolic);
  const bottom = Math.min(...lows) - 8;
  const top = Math.max(...shown.map(({ systolic }) => systolic)) + 8;
  const percent = (value: number) => ((value - bottom) / (top - bottom)) * 100;
  return (
    <div
      className="hlt-bars hlt-pressure"
      role="img"
      aria-label={`Blood pressure readings: ${shown
        .map(
          ({ at, systolic, diastolic }) =>
            `${dayLabel(at, now)} ${Math.round(systolic)} over ${diastolic === null ? "not recorded" : Math.round(diastolic)}`,
        )
        .join(", ")}.`}
    >
      <div className="hlt-bars-plot">
        {shown.map(({ at, systolic, diastolic }) => (
          <span key={at.getTime()} className="hlt-bars-column">
            <span className="hlt-pressure-value" style={{ bottom: `${percent(systolic)}%` }}>
              {Math.round(systolic)}
            </span>
            <span
              className="hlt-bar"
              style={{
                bottom: `${percent(diastolic ?? systolic)}%`,
                height: `${Math.max(2, percent(systolic) - percent(diastolic ?? systolic))}%`,
              }}
            />
          </span>
        ))}
      </div>
      <div className="hlt-bars-days">
        {shown.map(({ at }) => (
          <span key={at.getTime()}>
            {at.toLocaleDateString(dateLocale(), { day: "numeric", month: "short" })}
          </span>
        ))}
      </div>
    </div>
  );
}
