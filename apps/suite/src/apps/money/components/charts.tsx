// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { type PointerEvent, type ReactNode, useId, useState } from "react";
import {
  type MonthTotals,
  type SpendingPace,
  shiftDays,
  type WorthHistory,
} from "../lib/data/figures";
import { formatMoney, minorUnits, money } from "../lib/reports";
import { dateText, dayText, monthTitle, shortMonth } from "./format";
import { Amount, amountText } from "./money-forms";

/** Rounds up to 1, 2, 2.5 or 5 times a power of ten. */
function niceMax(minor: number) {
  if (minor <= 0) return 100;
  const power = 10 ** Math.floor(Math.log10(minor));
  return ([1, 2, 3, 4, 5, 6, 8, 10].find((step) => step * power >= minor) ?? 10) * power;
}
const compact = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(minor / 10 ** minorUnits(currency));
const exact = (minor: number, currency: string) => formatMoney(money(currency, minor));

function Axis({ ticks, top, bottom, currency }: AxisProps) {
  return (
    <>
      {ticks.map((tick) => (
        <span
          key={tick}
          className="mon-grid-line"
          style={{ bottom: `${((tick - bottom) / (top - bottom)) * 100}%` }}
          aria-hidden="true"
        >
          <span>{compact(tick, currency)}</span>
        </span>
      ))}
    </>
  );
}
interface AxisProps {
  ticks: readonly number[];
  top: number;
  bottom: number;
  currency: string;
}

/**
 * A line chart that is read point by point: a range input over the plot moves the marker, so
 * pointer, touch, keyboard and screen readers all use the same control.
 */
function Plot({
  label,
  count,
  start,
  axis,
  valueText,
  tip,
  labels,
  children,
}: {
  label: string;
  count: number;
  /** The point the control rests on. */
  start: number;
  axis: AxisProps;
  valueText: (index: number) => string;
  tip: (index: number) => ReactNode;
  labels: readonly { index: number; text: string }[];
  children: (active: number | undefined) => ReactNode;
}) {
  const [at, setAt] = useState<number>();
  const [active, setActive] = useState(false);
  const index = Math.min(at ?? start, count - 1);
  const x = (value: number) => (count > 1 ? (value / (count - 1)) * 100 : 50);
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    setAt(Math.max(0, Math.min(count - 1, Math.round(share * (count - 1)))));
    setActive(true);
  };
  return (
    <div className="mon-plot">
      <div className="mon-plot-area">
        <Axis {...axis} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {children(active ? index : undefined)}
        </svg>
        <input
          type="range"
          aria-label={label}
          min={0}
          max={count - 1}
          step={1}
          value={index}
          aria-valuetext={valueText(index)}
          onChange={(event) => {
            setAt(Number(event.target.value));
            setActive(true);
          }}
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setActive(false)}
          onFocus={() => setActive(true)}
          onBlur={() => setActive(false)}
        />
        {active && (
          <div
            className="mon-plot-tip"
            aria-hidden="true"
            style={{ left: `${x(index)}%`, "--mon-shift": `${-x(index)}%` } as React.CSSProperties}
          >
            {tip(index)}
          </div>
        )}
      </div>
      <div className="mon-plot-labels" aria-hidden="true">
        {labels.map((item) => (
          <span key={item.index} style={{ left: `${x(item.index)}%` }}>
            {item.text}
          </span>
        ))}
      </div>
    </div>
  );
}

const path = (values: readonly number[], span: number, top: number, bottom = 0) =>
  values
    .map(
      (value, index) =>
        `${index ? "L" : "M"}${span > 1 ? (index / (span - 1)) * 100 : 50} ${100 - ((value - bottom) / (top - bottom)) * 100}`,
    )
    .join("");

