// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useState } from "react";
import { GOAL_LIMITS, type Goals, validGoal } from "../lib/data/goals";
import { HealthSheet, useFinish } from "./health-sheet";

const HOUR = 3600;
export function GoalsSheet({
  goals,
  save,
  onClose,
}: {
  goals: Goals;
  save(goals: Goals): Promise<void>;
  onClose(): void;
}) {
  const [steps, setSteps] = useState(goals.steps ? String(goals.steps) : "");
  const [hours, setHours] = useState(goals.sleep ? String(Math.floor(goals.sleep / HOUR)) : "");
  const [minutes, setMinutes] = useState(
    goals.sleep ? String(Math.round((goals.sleep % HOUR) / 60)) : "",
  );
  const [errors, setErrors] = useState<{ steps?: string; sleep?: string }>({});
  const finish = useFinish(onClose);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit() {
    const next: Goals = {};
    const problems: typeof errors = {};
    if (steps.trim()) {
      const value = Number(steps);
      if (validGoal("steps", value)) next.steps = value;
      else
        problems.steps = `Enter a whole number from ${GOAL_LIMITS.steps.min.toLocaleString()} to ${GOAL_LIMITS.steps.max.toLocaleString()}.`;
    }
    if (hours.trim() || minutes.trim()) {
      const rest = Number(minutes);
      const value = Number(hours) * HOUR + rest * 60;
      if (rest < 60 && rest >= 0 && validGoal("sleep", value)) next.sleep = value;
      else problems.sleep = "Enter between 1 and 16 hours, with minutes under 60.";
    }
    setErrors(problems);
    setFailure("");
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      await save(next);
      finish();
    } catch {
      setFailure("Couldn't save your goals. They may have changed elsewhere. Try again.");
      setSaving(false);
    }
  }
  return (
    <HealthSheet
      title="Daily goals"
      description="Leave a goal empty to go without it."
      onClose={onClose}
    >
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
        <div className="hlt-form-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save goals"}
          </Button>
        </div>
      </form>
    </HealthSheet>
  );
}
