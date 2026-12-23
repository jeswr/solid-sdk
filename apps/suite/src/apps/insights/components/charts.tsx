// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { formatDay } from "@/lib/dates";
import type { Comparison } from "../lib/presentation";

export { BarChart, LineChart, ScatterChart, Sparkline } from "@jeswr/suite-charts";

/** A whole day on a chart whose x values are calendar days. */
export const chartDay = (time: number) => formatDay(new Date(time).toISOString().slice(0, 10));

/** Two kinds of day, drawn from zero so that a small difference looks small. */
export function DayBars({ groups }: Pick<Comparison, "groups">) {
  const largest = Math.max(...groups.map((g) => Math.abs(g.value))) || 1;
  return (
    <dl className="ins-bars">
      {groups.map((group) => (
        <div key={group.label}>
          <dt>{group.label}</dt>
          <dd>
            <span
              className="ins-bar"
              aria-hidden="true"
              style={{ width: `${(Math.abs(group.value) / largest) * 100}%` }}
            />
            <span>{group.text}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