/** This month's running total against last month's. */
export function PaceChart({
  pace,
  currency,
  today,
  names,
}: {
  pace: SpendingPace;
  currency: string;
  today: string;
  /** The month's name and the one before. */
  names: readonly [current: string, previous: string];
}) {
  // A longer month before still ends inside the plot.
  const count = Math.max(pace.days, pace.comparable ? pace.previous.length : 0);
  const top = niceMax(Math.max(...pace.current, ...(pace.comparable ? pace.previous : [0])));
  const last = pace.current.length - 1;
  const first = `${today.slice(0, 7)}-01`;
  const text = (minor: number | undefined) =>
    minor === undefined ? undefined : amountText(exact(minor, currency), currency);
  const lines = (index: number) =>
    [
      [names[0], text(pace.current[index])],
      ...(pace.comparable ? [[names[1], text(pace.previous[index])]] : []),
    ].filter((line): line is [string, string] => line[1] !== undefined);
  const heading = (index: number) =>
    index < pace.days ? dayText(shiftDays(first, index), today) : `Day ${index + 1}`;
  const end = pace.current[last] as number;
  return (
    <>
      {pace.comparable && (
        <ul className="mon-key" aria-hidden="true">
          <li>{names[0]}</li>
          <li data-before>{names[1]}</li>
        </ul>
      )}
      <Plot
        label="Spending so far, day by day"
        count={count}
        start={last}
        axis={{ ticks: [0, top / 2, top], top, bottom: 0, currency }}
        valueText={(index) =>
          `${heading(index)}: ${lines(index)
            .map(([name, value]) => `${name} ${value}`)
            .join(", ")}`
        }
        tip={(index) => (
          <>
            <strong>{heading(index)}</strong>
            {lines(index).map(([name, value]) => (
              <span key={name}>
                {name} <b>{value}</b>
              </span>
            ))}
          </>
        )}
        labels={[0, 7, 14, 21, pace.days - 1].map((index) => ({ index, text: String(index + 1) }))}
      >
        {(active) => (
          <>
            <path
              className="mon-area"
              d={`${path(pace.current, count, top)}L${(last / (count - 1)) * 100} 100L0 100Z`}
            />
            {pace.comparable && (
              <path className="mon-line-before" d={path(pace.previous, count, top)} />
            )}
            <path className="mon-line" d={path(pace.current, count, top)} />
            <path
              className="mon-dot"
              d={`M${(last / (count - 1)) * 100} ${100 - (end / top) * 100}h0`}
            />
            {active !== undefined && (
              <path className="mon-cursor" d={`M${(active / (count - 1)) * 100} 0V100`} />
            )}
          </>
        )}
      </Plot>
    </>
  );
}

/** Net worth at each month end. */
export function WorthChart({
  history,
  currency,
  today,
}: {
  history: WorthHistory;
  currency: string;
  today: string;
}) {
  const values = history.points.map((point) => point.total.minor);
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  // The range is padded, not started at zero, so a steady climb can be seen; the axis says so.
  const step = niceMax(Math.max(1, high - low)) / 2;
  const bottom = Math.floor(low / step) * step;
  const top = Math.max(bottom + step, Math.ceil(high / step) * step);
  const ticks = [bottom, (bottom + top) / 2, top];
  const name = (index: number) => {
    const date = (history.points[index] as WorthHistory["points"][number]).date;
    return date === today ? "Today" : dateText(date);
  };
  const value = (index: number) => exact(values[index] as number, currency);
  const every = Math.ceil(values.length / 6);
  return (
    <Plot
      label="Net worth over time"
      count={values.length}
      start={values.length - 1}
      axis={{ ticks, top, bottom, currency }}
      valueText={(index) => `${name(index)}: ${amountText(value(index), currency)}`}
      tip={(index) => (
        <>
          <strong>{name(index)}</strong>
          <b>{amountText(value(index), currency)}</b>
        </>
      )}
      labels={history.points.flatMap(({ date }, index) =>
        (values.length - 1 - index) % every === 0
          ? [{ index, text: date === today ? "Now" : shortMonth(date.slice(0, 7)) }]
          : [],
      )}
    >
      {(active) => (
        <>
          <path
            className="mon-area"
            d={`${path(values, values.length, top, bottom)}L100 100L0 100Z`}
          />
          <path className="mon-line" d={path(values, values.length, top, bottom)} />
          {active !== undefined && (
            <path className="mon-cursor" d={`M${(active / (values.length - 1)) * 100} 0V100`} />
          )}
        </>
      )}
    </Plot>
  );
}

