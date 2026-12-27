// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useId, useRef, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { shortDay } from "../lib/format";
import type { AggregatedBucket } from "../lib/stats";

/** Keep SVG text in screen pixels when a chart is narrow. */
export function useSvgWidth() {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(680);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(220, Math.min(1200, entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
export interface ChartSeries {
  label: string;
  aggregation: "sum" | "mean";
  buckets: readonly AggregatedBucket[];
}
const plain = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const dayText = (key: string) => shortDay(new Date(`${key}T12:00:00`), new Date());
type Format<T = string> = (value: number) => T;
function bucketText(
  series: ChartSeries,
  bucket: AggregatedBucket,
  format: Format,
  weekly: boolean,
) {
  const noun = weekly && series.aggregation === "sum" ? "days" : "readings";
  const how = series.aggregation === "sum" && !weekly ? "total" : "average";
  const from = bucket.count > 1 ? ` ${how} of ${bucket.count} ${noun}:` : "";
  return `${series.label}, ${weekly ? "week from " : ""}${dayText(bucket.key)}:${from} ${format(bucket.value)}`;
}
/** Round numbers for the scale, three to five steps of it. */
function axis(low: number, high: number) {
  const rough = (high - low || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((size) => size * magnitude >= rough) as number) * magnitude;
  const bottom = Math.floor(low / step) * step;
  const count = Math.max(1, Math.ceil((high - bottom) / step));
  return {
    bottom,
    top: bottom + step * count,
    ticks: Array.from({ length: count + 1 }, (_, index) => bottom + step * index),
  };
}
/** How many days or weeks the first and last points are apart. */
function slots(keys: readonly string[]) {
  const days = keys.map((key) => Date.parse(key) / 86_400_000);
  const gaps = days.slice(1).map((day, index) => day - (days[index] as number));
  return gaps.length ? ((days.at(-1) as number) - (days[0] as number)) / Math.min(...gaps) : 1;
}
export function TrendChart({
  series,
  unit,
  label,
  format = (value) => `${plain(value)} ${unit}`,
  scale: inUnit = (value) => value,
  weekly = false,
  bounds,
  goal,
}: {
  series: ChartSeries[];
  /** What the axis counts in. */
  unit: string;
  /** A bucket's value in that unit, when it is kept in another. */
  scale?: Format<number>;
  label: string;
  /** A value with its unit, for the readout. */
  format?: Format;
  weekly?: boolean;
  /** First and last calendar day shown, including any days with no readings. */
  bounds?: readonly [string, string];
  goal?: { value: number; label: string } | undefined;
}) {
  const id = useId();
  const { ref, width } = useSvgWidth();
  const [tooltipPoint, setTooltip] = useState("");
  const [activePoint, setActivePoint] = useState("");
  const pointLabels = new Map<string, string>(
    series.flatMap((item, index) =>
      item.buckets.map(
        (bucket) => [`${index}:${bucket.key}`, bucketText(item, bucket, format, weekly)] as const,
      ),
    ),
  );
  const selected = pointLabels.has(activePoint) ? activePoint : pointLabels.keys().next().value;
  const tooltip = pointLabels.get(tooltipPoint) ?? "";
  const latest = series
    .flatMap((item) => {
      const bucket = item.buckets.at(-1);
      return bucket ? [`Latest: ${bucketText(item, bucket, format, weekly)}.`] : [];
    })
    .join(" ");
  const keys = [
    ...new Set(series.flatMap((item) => item.buckets.map((bucket) => bucket.key))),
  ].sort();
  const values = series.flatMap((item) => item.buckets.map((bucket) => inUnit(bucket.value)));
  if (goal) values.push(inUnit(goal.value));
  // Totals are bars, which only compare honestly from zero.
  const bars = series.every((item) => item.aggregation === "sum");
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  const pad = Math.max((highest - lowest) * 0.15, unit === "st" || unit === "ft" ? 0.25 : 1);
  const {
    bottom,
    top,
    ticks: scale,
  } = axis(bars ? 0 : Math.max(0, lowest - pad), bars ? highest : highest + pad);
  const first = Date.parse(bounds?.[0] ?? keys[0] ?? "2000-01-01");
  const last = Date.parse(bounds?.[1] ?? keys.at(-1) ?? "2000-01-01");
  const span = last - first;
  const count = bounds ? 1 + span / (86_400_000 * (weekly ? 7 : 1)) : slots(keys);
  const barWidth = Math.max(2, Math.min(28, ((width - 110) / Math.max(1, count)) * 0.7));
  // Half a bar at each end, so the first one stays clear of the axis numbers.
  const inset = bars ? barWidth / 2 + 4 : 0;
  const x = (key: string) =>
    70 +
    inset +
    // A partial first week can start before the first day of the selected period.
    (Math.max(0, Date.parse(key) - first) / (span || 1)) * (width - 110 - inset * 2);
  const y = (value: number) => 218 - ((value - bottom) / (top - bottom || 1)) * 180;
  const ticks = bounds
    ? [bounds[0], new Date(first + span / 2).toISOString().slice(0, 10), bounds[1]]
    : [
        ...new Set(
          [keys[0], keys[Math.floor(keys.length / 2)], keys.at(-1)].filter(
            (key): key is string => !!key,
          ),
        ),
      ];
  return (
    <div className="hlt-chart-wrap">
      {/* biome-ignore lint/a11y/useSemanticElements: SVG group exposes keyboard points; a fieldset cannot replace this SVG. */}
      <svg
        ref={ref}
        viewBox={`0 0 ${width} 268`}
        role="group"
        aria-label={`${label} ${latest}${goal ? ` Dashed line. ${goal.label}.` : ""}`}
        className="hlt-chart"
        aria-describedby={id}
      >
        <text x="12" y="20">
          {unit}
        </text>
        {scale.map((value) => {
          return (
            <g key={value}>
              <line
                x1="70"
                x2={width - 40}
                y1={y(value)}
                y2={y(value)}
                className="hlt-chart-grid"
              />
              <text x="58" y={y(value) + 4} textAnchor="end">
                {value.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
              </text>
            </g>
          );
        })}
        {ticks.map((key) => (
          <text key={key} x={x(key)} y="248" textAnchor="middle">
            {new Date(`${key}T12:00:00`).toLocaleDateString(dateLocale(), {
              day: "numeric",
              month: "short",
            })}
          </text>
        ))}
        {series.map((item, seriesIndex) => (
          <g key={item.label}>
            {bars ? (
              item.buckets.map((bucket) => (
                // biome-ignore lint/a11y/noStaticElementInteractions: The focusable point below carries the same readout.
                <rect
                  key={bucket.key}
                  className="hlt-chart-bar"
                  x={x(bucket.key) - barWidth / 2}
                  y={y(inUnit(bucket.value))}
                  width={barWidth}
                  height={218 - y(inUnit(bucket.value))}
                  rx="2"
                  data-active={tooltipPoint === `${seriesIndex}:${bucket.key}` || undefined}
                  onMouseEnter={() => setTooltip(`${seriesIndex}:${bucket.key}`)}
                  onMouseLeave={() => setTooltip("")}
                />
              ))
            ) : (
              <polyline
                fill="none"
                stroke={seriesIndex ? "var(--info)" : "var(--app-health)"}
                strokeDasharray={seriesIndex ? "5 3" : undefined}
                strokeWidth="2"
                strokeLinejoin="round"
                points={item.buckets
                  .map((bucket) => `${x(bucket.key)},${y(inUnit(bucket.value))}`)
                  .join(" ")}
              />
            )}
            {item.buckets.map((bucket) => {
              const text = bucketText(item, bucket, format, weekly);
              const pointId = `${seriesIndex}:${bucket.key}`;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG points expose keyboard tooltips through button semantics.
                <circle
                  key={bucket.key}
                  cx={x(bucket.key)}
                  cy={y(inUnit(bucket.value))}
                  r={bars || keys.length > 40 ? 3 : 4}
                  fill={bars ? "transparent" : seriesIndex ? "var(--info)" : "var(--app-health)"}
                  tabIndex={selected === pointId ? 0 : -1}
                  role="button"
                  aria-label={text}
                  onClick={() => setTooltip(pointId)}
                  onKeyDown={(event) => {
                    const points = Array.from(
                      ref.current?.querySelectorAll<SVGCircleElement>('circle[role="button"]') ??
                        [],
                    );
                    const index = points.indexOf(event.currentTarget);
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? points.length - 1
                          : event.key === "ArrowRight" || event.key === "ArrowDown"
                            ? (index + 1) % points.length
                            : event.key === "ArrowLeft" || event.key === "ArrowUp"
                              ? (index - 1 + points.length) % points.length
                              : null;
                    if (next !== null) {
                      event.preventDefault();
                      points[next]?.focus();
                    }
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setTooltip(pointId);
                    }
                  }}
                  onFocus={() => {
                    setActivePoint(pointId);
                    setTooltip(pointId);
                  }}
                  onBlur={() => setTooltip("")}
                  onMouseEnter={() => setTooltip(pointId)}
                  onMouseLeave={() => setTooltip("")}
                >
                  <title>{text}</title>
                </circle>
              );
            })}
          </g>
        ))}
        {goal && (
          <line
            className="hlt-chart-goal"
            x1="70"
            x2={width - 40}
            y1={y(inUnit(goal.value))}
            y2={y(inUnit(goal.value))}
            stroke="var(--foreground)"
            strokeWidth="2"
            strokeDasharray="6 4"
            pointerEvents="none"
          />
        )}
      </svg>
      <p id={id} className="hlt-chart-tooltip" role="status">
        {tooltip ||
          `Tap or point at a ${bars ? "bar" : "point"}, or use the arrow keys, to see its value.`}
      </p>
      {series.length > 1 && (
        <div className="hlt-legend">
          {series.map((item, index) => (
            <span key={item.label}>
              <span
                aria-hidden="true"
                className={index ? "hlt-key-secondary" : "hlt-key-primary"}
              />
              {item.label}
              {index ? " (dashed)" : ""}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
export function BucketTable({
  series,
  unit,
  format = plain,
  weekly = false,
}: {
  series: ChartSeries[];
  unit: string;
  format?: Format;
  weekly?: boolean;
}) {
  const keys = [
    ...new Set(series.flatMap((item) => item.buckets.map((bucket) => bucket.key))),
  ].sort();
  return (
    <div className="hlt-table-scroll">
      <table className="hlt-table">
        <caption>
          {weekly ? "Week by week" : "Day by day"}
          {unit ? `, in ${unit}` : ""}
        </caption>
        <thead>
          <tr>
            <th scope="col">{weekly ? "Week from" : "Day"}</th>
            {series.map((item) => (
              <th scope="col" key={item.label}>
                {item.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <th scope="row">{dayText(key)}</th>
              {series.map((item) => {
                const bucket = item.buckets.find((entry) => entry.key === key);
                return <td key={item.label}>{bucket ? format(bucket.value) : "—"}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
