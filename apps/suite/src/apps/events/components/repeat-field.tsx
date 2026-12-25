// AUTHORED-BY Claude Opus 5.6
"use client";
import { MAX_REPEATS } from "@jeswr/solid-events";
import { Input } from "@jeswr/suite-ui";
import { useEffect, useId, useRef } from "react";
import { deviceZone, type RepeatChoice, type RepeatFields, USUAL } from "../lib/forms";
import { describeRepeat } from "../lib/repeat-text";

/** How often an event repeats, and when it stops. A mistake is said under what it is about. */
export function RepeatField({
  value,
  start,
  timeZone,
  elsewhere,
  problem,
  onChange,
}: {
  value: RepeatFields;
  /** When the event starts: the choices name its weekday and day of the month. */
  start: Date;
  /** The clock its dates follow. */
  timeZone: string;
  /** Whether it has a rule that can't be shown here, and can be left as it is. */
  elsewhere: boolean;
  /** What is wrong with it. A new one takes the keyboard to its field. */
  problem?: { message: string; field?: string | undefined } | undefined;
  /** Follows a change to one of its fields, which the form hears of by itself. */
  onChange(value: RepeatFields): void;
}) {
  const id = useId();
  const wrong = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (problem) wrong.current?.focus();
  }, [problem]);
  const change = (patch: Partial<RepeatFields>) => onChange({ ...value, ...patch });
  const mistaken = (field: string) =>
    problem?.field === field
      ? { ref: wrong, "aria-invalid": true, "aria-describedby": `${id}-wrong` }
      : {};
  const mistake = problem && (
    <p id={`${id}-wrong`} role="alert" className="ev-error">
      {problem.message}
    </p>
  );
  const words = (every: RepeatFields["every"], interval: number, by: RepeatFields["by"]) =>
    describeRepeat({ every, interval, by }, start, timeZone, false);
  const on = (by: RepeatFields["by"]) => words("month", 1, by).replace(/^.* on /, "");
  const repeats = value.choice !== "never" && value.choice !== "elsewhere";
  const many = value.interval === "1" ? "" : "s";
  const day = Number(new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone }).format(start));
  return (
    <>
      <div className="ev-row">
        <label htmlFor={`${id}-choice`}>Repeats</label>
        <select
          id={`${id}-choice`}
          className="su-input"
          value={value.choice}
          aria-describedby={value.choice === "elsewhere" ? `${id}-elsewhere` : undefined}
          onChange={(event) => {
            const choice = event.target.value as RepeatChoice;
            change({ choice, ...USUAL[choice] });
          }}
        >
          <option value="never">Doesn't repeat</option>
          {Object.entries(USUAL).map(([choice, { every, interval, by }]) => (
            <option key={choice} value={choice}>
              {words(every, Number(interval), by)}
            </option>
          ))}
          <option value="custom">Custom…</option>
          {elsewhere && <option value="elsewhere">Set elsewhere</option>}
        </select>
      </div>
      {value.choice === "elsewhere" && (
        <p id={`${id}-elsewhere`} className="ev-repeat-note">
          How this event repeats was set elsewhere and can't be shown here. It stays as it is unless
          you choose another.
        </p>
      )}
      {value.choice === "custom" && (
        <div className="ev-row">
          <span aria-hidden="true">Every</span>
          <div className="ev-repeat-parts">
            <Input
              {...mistaken("interval")}
              type="number"
              inputMode="numeric"
              className="ev-repeat-number"
              aria-label="Every how many"
              value={value.interval}
              onChange={(event) => change({ interval: event.target.value })}
            />
            <select
              className="su-input"
              aria-label="Days, weeks or months"
              value={value.every}
              onChange={(event) => change({ every: event.target.value as RepeatFields["every"] })}
            >
              <option value="day">day{many}</option>
              <option value="week">week{many}</option>
              <option value="month">month{many}</option>
            </select>
          </div>
          {problem?.field === "interval" && mistake}
        </div>
      )}
      {value.choice === "custom" && value.every === "month" && (
        <div className="ev-row">
          <label htmlFor={`${id}-by`}>On</label>
          <select
            id={`${id}-by`}
            className="su-input"
            value={value.by}
            onChange={(event) => change({ by: event.target.value as RepeatFields["by"] })}
          >
            <option value="date">{on("date")}</option>
            <option value="weekday">{on("weekday")}</option>
          </select>
        </div>
      )}
      {repeats && value.every === "month" && value.by === "date" && day > 28 && (
        <p className="ev-repeat-note">Months without a day {day} are left out.</p>
      )}
      {repeats && (
        <div className="ev-row">
          <span aria-hidden="true">Ends</span>
          <div className="ev-repeat-parts">
            <select
              className="su-input"
              aria-label="Ends repeating"
              value={value.ends}
              onChange={(event) => change({ ends: event.target.value as RepeatFields["ends"] })}
            >
              <option value="never">Never</option>
              <option value="until">On date</option>
              <option value="count">After</option>
            </select>
            {value.ends === "until" && (
              <Input
                {...mistaken("until")}
                type="date"
                aria-label="Last day it can be on"
                min="0001-01-01"
                max="9999-12-31"
                value={value.until}
                onChange={(event) => change({ until: event.target.value })}
              />
            )}
            {value.ends === "count" && (
              <>
                <Input
                  {...mistaken("count")}
                  type="number"
                  inputMode="numeric"
                  className="ev-repeat-number"
                  aria-label={`Number of dates, up to ${MAX_REPEATS}`}
                  value={value.count}
                  onChange={(event) => change({ count: event.target.value })}
                />
                <span aria-hidden="true">{value.count === "1" ? "date" : "dates"}</span>
              </>
            )}
          </div>
          {(problem?.field === "until" || problem?.field === "count") && mistake}
        </div>
      )}
      {repeats && timeZone !== deviceZone() && (
        <p className="ev-repeat-note">
          Its dates follow the clock in {timeZone.replace(/^.*\//, "").replaceAll("_", " ")}.
        </p>
      )}
    </>
  );
}
