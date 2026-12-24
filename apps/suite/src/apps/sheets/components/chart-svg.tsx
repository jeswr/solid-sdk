// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** @jsxImportSource react */
// Named because a browser spec renders ChartSvg itself, and Playwright has a JSX of its own.
"use client";
import { useId } from "react";
import { chartModel } from "../lib/charts/model";
import { chartValues } from "../lib/charts/range";
import type { ChartSpec } from "../lib/charts/spec";
import type { Snapshot } from "../lib/contract";

/** What a chart draws, or why it can't. */
export function chartSourceValues(snapshot: Snapshot, spec: ChartSpec) {
  try {
    return { values: chartValues(snapshot, spec.sheetId, spec.range), error: "" };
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
  return (
    <>
      <svg
        role="img"
        aria-labelledby={`${id}-title ${id}-desc`}
        viewBox="0 0 480 280"
        className="sht-chart-svg"
      >
        <title id={`${id}-title`}>{model.title}</title>
        <desc id={`${id}-desc`}>{model.description}</desc>
        {model.marks.map((mark, i) => {
          // Marks have stable data order and are wholly recomputed after each edit.
          const key = i;
          if (mark.kind === "rect")
            return (
              <rect
                key={key}
                x={mark.x}
                y={mark.y}
                width={mark.width}
                height={mark.height}
                fill={mark.colour}
              />
            );
          if (mark.kind === "circle")
            return <circle key={key} cx={mark.x} cy={mark.y} r={mark.radius} fill={mark.colour} />;
          return (
            <path
              key={key}
              d={mark.d}
              fill={mark.fill ? mark.colour : "none"}
              stroke={mark.colour}
              strokeWidth={2}
            />
          );
        })}
        {model.labels.map((label) => (
          <text key={`${label.x}-${label.y}`} x={label.x} y={label.y} textAnchor="middle">
            {label.text}
          </text>
        ))}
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
