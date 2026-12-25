// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useId } from "react";
import { labelledTicks, linearScale, niceDomain, toTime } from "./scale.js";
import {
  checkSeries,
  DASHES,
  DataTable,
  Empty,
  extent,
  Frame,
  Legend,
  type Mark,
  numberText,
  rawX,
  skippedNote,
  Tooltip,
  timeText,
  usePoints,
  withUnit,
  XAxis,
  YAxis,
} from "./shared.js";
import type { LineChartProps, XValue } from "./types.js";

function mode(x: XValue) {
  return typeof x === "number" ? "number" : "time";
}
function prepare({ series, events = [], formatX }: LineChartProps) {
  checkSeries(series.length);
  const first = series.flatMap((s) => s.points)[0];
  const kind = first ? mode(first.x) : events[0] ? mode(events[0].x) : "number";
  const read = (value: XValue) => {
    if (mode(value) !== kind) throw new TypeError("LineChart cannot mix numeric and time x values");
    // Non-finite numeric values and invalid Date objects are counted as skipped observations.
    return value instanceof Date ? value.getTime() : toTime(value);
  };
  let skipped = 0;
  const groups = series.map((s, slot) => ({
    ...s,
    slot,
    points: s.points
      .flatMap((p, index) => {
        const x = read(p.x);
        if (!Number.isFinite(x) || !Number.isFinite(p.y)) {
          skipped++;
          return [];
        }
        return [{ ...p, x, index, key: `point:${s.id}:${index}` }];
      })
      .sort((a, b) => a.x - b.x),
  }));
  const markers = events.flatMap((e, i) => {
    const x = read(e.x);
    if (!Number.isFinite(x)) {
      skipped++;
      return [];
    }
    return [{ ...e, x, key: `event:${i}` }];
  });
  // Whole days and a caller's own wording need no time zone; clock times shown as UTC do.
  const wholeDay = (x: XValue) => typeof x === "string" && !x.includes("T");
  const clock =
    kind === "time" &&
    !formatX &&
    ![...series.flatMap((s) => s.points), ...events].every((p) => wholeDay(p.x));
  return { groups, markers, skipped, kind, clock };
}
type Prepared = ReturnType<typeof prepare>;
/** The caller's range as it is, or one that ends on round values, so that its lowest is labelled. */
function verticalAxis(
  { groups }: Prepared,
  { yDomain, band }: LineChartProps,
  format: (v: number) => string,
) {
  if (yDomain) return { domain: yDomain, ticks: labelledTicks(yDomain, 5, format) };
  const edges = band && Number.isFinite(band.from) && Number.isFinite(band.to);
  return niceDomain(
    extent([
      ...groups.flatMap((s) => s.points.map((p) => p.y)),
      ...(edges ? [band.from, band.to] : []),
    ]),
    5,
    format,
  );
}
export function LineChart(props: LineChartProps) {
  const prepared = prepare(props);
  const formatX = props.formatX ?? (prepared.kind === "time" ? timeText : numberText);
  const formatY = props.formatY ?? numberText;
  const formatValue = props.formatValue ?? formatY;
  const displayX = (value: XValue) => {
    const x = value instanceof Date ? value.getTime() : toTime(value);
    return Number.isFinite(x) ? formatX(x) : rawX(value);
  };
  const domain = props.yDomain;
  const vertical = verticalAxis(prepared, props, formatY);
  // A caller who sets the range knows where it starts.
  const from = props.yDomain ? 0 : Math.min(...vertical.domain);
  // With headings of its own, a table of one series needn't name it on every row.
  const named = !props.columns || props.series.length > 1;
  const outside = domain
    ? prepared.groups
        .flatMap((s) => s.points)
        .filter((p) => p.y < Math.min(...domain) || p.y > Math.max(...domain)).length
    : 0;
  return (
    <Frame
      {...props}
      note={[
        skippedNote(prepared.skipped),
        from > 0 && prepared.groups.some((s) => s.points.length)
          ? `The scale starts at ${withUnit(formatY(from), props.unit)}, not at zero.`
          : "",
        outside
          ? `${outside} ${outside === 1 ? "value is" : "values are"} outside the shown range.`
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
      table={
        <>
          <DataTable
            title={props.title}
            headers={[
              ...(named ? ["Series"] : []),
              ...(props.columns ?? ["X", withUnit("Value", props.unit), "Label"]),
            ]}
            rows={props.series.flatMap((s) =>
              s.points.map((p) => [
                ...(named ? [s.label] : []),
                displayX(p.x),
                formatValue(p.y),
                p.label ?? "",
              ]),
            )}
          />
          {props.band && Number.isFinite(props.band.from) && Number.isFinite(props.band.to) && (
            <p>
              Reference range:{" "}
              {withUnit(`${formatY(props.band.from)}–${formatY(props.band.to)}`, props.unit)} (
              {props.band.label})
            </p>
          )}
          {!!props.events?.length && (
            <DataTable
              title={`${props.title} events`}
              headers={["X", "Event"]}
              rows={props.events.map((event) => [displayX(event.x), event.label])}
            />
          )}
        </>
      }
    >
      {(width, height) => (
        <>
          <LinePlot
            {...props}
            {...prepared}
            width={width}
            height={height}
            formatX={formatX}
            formatY={formatY}
            formatValue={formatValue}
            vertical={vertical}
            axisFormatX={
              props.formatX ??
              (prepared.kind === "time" ? (n) => timeText(n).slice(0, 10) : numberText)
            }
          />
          <Legend series={props.series} />
        </>
      )}
    </Frame>
  );
}
function LinePlot({
  groups,
  markers,
  clock,
  kind,
  width,
  height,
  unit,
  title,
  vertical,
  formatX,
  formatY,
  formatValue,
  onSelect,
  chosen,
  band,
  axisFormatX,
}: LineChartProps &
  Prepared & {
    width: number;
    height: number;
    formatX: (n: number) => string;
    formatY: (n: number) => string;
    formatValue: (n: number) => string;
    vertical: ReturnType<typeof verticalAxis>;
    axisFormatX: (n: number) => string;
  }) {
  const left = 62,
    right = width - 16,
    top = 42,
    bottom = height - 48;
  const all = groups.flatMap((s) => s.points);
  const xd = extent([...all.map((p) => p.x), ...markers.map((e) => e.x)], false, kind === "time");
  const bandValid = band && Number.isFinite(band.from) && Number.isFinite(band.to);
  const yd = vertical.domain;
  const x = linearScale(xd, [left, right]),
    y = linearScale(yd, [bottom, top]);
  const pointMarks: (Mark & { slot: number; choose: () => void })[] = groups.flatMap((s) =>
    s.points
      .filter((p) => p.y >= Math.min(...yd) && p.y <= Math.max(...yd))
      .map((p) => ({
        slot: s.slot,
        choose: () => onSelect?.(s.id, p.index),
        key: p.key,
        px: x(p.x),
        py: y(p.y),
        text: `${s.label}, ${formatX(p.x)}: ${withUnit(formatValue(p.y), unit)}${p.label ? `, ${p.label}` : ""}`,
      })),
  );
  const eventMarks: Mark[] = markers.map((event) => ({
    key: event.key,
    px: x(event.x),
    py: top + 12,
    text: `${formatX(event.x)}: ${event.label}`,
  }));
  const marks = [...pointMarks, ...eventMarks];
  const interaction = usePoints(
    marks,
    (mark) => pointMarks.find((point) => point.key === mark.key)?.choose(),
    chosen && `point:${chosen.series}:${chosen.index}`,
  );
  const clip = useId();
  const tickValues = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);
  const ticks = [
    ...new Set([
      tickValues[0],
      // The middle label sits at the value nearest the middle of the axis, not the middle index.
      ...(width >= 480
        ? [nearest(tickValues, ((tickValues[0] ?? 0) + (tickValues.at(-1) ?? 0)) / 2)]
        : []),
      tickValues.at(-1),
    ]),
  ].filter((v): v is number => v !== undefined);
  return (
    <div className="sc-plot">
      {/* biome-ignore lint/a11y/useSemanticElements: interactive SVG data points need a group, not an HTML fieldset. */}
      <svg
        width={width}
        height={height}
        role="group"
        aria-label={`${title} plot`}
        className="sc-svg"
        {...interaction.plot((dx, dy) => Math.abs(dx) + Math.abs(dy) * 1e-6, {
          left,
          right,
          top,
          bottom,
        })}
      >
        <defs>
          <clipPath id={clip}>
            <rect
              x={left - 12}
              y={top}
              width={Math.max(0, right - left + 24)}
              height={bottom - top}
            />
          </clipPath>
        </defs>
        <YAxis
          domain={yd}
          ticks={vertical.ticks}
          scale={y}
          left={left}
          right={right}
          top={top}
          bottom={bottom}
          format={formatY}
          label={unit}
        />
        <XAxis values={ticks} scale={x} bottom={bottom} format={axisFormatX} />
        {clock && (
          <text className="sc-axis" x={right} y={height - 4} textAnchor="end">
            UTC
          </text>
        )}
        <g clipPath={`url(#${clip})`}>
          {bandValid && (
            <g>
              <rect
                className="sc-band"
                x={left}
                y={Math.min(y(band.from), y(band.to))}
                width={Math.max(0, right - left)}
                height={Math.abs(y(band.from) - y(band.to))}
              />
              <text
                className="sc-band-label"
                x={left + 8}
                y={Math.max(
                  top + 14,
                  Math.min(bottom - 4, Math.min(y(band.from), y(band.to)) + 14),
                )}
              >
                {band.label}
              </text>
            </g>
          )}
          {markers.map((event, i) => {
            const mark = eventMarks[i];
            if (!mark) return null;
            return (
              <g
                key={event.key}
                {...interaction.props(mark, pointMarks.length + i)}
                className="sc-point sc-event-point"
              >
                <line className="sc-event" x1={mark.px} x2={mark.px} y1={top} y2={bottom} />
                <circle className="sc-hit" cx={mark.px} cy={mark.py} r="12" />
                <text className="sc-event-label" x={mark.px + 4} y={mark.py}>
                  {event.label}
                </text>
              </g>
            );
          })}
          {interaction.active && (
            <line
              className="sc-crosshair"
              x1={interaction.active.px}
              x2={interaction.active.px}
              y1={top}
              y2={bottom}
            />
          )}
          {groups.map((s) => (
            <polyline
              key={s.id}
              className={`sc-line sc-series-${s.slot + 1}`}
              points={s.points.map((p) => `${x(p.x)},${y(p.y)}`).join(" ")}
              strokeDasharray={DASHES[s.slot]}
            />
          ))}
        </g>
        {pointMarks.map((mark, i) => {
          const slot = mark.slot;
          return (
            <g
              key={mark.key}
              {...interaction.props(mark, i)}
              className={`sc-point sc-series-${slot + 1}${pointMarks.length * 12 > right - left ? " sc-dense" : ""}${interaction.activeClass(mark)}`}
            >
              <circle className="sc-hit" cx={mark.px} cy={mark.py} r="12" />
              <circle className="sc-mark" cx={mark.px} cy={mark.py} r="4" />
            </g>
          );
        })}
        {!pointMarks.length && (
          <Empty
            width={width}
            height={height}
            message={all.length ? "No values in the shown range" : "No data yet"}
          />
        )}
      </svg>
      <Tooltip mark={interaction.active} id={interaction.tooltipId} width={width} height={height} />
    </div>
  );
}
// AUTHORED-BY Claude Opus 5.5
function nearest(values: readonly number[], target: number): number | undefined {
  let best: number | undefined;
  for (const v of values)
    if (best === undefined || Math.abs(v - target) < Math.abs(best - target)) best = v;
  return best;
}
