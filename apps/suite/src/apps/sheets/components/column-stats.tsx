// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import type { DataTools } from "../lib/data/contract";
import { columnStats } from "../lib/data/stats";
import { ToolPanel } from "./tool-panel";

const whole = (count: number) => count.toLocaleString("en-GB");

/** What the selected column holds. It follows the selection and changes nothing. */
export function ColumnStatsPanel({
  engine,
  data,
  onClose,
}: {
  engine: SheetEngine;
  data: DataTools;
  onClose(): void;
}) {
  const [column, setColumn] = useState(() => data.column());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setColumn(data.column()), 120);
    };
    const stops = [engine.onSelection?.(refresh), engine.onValuesChange?.(refresh)];
    return () => {
      clearTimeout(timer);
      for (const stop of stops) stop?.();
    };
  }, [engine, data]);
  const stats = useMemo(() => column && columnStats(column.cells), [column]);
  if (!column || !stats)
    return (
      <ToolPanel title="Column stats" onClose={onClose}>
        <p className="sht-tool-note">Select a column with something in it.</p>
      </ToolPanel>
    );
  const { numbers } = stats;
  const facts: [string, string][] = [
    ["Filled cells", whole(stats.filled)],
    ["Empty cells", whole(stats.empty)],
    ["Distinct values", whole(stats.distinct)],
    ...(numbers
      ? ([
          ...(column.dates
            ? []
            : [
                ["Sum", column.format(numbers.sum, true)],
                ["Average", column.format(numbers.average)],
              ]),
          [column.dates ? "Earliest" : "Smallest", column.format(numbers.smallest)],
          [column.dates ? "Latest" : "Largest", column.format(numbers.largest)],
        ] as [string, string][])
      : []),
  ];
  const most = stats.common[0]?.count ?? 1;
  return (
    <ToolPanel title="Column stats" onClose={onClose}>
      <p className="sht-tool-source">
        <strong>{column.heading || `Column ${column.range.replace(/\d.*/, "")}`}</strong>{" "}
        <span>{column.range}</span>
      </p>
      <dl className="sht-stats">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {numbers && numbers.count < stats.filled && (
        <p className="sht-tool-note">
          {whole(stats.filled - numbers.count)} of the filled cells hold text, which the figures for
          numbers leave out.
        </p>
      )}
      {stats.common.length > 0 && (
        <>
          <h3>{stats.distinct === stats.filled ? "Every value is different" : "Most common"}</h3>
          <ul className="sht-common" aria-label="Most common values">
            {stats.common.map(({ shown, count }, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two values can look the same
              <li key={at}>
                <span className="sht-common-value">{shown}</span>
                <span>{whole(count)}</span>
                <span
                  className="sht-common-bar"
                  aria-hidden="true"
                  style={{ inlineSize: `${(100 * count) / most}%` }}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </ToolPanel>
  );
}
