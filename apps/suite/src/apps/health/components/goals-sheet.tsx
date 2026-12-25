// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useState } from "react";
import { GOAL_LIMITS, type Goals, type StoredGoals, validGoal } from "../lib/data/goals";
import { canonicalValue } from "../lib/data/metrics";
import { type Units, units } from "../lib/display-units";
import { durationText, measuredNumber, readingText, valueText, wholeNumber } from "../lib/format";
import { HealthForm } from "./health-form";
import { HealthSheet, useFinish } from "./health-sheet";
import { shown } from "./measurement-sheet";

const HOUR = 3600;
const fieldsOf = ({ steps, sleep, weight, weeklyExercise }: Goals, unit: Units["weight"]) => {
  const [amount, pounds] = weight ? shown({ kind: "weight", value: weight }, unit) : ["", ""];
  return {
    steps: steps ? String(steps) : "",
    exercise: weeklyExercise ? String(weeklyExercise) : "",
    hours: sleep ? String(Math.floor(sleep / HOUR)) : "",
    minutes: sleep ? String(Math.round((sleep % HOUR) / 60)) : "",
    amount,
    pounds,
    weight,
  };
};
const goalsText = ({ steps, sleep, weight, weeklyExercise }: Goals) =>
  [
    steps ? `${valueText("steps", steps)} steps a day` : "no steps goal",
    sleep ? `${durationText(sleep)} of sleep a night` : "no sleep goal",
    ...(weeklyExercise ? [`${weeklyExercise.toLocaleString()} minutes of exercise a week`] : []),
  ].join(" and ") + (weight ? `, with a target weight of ${readingText("weight", weight)}` : "");
const conflicted = (error: unknown) =>
  typeof error === "object" && error !== null && "status" in error && error.status === 412;
