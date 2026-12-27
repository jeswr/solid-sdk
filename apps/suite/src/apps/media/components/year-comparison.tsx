// AUTHORED-BY Codex GPT-6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { useId, useMemo, useState } from "react";
import { formatDay } from "@/lib/dates";
import type { DiaryKind } from "../lib/diary";
import { type Goals, goalKey } from "../lib/pod-files";
import { SHELF_KINDS, SHELF_LABELS } from "../lib/view";
import { compareYears } from "../lib/year";
import { Choices } from "./fields";

/** Show both annual targets next to what was finished in the chosen period. */
export function YearComparison({
  records,
  year,
  years,
  kind,
  today,
  goals,
}: {
  records: readonly MediaRecord[];
  year: number;
  years: number[];
  kind: DiaryKind;
  today: string;
  goals: Goals | undefined;
}) {
  const id = useId();
  const [selected, setSelected] = useState<number>();
  const [period, setPeriod] = useState<"same" | "whole">("same");
  const current = Number(today.slice(0, 4));
  const choices = years.filter((value) => value !== year && value <= current);
  const other =
    (selected && choices.includes(selected) ? selected : choices.find((value) => value < year)) ??
    choices.at(-1);
  const comparison = useMemo(
    () => (other ? compareYears(records, year, other, today, period === "same") : undefined),
    [records, year, other, today, period],
  );
  if (!comparison || year > current) return null;
  const { left, right, change, ongoing } = comparison;
  const largest = Math.max(left.total, right.total, 1);
  const rows =
    kind === "all"
      ? SHELF_KINDS.filter((value) =>
          [left, right].some(
            (review) =>
              review.kinds.some((item) => item.kind === value) ||
              goals?.[goalKey(review.year, value)],
          ),
        )
      : [];
  const summary =
    change === 0
      ? left.total
        ? "The same number finished in both years"
        : "No finishes logged in either period"
      : `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} finished in ${year} than in ${other}`;
  return (
    <section className="media-compare" aria-labelledby={`${id}-heading`}>
      <div className="media-year-head">
        <h2 id={`${id}-heading`}>Compare years</h2>
        {choices.length > 1 && (
          <div className="media-actions">
            <Label htmlFor={id}>Compare with</Label>
            <Select value={String(other)} onValueChange={(value) => setSelected(Number(value))}>
              <SelectTrigger id={id}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <div className="media-year-head">
        <p role="status">{summary}</p>
        {ongoing && (
          <Choices
            legend="Period to compare"
            hideLegend
            options={[
              { value: "same", label: "Same dates" },
              { value: "whole", label: "Full years" },
            ]}
            value={period}
            onChange={setPeriod}
          />
        )}
      </div>
      <div className="media-compare-years">
        {[left, right].map((review) => {
          const goal = goals?.[goalKey(review.year, kind)];
          return (
            <section
              key={review.year}
              className="media-panel"
              aria-labelledby={`${id}-${review.year}`}
            >
              <h3 id={`${id}-${review.year}`}>{review.year}</h3>
              <p className="media-small">
                {review.through ? `To ${formatDay(review.through)}` : "Full year"}
              </p>
              <p className="media-figure">
                {review.total} <span className="media-small">finished</span>
              </p>
              <div className="media-meter" aria-hidden="true">
                <span style={{ width: `${(100 * review.total) / largest}%` }} />
              </div>
              <dl>
                {goals && (
                  <div>
                    <dt>Year goal</dt>
                    <dd>{goal ?? "None"}</dd>
                  </div>
                )}
                {rows.map((value) => {
                  const target = goals?.[goalKey(review.year, value)];
                  return (
                    <div key={value}>
                      <dt>{SHELF_LABELS[value]}</dt>
                      <dd>
                        {review.kinds.find((item) => item.kind === value)?.count ?? 0}
                        {target ? ` of ${target}` : ""}
                      </dd>
                    </div>
                  );
                })}
                <div>
                  <dt>Average rating</dt>
                  <dd>
                    {review.average === null ? "Unrated" : `${review.average.toFixed(1)} / 5`}
                  </dd>
                </div>
              </dl>
            </section>
          );
        })}
      </div>
    </section>
  );
}
