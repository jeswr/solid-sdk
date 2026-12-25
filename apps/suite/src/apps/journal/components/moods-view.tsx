// AUTHORED-BY Claude Opus 5.6
"use client";
import { type EntryData, MOODS } from "@jeswr/solid-journal";
import { Button } from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import { dateLocale, formatDay } from "@/lib/dates";
import { entryHeading, moodHistory, moodMonths } from "../lib/entries";
import { moodName } from "./mood";

const RANGES = [
  { days: 30, label: "Month", start: "30 days ago" },
  { days: 91, label: "3 months", start: "3 months ago" },
  { days: 365, label: "Year", start: "A year ago" },
  { days: 0, label: "All", start: "" },
];
/** Percent from the top of the plot: great first, awful last. */
const height = (level: number) => ((5 - level) / 4) * 100;

export function MoodsView({
  entries,
  now,
  timeZone,
}: {
  entries: readonly EntryData[];
  now: Date;
  timeZone: string;
}) {
  const [days, setDays] = useState(91);
  const range = RANGES.find((item) => item.days === days) as (typeof RANGES)[number];
  const { points, averages, months, start } = useMemo(() => {
    const first = Math.min(...entries.map((entry) => entry.created.getTime()));
    // Everything, from a little before the first entry.
    const span = days || Math.max(30, Math.ceil((now.getTime() - first) / 86_400_000) + 1);
    return {
      ...moodHistory(entries, now, span),
      months: moodMonths(entries, timeZone),
      start: formatDay(new Date(now.getTime() - span * 86_400_000)),
    };
  }, [entries, now, timeZone, days]);
  if (!months.length)
    return (
      <section className="jn-card" aria-label="Moods">
        <h2>Moods</h2>
        <p className="jn-muted">Choose a mood when you write and it will show here.</p>
      </section>
    );
  return (
    <section className="jn-card jn-moods-view" aria-label="Moods">
      <div className="jn-row">
        <h2>Moods</h2>
        <fieldset className="jn-tabs" aria-label="Period">
          {RANGES.map((item) => (
            <Button
              key={item.days}
              size="sm"
              variant={days === item.days ? "secondary" : "ghost"}
              aria-pressed={days === item.days}
              onClick={() => setDays(item.days)}
            >
              {item.label}
            </Button>
          ))}
        </fieldset>
      </div>
      {points.length ? (
        <figure>
          <div className="jn-plot">
            <div className="jn-levels" aria-hidden="true">
              {MOODS.toReversed().map((mood) => (
                <span key={mood}>{moodName(mood)}</span>
              ))}
            </div>
            <div className="jn-plot-area">
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${points.length} moods in this period. The table below has the numbers.`}
              >
                {MOODS.map((mood, index) => (
                  <line
                    key={mood}
                    className="jn-grid"
                    x1="0"
                    x2="100"
                    y1={height(index + 1)}
                    y2={height(index + 1)}
                  />
                ))}
                {averages.length > 1 && (
                  <polyline
                    className="jn-average"
                    points={averages
                      .map((point) => `${point.at * 100},${height(point.level)}`)
                      .join(" ")}
                  />
                )}
              </svg>
              {points.map((point) => (
                <span
                  key={`${point.entry.created.getTime()}-${point.at}`}
                  className="jn-point"
                  style={{ left: `${point.at * 100}%`, top: `${height(point.level)}%` }}
                  title={`${point.entry.created.toLocaleDateString(dateLocale(), { day: "numeric", month: "long" })}: ${moodName(point.entry.mood ?? "okay")}. ${entryHeading(point.entry)}`}
                />
              ))}
            </div>
          </div>
          <div className="jn-axis" aria-hidden="true">
            <span>{range.start || start}</span>
            <span>Today</span>
          </div>
          <figcaption className="jn-muted">
            Each dot is an entry.
            {averages.length > 1
              ? ` The line is the ${range.days ? "weekly" : "monthly"} average.`
              : ""}
          </figcaption>
        </figure>
      ) : (
        <p className="jn-muted">No moods recorded in this period.</p>
      )}
      <div className="jn-table">
        <table>
          <caption className="sr-only">Moods by month</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              {MOODS.map((mood) => (
                <th key={mood} scope="col">
                  {moodName(mood)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map(({ month, name, counts }) => (
              <tr key={month}>
                <th scope="row">{name}</th>
                {MOODS.map((mood) => (
                  <td key={mood}>{counts[mood] || <span className="jn-none">0</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
