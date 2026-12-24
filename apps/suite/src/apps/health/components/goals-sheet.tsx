// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useState } from "react";
import { GOAL_LIMITS, type Goals, type StoredGoals, validGoal } from "../lib/data/goals";
import { durationText, measuredNumber, valueText, wholeNumber } from "../lib/format";
import { HealthSheet, useFinish } from "./health-sheet";

const HOUR = 3600;
const fieldsOf = ({ steps, sleep }: Goals) => ({
  steps: steps ? String(steps) : "",
  hours: sleep ? String(Math.floor(sleep / HOUR)) : "",
  minutes: sleep ? String(Math.round((sleep % HOUR) / 60)) : "",
});
const goalsText = ({ steps, sleep }: Goals) =>
  [
    steps ? `${valueText("steps", steps)} steps a day` : "no steps goal",
    sleep ? `${durationText(sleep)} of sleep a night` : "no sleep goal",
  ].join(" and ");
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
  const [opened, setOpened] = useState(() => fieldsOf(stored.goals));
  const [version, setVersion] = useState(stored.version);
  const [steps, setSteps] = useState(opened.steps);
  const [hours, setHours] = useState(opened.hours);
  const [minutes, setMinutes] = useState(opened.minutes);
  /** Goals saved somewhere else while this form was open. */
  const [newer, setNewer] = useState<Goals | null>(null);
  const [errors, setErrors] = useState<{ steps?: string; sleep?: string }>({});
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
    if (hours.trim() || minutes.trim()) {
      const rest = minutes.trim() ? measuredNumber(minutes) : 0;
      const value = (hours.trim() ? measuredNumber(hours) : 0) * HOUR + rest * 60;
      if (rest < 60 && rest >= 0 && validGoal("sleep", value)) next.sleep = value;
      else problems.sleep = "Enter between 1 and 16 hours, with minutes under 60.";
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
    const fields = fieldsOf(goals);
    setOpened(fields);
    setSteps(fields.steps);
    setHours(fields.hours);
    setMinutes(fields.minutes);
    setErrors({});
    setNewer(null);
  }
  return (
    <HealthSheet
      title="Daily goals"
      description="Leave a goal empty to go without it."
      onClose={onClose}
      unsaved={
        JSON.stringify([steps, hours, minutes]) !==
        JSON.stringify([opened.steps, opened.hours, opened.minutes])
      }
    >
      {(close) => (
        <form
          className="hlt-form"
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
            onChange={(event) => setSteps(event.target.value)}
            aria-invalid={!!errors.steps}
            aria-describedby="hlt-goal-steps-error"
          />
          <p id="hlt-goal-steps-error" role="alert">
            {errors.steps}
          </p>
          <fieldset className="hlt-goal-sleep">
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
          {failure && <p role="alert">{failure}</p>}
          {newer && (
            <div role="alert" className="hlt-info-note">
              <p>
                Your goals were changed somewhere else to {goalsText(newer)}. What you typed is
                still here: save again to replace them.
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
        </form>
      )}
    </HealthSheet>
  );
}
