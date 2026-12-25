// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useId } from "react";
import { leastSquares, linearScale, niceDomain, pearson } from "./scale.js";
import {
  DataTable,
  Empty,
  extent,
  Frame,
  type Mark,
  numberText,
  skippedNote,
  Tooltip,
  usePoints,
  withUnit,
  XAxis,
  YAxis,
} from "./shared.js";
import type { ScatterChartProps } from "./types.js";

export function ScatterChart(props: ScatterChartProps) {
  const { formatX = numberText, formatY = numberText, statistics = true } = props;
  const { formatXValue = formatX, formatYValue = formatY } = props;
  const points = props.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const r = props.trend
    ? pearson(
        points.map((p) => p.x),
        points.map((p) => p.y),
      )
    : undefined;
  const fit = r === undefined ? undefined : leastSquares(points);
  const trendText =
    props.trend && (statistics || !fit)
      ? fit
        ? `r = ${r?.toFixed(2)} (n = ${points.length}).`
        : "Not enough data for a trend."
      : "";
  return (
    <Frame
      {...props}
      note={[trendText, skippedNote(props.points.length - points.length)].filter(Boolean).join(" ")}
      table={
        <DataTable
          title={props.title}
          headers={[
            props.labelColumn ?? "Label",
            withUnit(props.xLabel, props.xUnit),
            withUnit(props.yLabel, props.yUnit),
          ]}
          rows={props.points.map((p) => [p.label ?? p.id, formatXValue(p.x), formatYValue(p.y)])}
        />
      }
    >
      {(width, height) => (
        <ScatterPlot {...props} points={points} fit={fit} width={width} height={height} />
      )}
    </Frame>
  );
}
function ScatterPlot({
  title,
  points,
  xLabel,
  yLabel,
  xUnit,
  yUnit,
  formatX = numberText,
  formatY = numberText,
  formatXValue = formatX,
  formatYValue = formatY,
  onSelect,
  chosen,
  fit,
  width,
  height,
}: ScatterChartProps & { fit: ReturnType<typeof leastSquares>; width: number; height: number }) {
  const left = 62,
    right = width - 16,
    top = 36,
    bottom = height - 64;
  const { domain: xd, ticks: xTicks } = niceDomain(extent(points.map((p) => p.x)), 5, formatX),
    { domain: yd, ticks: yTicks } = niceDomain(extent(points.map((p) => p.y)), 5, formatY);
  // The trend is drawn only as far as there are dots.
  const [from, to] = extent(points.map((p) => p.x));
  const x = linearScale(xd, [left, right]),
    y = linearScale(yd, [bottom, top]);
  const marks: Mark[] = points.map((p) => ({
    key: p.id,
    px: x(p.x),
    py: y(p.y),
    text: `${p.label ?? title}, ${xLabel}: ${withUnit(formatXValue(p.x), xUnit)}, ${yLabel}: ${withUnit(formatYValue(p.y), yUnit)}`,
  }));
  const interaction = usePoints(marks, (mark) => onSelect?.(mark.key), chosen);
  const clip = useId();
  return (
    <div className="sc-plot">
      {/* biome-ignore lint/a11y/useSemanticElements: interactive SVG needs group semantics. */}
      <svg
        className="sc-svg"
        width={width}
        height={height}
        role="group"
        aria-label={`${title} plot`}
        {...interaction.plot((dx, dy) => {
          const distance = Math.hypot(dx, dy);
          return distance <= 24 ? distance : Number.NaN;
        })}
      >
        <defs>
          <clipPath id={clip}>
            <rect x={left} y={top} width={Math.max(0, right - left)} height={bottom - top} />
          </clipPath>
        </defs>
        <YAxis
          domain={yd}
          ticks={yTicks}
          scale={y}
          left={left}
          right={right}
          top={top}
          bottom={bottom}
          format={formatY}
          label={withUnit(yLabel, yUnit)}
        />
        <XAxis
          values={xTicks}
          scale={x}
          bottom={bottom}
          format={formatX}
          label={withUnit(xLabel, xUnit)}
        />
        {fit && (
          <line
            className="sc-trend"
            clipPath={`url(#${clip})`}
            x1={x(from)}
            x2={x(to)}
            y1={y(fit.slope * from + fit.intercept)}
            y2={y(fit.slope * to + fit.intercept)}
          />
        )}
        {marks.map((mark, i) => (
          <g
            key={mark.key}
            {...interaction.props(mark, i)}
            className={`sc-point sc-series-1${interaction.activeClass(mark)}`}
          >
            <circle className="sc-hit" cx={mark.px} cy={mark.py} r="12" />
            <circle className="sc-mark" cx={mark.px} cy={mark.py} r="4" />
          </g>
        ))}
        {!points.length && <Empty width={width} height={height} />}
      </svg>
      <Tooltip mark={interaction.active} id={interaction.tooltipId} width={width} height={height} />
    </div>
  );
}