export function GoalsSheet({
  stored,
  load,
  save,
  onClose,
}: {
  /** The goals this form opened with, and the version they were. */
  stored: StoredGoals;
  load(): Promise<StoredGoals>;
  save(goals: Goals, version: StoredGoals["version"]): Promise<void>;
  onClose(): void;
}) {
  const [unit] = useState(() => units().weight);
  const [opened, setOpened] = useState(() => fieldsOf(stored.goals, unit));
  const [version, setVersion] = useState(stored.version);
  const [steps, setSteps] = useState(opened.steps);
  const [exercise, setExercise] = useState(opened.exercise);
  const [hours, setHours] = useState(opened.hours);
  const [minutes, setMinutes] = useState(opened.minutes);
  const [amount, setAmount] = useState(opened.amount);
  const [pounds, setPounds] = useState(opened.pounds);
  const sameWeight = amount === opened.amount && pounds === opened.pounds;
  /** Goals saved somewhere else while this form was open. */
  const [newer, setNewer] = useState<Goals | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof Goals, string>>>({});
  const finish = useFinish(onClose);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit() {
    const next: Goals = {};
    const problems: typeof errors = {};
    if (steps.trim()) {
      const value = wholeNumber(steps);
      if (validGoal("steps", value)) next.steps = value;
      else
        problems.steps = `Enter a whole number from ${GOAL_LIMITS.steps.min.toLocaleString()} to ${GOAL_LIMITS.steps.max.toLocaleString()}.`;
    }
    if (exercise.trim()) {
      const value = wholeNumber(exercise);
      if (validGoal("weeklyExercise", value)) next.weeklyExercise = value;
      else
        problems.weeklyExercise = `Enter a whole number of minutes from 1 to ${GOAL_LIMITS.weeklyExercise.max.toLocaleString()}.`;
    }
    if (hours.trim() || minutes.trim()) {
      const rest = minutes.trim() ? measuredNumber(minutes) : 0;
      const value = (hours.trim() ? measuredNumber(hours) : 0) * HOUR + rest * 60;
      if (rest < 60 && rest >= 0 && validGoal("sleep", value)) next.sleep = value;
      else problems.sleep = "Enter between 1 and 16 hours, with minutes under 60.";
    }
    if (sameWeight && opened.weight !== undefined) next.weight = opened.weight;
    else if (amount.trim() || pounds.trim()) {
      const first = amount.trim() ? measuredNumber(amount) : 0;
      const rest = pounds.trim() ? measuredNumber(pounds) : 0;
      if (!(first >= 0 && rest >= 0 && first + rest > 0))
        problems.weight = "Enter a weight above zero, or leave it blank.";
      else if (unit === "st" && rest >= 14) problems.weight = "Pounds must be less than 14.";
      else if (unit === "st" && !Number.isInteger(first))
        problems.weight = "Enter whole stones and put the rest in Pounds.";
      else
        next.weight =
          unit === "st"
            ? canonicalValue("weight", first * 14 + rest, "lb")
            : canonicalValue("weight", first, unit);
    }
    setErrors(problems);
    setFailure("");
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      await save(next, version);
      finish();
      return;
    } catch (error) {
      if (!conflicted(error))
        setFailure("Couldn't save your goals. Check your connection and try again.");
      else
        try {
          const latest = await load();
          // From here on, saving replaces the goals now on screen, not ones nobody saw.
          setVersion(latest.version);
          setNewer(latest.goals);
        } catch {
          setFailure("Your goals changed somewhere else and couldn't be loaded. Try again.");
        }
    }
    setSaving(false);
  }
  function takeNewer(goals: Goals) {
    const fields = fieldsOf(goals, unit);
    setOpened(fields);
    setSteps(fields.steps);
    setExercise(fields.exercise);
    setHours(fields.hours);
    setMinutes(fields.minutes);
    setAmount(fields.amount);
    setPounds(fields.pounds);
    setErrors({});
    setNewer(null);
  }
  return (
    <HealthSheet
      title="Goals"
      description="Leave a goal empty to go without it."
      onClose={onClose}
      unsaved={
        !sameWeight ||
        exercise !== opened.exercise ||
        JSON.stringify([steps, hours, minutes]) !==
          JSON.stringify([opened.steps, opened.hours, opened.minutes])
      }
    >
      {(close) => (
        <HealthForm
          saving={saving}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving) void submit();
          }}
        >
          <label htmlFor="hlt-goal-steps">Steps a day</label>
          <Input
            id="hlt-goal-steps"
            inputMode="numeric"
            value={steps}
            disabled={saving}
            onChange={(event) => setSteps(event.target.value)}
            aria-invalid={!!errors.steps}
            aria-describedby="hlt-goal-steps-error"
          />
          <p id="hlt-goal-steps-error" role="alert">
            {errors.steps}
          </p>
          <fieldset className="hlt-goal-sleep" disabled={saving}>
            <legend>Sleep a night</legend>
            <label htmlFor="hlt-goal-hours">
              <Input
                id="hlt-goal-hours"
                inputMode="numeric"
                value={hours}
                onChange={(event) => setHours(event.target.value)}
                aria-label="Hours of sleep"
                aria-invalid={!!errors.sleep}
                aria-describedby="hlt-goal-sleep-error"
              />
              <span>hours</span>
            </label>
            <label htmlFor="hlt-goal-minutes">
              <Input
                id="hlt-goal-minutes"
                inputMode="numeric"
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
                aria-label="Minutes of sleep"
                aria-invalid={!!errors.sleep}
                aria-describedby="hlt-goal-sleep-error"
              />
              <span>minutes</span>
            </label>
          </fieldset>
          <p id="hlt-goal-sleep-error" role="alert">
            {errors.sleep}
          </p>
          <label htmlFor="hlt-goal-exercise">Minutes of exercise a week</label>
          <Input
            id="hlt-goal-exercise"
            inputMode="numeric"
            value={exercise}
            disabled={saving}
            onChange={(event) => setExercise(event.target.value)}
            aria-invalid={!!errors.weeklyExercise}
            aria-describedby="hlt-goal-exercise-error hlt-goal-exercise-help"
          />
          <p id="hlt-goal-exercise-help" className="hlt-muted hlt-small">
            Counts workouts from Monday to Sunday.
          </p>
          <p id="hlt-goal-exercise-error" role="alert">
            {errors.weeklyExercise}
          </p>
          <fieldset className="hlt-goal-weight" disabled={saving}>
            <legend>Target weight</legend>
            <label htmlFor="hlt-goal-weight">{unit === "st" ? "Stones" : `Weight (${unit})`}</label>
            <Input
              id="hlt-goal-weight"
              value={amount}
              inputMode={unit === "st" ? "numeric" : "decimal"}
              onChange={(event) => setAmount(event.target.value)}
              aria-invalid={!!errors.weight}
              aria-describedby="hlt-goal-weight-error"
            />
            {unit === "st" && (
              <>
                <label htmlFor="hlt-goal-pounds">Pounds</label>
                <Input
                  id="hlt-goal-pounds"
                  value={pounds}
                  inputMode="decimal"
                  onChange={(event) => setPounds(event.target.value)}
                  aria-invalid={!!errors.weight}
                  aria-describedby="hlt-goal-weight-error"
                />
              </>
            )}
            <p id="hlt-goal-weight-error" role="alert">
              {errors.weight}
            </p>
          </fieldset>
          {failure && <p role="alert">{failure}</p>}
          {newer && (
            <div role="alert" className="hlt-info-note">
              <p>
                Your goals were changed somewhere else to {goalsText(newer)}. What you typed is
                still here. Save again to replace them.
              </p>
              <button type="button" className="hlt-text-button" onClick={() => takeNewer(newer)}>
                Use the newer goals
              </button>
            </div>
          )}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save goals"}
            </Button>
          </div>
        </HealthForm>
      )}
    </HealthSheet>
  );
}
