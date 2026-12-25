// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** @jsxImportSource react */
// Named because a browser spec renders ChartSvg itself, and Playwright has a JSX of its own.
"use client";
import { useId, useState } from "react";
import { chartModel } from "../lib/charts/model";
import { specValues } from "../lib/charts/range";
import type { ChartSpec } from "../lib/charts/spec";
import type { Snapshot } from "../lib/contract";

/** What a chart draws, or why it can't. */
export function chartSourceValues(snapshot: Snapshot, spec: ChartSpec) {
  try {
    return { values: specValues(snapshot, spec), error: "" };
  } catch (failure) {
    const { message } = failure as Error;
    return {
      values: [],
      error: /^(Data range deleted|Range too large to chart)/.test(message)
        ? message
        : "The source sheet or range is no longer available. Edit or delete this chart.",
    };
  }
}

export function ChartSvg({ spec, values }: { spec: ChartSpec; values: unknown[][] }) {
  const id = useId();
  const model = chartModel(spec, values);
  /** The part being pointed at, and where in the drawing. */
  const [tip, setTip] = useState<{ index: number; x: number; y: number }>();
  const says = tip && model.marks[tip.index]?.says;
  const wide = says ? says.length * 8 + 16 : 0;
  return (
    <>
      <svg
        role="img"
        aria-labelledby={`${id}-title ${id}-desc`}
        viewBox="0 0 480 280"
        className="sht-chart-svg"
        onPointerMove={(event) => {
          const mark = (event.target as Element).getAttribute("data-mark");
          const at = event.currentTarget.getScreenCTM?.()?.inverse();
          if (mark === null || !at) {
            setTip(undefined);
            return;
          }
          setTip({
            index: Number(mark),
            x: at.a * event.clientX + at.e,
            y: at.d * event.clientY + at.f,
          });
        }}
        onPointerLeave={() => setTip(undefined)}
      >
        <title id={`${id}-title`}>{model.title}</title>
        <desc id={`${id}-desc`}>{model.description}</desc>
        {model.grid.map(({ x1, y1, x2, y2 }) => (
          <path
            key={`${x1}-${y1}`}
            d={`M${x1} ${y1} L${x2} ${y2}`}
            fill="none"
            stroke="var(--border)"
          />
        ))}
        {model.marks.map((mark, i) => {
          // Marks have stable data order and are wholly recomputed after each edit.
          const key = i;
          if (mark.kind === "rect")
            return (
              <rect
                key={key}
                data-mark={i}
                x={mark.x}
                y={mark.y}
                width={mark.width}
                height={mark.height}
                fill={mark.colour}
              />
            );
          if (mark.kind === "circle")
            return (
              <circle
                key={key}
                data-mark={i}
                cx={mark.x}
                cy={mark.y}
                r={mark.radius}
                fill={mark.colour}
              />
            );
          return (
            <path
              key={key}
              data-mark={i}
              d={mark.d}
              fill={mark.fill ? mark.colour : "none"}
              fillOpacity={mark.opacity}
              stroke={mark.opacity === undefined ? mark.colour : "none"}
              strokeWidth={2}
              strokeDasharray={mark.dashed && "7 5"}
            />
          );
        })}
        {model.labels.map((label) => (
          <text key={`${label.x}-${label.y}`} x={label.x} y={label.y} textAnchor="middle">
            {label.text}
          </text>
        ))}
        {tip && says && (
          <g
            className="sht-chart-tip"
            transform={`translate(${Math.max(4, Math.min(476 - wide, tip.x - wide / 2))} ${Math.max(4, tip.y - 42)})`}
          >
            <rect width={wide} height={28} rx={4} />
            <text x={wide / 2} y={19} textAnchor="middle">
              {says}
            </text>
          </g>
        )}
        {model.empty && (
          <text x={240} y={140} textAnchor="middle">
            No numeric data to display
          </text>
        )}
      </svg>
      {model.legend.length > 0 && (
        <ul className="sht-chart-legend" aria-label="Chart legend">
          {model.legend.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: legend entries have no local state
            <li key={`${i}-${item.name}`}>
              <span style={{ background: item.colour }} />
              {item.name}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