/** Money out (and in) for each month; the months being reported on are marked. */
export function MonthBars({
  months,
  currency,
  marked,
  income = true,
}: {
  months: readonly MonthTotals[];
  currency: string;
  /** Months inside the period chosen on the page. */
  marked: (month: string) => boolean;
  income?: boolean;
}) {
  const [table, setTable] = useState(false);
  const [active, setActive] = useState<string>();
  const id = useId();
  const top = niceMax(
    Math.max(...months.flatMap((row) => [row.spent.minor, income ? row.income.minor : 0])),
  );
  const amount = (value: { minor: number }) => exact(value.minor, currency);
  const height = (minor: number) => `${(Math.max(0, minor) / top) * 100}%`;
  return (
    <section className="mon-panel" aria-labelledby={id}>
      <div className="mon-panel-heading">
        <h2 id={id}>Month by month</h2>
        <Button variant="ghost" size="sm" onClick={() => setTable(!table)}>
          {table ? "Show as bars" : "Show as table"}
        </Button>
      </div>
      {table ? (
        <table className="mon-simple-table">
          <caption className="sr-only">Money by month</caption>
          <thead>
            <tr>
              <th>Month</th>
              {income && <th>In</th>}
              <th>Out</th>
            </tr>
          </thead>
          <tbody>
            {months.map((row) => (
              <tr key={row.month}>
                <td>{monthTitle(row.month)}</td>
                {income && (
                  <td>
                    <Amount amount={amount(row.income)} currency={currency} />
                  </td>
                )}
                <td>
                  <Amount amount={amount(row.spent)} currency={currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          {income && (
            <ul className="mon-key" aria-hidden="true">
              <li data-in>In</li>
              <li>Out</li>
            </ul>
          )}
          <div className="mon-plot">
            <div className="mon-plot-area">
              <Axis ticks={[0, top / 2, top]} top={top} bottom={0} currency={currency} />
              <ul className="mon-months" aria-label="Money by month">
                {months.map((row, index) => (
                  <li key={row.month} data-marked={marked(row.month)}>
                    <button
                      type="button"
                      onPointerEnter={() => setActive(row.month)}
                      onPointerLeave={() => setActive(undefined)}
                      onFocus={() => setActive(row.month)}
                      onBlur={() => setActive(undefined)}
                      onClick={() => setActive(row.month)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setActive(undefined);
                      }}
                    >
                      {income && (
                        <span className="mon-bar-in" style={{ height: height(row.income.minor) }} />
                      )}
                      <span className="mon-bar-out" style={{ height: height(row.spent.minor) }} />
                      <span className="sr-only">
                        {monthTitle(row.month)}:{" "}
                        {income && `${amountText(amount(row.income), currency)} in, `}
                        {amountText(amount(row.spent), currency)} out
                      </span>
                    </button>
                    <span className="mon-month-label" aria-hidden="true">
                      {shortMonth(row.month)}
                    </span>
                    {active === row.month && (
                      <div
                        className="mon-plot-tip"
                        role="tooltip"
                        style={
                          {
                            left: "50%",
                            "--mon-shift": `${-((index + 0.5) / months.length) * 100}%`,
                          } as React.CSSProperties
                        }
                      >
                        <strong>{monthTitle(row.month)}</strong>
                        {income && (
                          <span>
                            In <b>{amountText(amount(row.income), currency)}</b>
                          </span>
                        )}
                        <span>
                          Out <b>{amountText(amount(row.spent), currency)}</b>
                        </span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
