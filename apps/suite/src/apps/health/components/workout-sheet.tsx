// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Textarea } from "@jeswr/suite-ui";
import { DateTimeField, type DateTimeValue } from "@jeswr/suite-ui/date-time";
import { useState } from "react";
import { measurementTime } from "../lib/browser/measurement-time";
import {
  addWorkout,
  editWorkout,
  isTooFast,
  kindOf,
  LONGEST,
  labelImportedWorkout,
  NAME_LENGTH,
  NOTE_LENGTH,
  ownWorkoutId,
  SOMETHING_ELSE,
  WORKOUT_KINDS,
  WorkoutChangedError,
  type WorkoutDraft,
  type WorkoutKind,
} from "../lib/data/own-workouts";
import { metresOf, secondsOf, workoutName } from "../lib/data/workout-stats";
import { isToCome } from "../lib/diary-time";
import { units } from "../lib/display-units";
import { daysAgo, durationText, measuredNumber, wholeNumber } from "../lib/format";
import type { WorkoutSummary } from "../lib/model";
import { HealthPrivacyError } from "../lib/model/privacy";
import { useHealth } from "../state/health-context";
import { HealthForm } from "./health-form";
import { HealthSheet, useFinish } from "./health-sheet";

const UNITS = { km: 1000, mi: 1609.344, m: 1 } as const;
type Unit = keyof typeof UNITS;
interface Fields {
  kind: WorkoutKind;
  name: string;
  /** Null until somebody chooses a time: the workout then ended just now. */
  start: string | null;
  hours: string;
  minutes: string;
  distance: string;
  unit: Unit;
  note: string;
}
const NEW: Fields = {
  kind: WORKOUT_KINDS[0] as WorkoutKind,
  name: "",
  start: null,
  hours: "",
  minutes: "",
  distance: "",
  unit: "km",
  note: "",
};
const unitFor = (kind: WorkoutKind): Unit => (kind.label === "Swimming" ? "m" : units().distance);
function fieldsOf(workout: WorkoutSummary | undefined): Fields {
  if (!workout) return { ...NEW, unit: unitFor(NEW.kind) };
  const known = kindOf(workout);
  const minutes = Math.round((secondsOf(workout) ?? 0) / 60);
  const metres = metresOf(workout);
  const unit = unitFor(known.kind);
  return {
    ...known,
    start: workout.start?.toISOString() ?? null,
    hours: minutes >= 60 ? String(Math.floor(minutes / 60)) : "",
    minutes: minutes % 60 || minutes === 0 ? String(minutes % 60) : "",
    distance: metres === null ? "" : String(Math.round((metres / UNITS[unit]) * 1000) / 1000),
    unit,
    note: workout.note ?? "",
  };
}
const thisMinute = () => new Date(Math.floor(Date.now() / 60_000) * 60_000);
const typed = (text: string) => (text.trim() ? measuredNumber(text) : 0);
/** How long, to the minute. NaN when it isn't a time. */
const secondsIn = ({ hours, minutes }: Fields) =>
  Math.round(typed(hours) * 60 + typed(minutes)) * 60;

export function WorkoutSheet({
  editing,
  onClose,
}: {
  /** The workout to change; a new one without it. */
  editing?: WorkoutSummary | undefined;
  onClose(): void;
}) {
  const { store, session, mutate } = useHealth();
  const [seen] = useState(editing);
  // A watch or an app measured it, so only what somebody calls it is theirs to change.
  const imported = seen !== undefined && ownWorkoutId(store, seen) === undefined;
  const [opened] = useState(() => ({ fields: fieldsOf(editing), at: thisMinute() }));
  const [id] = useState(() => crypto.randomUUID());
  const [fields, setFields] = useState(opened.fields);
  const [errors, setErrors] = useState<
    Partial<Record<"name" | "length" | "start" | "distance" | "note", string>>
  >({});
  const [asked, setAsked] = useState("");
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const finish = useFinish(onClose);
  const { kind, name, hours, minutes, distance, unit, note } = fields;
  const set = (change: Partial<Fields>) => setFields((current) => ({ ...current, ...change }));
  // A length that was only shown to the minute stays as it was recorded.
  const seconds =
    seen && hours === opened.fields.hours && minutes === opened.fields.minutes
      ? (secondsOf(seen) ?? 0)
      : secondsIn(fields);
  const start =
    fields.start === null
      ? new Date(opened.at.getTime() - (seconds > 0 && seconds <= LONGEST ? seconds * 1000 : 0))
      : new Date(fields.start || Number.NaN);
  const other = kind === SOMETHING_ELSE;
  const ownName = other || kind.activity !== "Other";
  const speed = JSON.stringify([kind.label, hours, minutes, distance, unit]);
  const asking = asked === speed;

  function chooseKind(label: string) {
    const next = WORKOUT_KINDS.find((entry) => entry.label === label) as WorkoutKind;
    // The usual unit for it, until a distance was typed in another.
    set({ kind: next, ...(distance ? {} : { unit: unitFor(next) }) });
  }
  function chooseStart(value: DateTimeValue | null) {
    // "Today" alone says no more than that the workout ended just now.
    const today =
      value?.kind === "date" && daysAgo(new Date(`${value.date}T12:00:00`), new Date()) === 0;
    set({ start: today ? null : measurementTime(value) });
  }
  async function submit() {
    const before = opened.fields;
    // "1,500" is fifteen hundred metres, but one and a half kilometres.
    const whole = unit === "m" ? wholeNumber(distance) : Number.NaN;
    const amount = Number.isNaN(whole) ? measuredNumber(distance) : whole;
    const metres =
      imported || !kind.distance || !distance.trim()
        ? null
        : // An exact distance that was only shown rounded stays as it was.
          seen && distance === before.distance && unit === before.unit
          ? metresOf(seen)
          : amount * UNITS[unit];
    const problems: typeof errors = {};
    if (other && !name.trim()) problems.name = "Say what you did.";
    else if (ownName && name.trim().length > NAME_LENGTH)
      problems.name = `Keep the name under ${NAME_LENGTH} characters.`;
    if (!imported) {
      if (!(seconds > 0 && seconds <= LONGEST))
        problems.length = "Enter how long it took, up to 24 hours.";
      if (!Number.isFinite(start.getTime())) problems.start = "Choose when you started.";
      else if (!problems.length && isToCome(new Date(start.getTime() + seconds * 1000)))
        problems.start = isToCome(start)
          ? "Choose a time that has passed."
          : `${durationText(seconds)} from then hasn't passed yet. Choose an earlier start or a shorter time.`;
    }
    if (metres !== null && !(metres > 0)) problems.distance = "Enter a positive number.";
    if (note.trim().length > NOTE_LENGTH) problems.note = "Keep notes under 2,000 characters.";
    setErrors(problems);
    setFailure("");
    if (Object.keys(problems).length) return;
    const draft: WorkoutDraft = {
      kind,
      name: ownName ? name : "",
      start,
      seconds,
      metres,
      note,
    };
    if (!imported && !asking && isTooFast(draft)) {
      setAsked(speed);
      return;
    }
    setSaving(true);
    try {
      await mutate(
        () =>
          !seen
            ? addWorkout(store, session.webId, id, draft)
            : imported
              ? labelImportedWorkout(store, seen, draft)
              : editWorkout(store, seen, draft),
        `“${(ownName && name.trim()) || kind.label}” saved`,
        true,
      );
      finish();
      return;
    } catch (error) {
      setFailure(
        error instanceof HealthPrivacyError
          ? error.message
          : error instanceof WorkoutChangedError ||
              (typeof error === "object" && error && "status" in error && error.status === 412)
            ? "This workout changed somewhere else. Close this form and open it again to see it as it is now."
            : "Couldn't save this workout. Check your connection and try again.",
      );
    }
    setSaving(false);
  }
  return (
    <HealthSheet
      title={seen ? "Edit workout" : "Add workout"}
      description={
        !seen
          ? "Add one you did without a watch or an app."
          : imported
            ? `Change what “${workoutName(seen)}” is called, its kind or your note. Its time and distance stay as they were recorded.`
            : `Change what is recorded about “${workoutName(seen)}”.`
      }
      onClose={onClose}
      unsaved={JSON.stringify(fields) !== JSON.stringify(opened.fields)}
      discard={seen ? "Discard your changes?" : "Discard this workout?"}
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
          <label htmlFor="hlt-workout-kind">Kind</label>
          <select
            id="hlt-workout-kind"
            value={kind.label}
            onChange={(event) => chooseKind(event.target.value)}
          >
            {WORKOUT_KINDS.map(({ label }) => (
              <option key={label}>{label}</option>
            ))}
          </select>
          {ownName && (
            <>
              <label htmlFor="hlt-workout-name">
                {other ? "What did you do?" : "Name (optional)"}
              </label>
              <Input
                id="hlt-workout-name"
                value={name}
                onChange={(event) => set({ name: event.target.value })}
                aria-invalid={!!errors.name}
                aria-describedby="hlt-workout-name-error"
              />
              <p id="hlt-workout-name-error" role="alert">
                {errors.name}
              </p>
            </>
          )}
          {!imported && (
            <>
              <fieldset className="hlt-goal-sleep">
                <legend>How long</legend>
                {(["hours", "minutes"] as const).map((part) => (
                  <label key={part} htmlFor={`hlt-workout-${part}`}>
                    <Input
                      id={`hlt-workout-${part}`}
                      inputMode="numeric"
                      value={fields[part]}
                      onChange={(event) => set({ [part]: event.target.value })}
                      aria-label={part === "hours" ? "Hours" : "Minutes"}
                      aria-invalid={!!errors.length}
                      aria-describedby="hlt-workout-length-error"
                    />
                    <span>{part}</span>
                  </label>
                ))}
              </fieldset>
              <p id="hlt-workout-length-error" role="alert">
                {errors.length}
              </p>
              <DateTimeField
                label="Started"
                value={
                  Number.isFinite(start.getTime())
                    ? { kind: "dateTime", dateTime: start.toISOString() }
                    : null
                }
                onChange={chooseStart}
                hint={
                  fields.start === null
                    ? "Set as if you have just finished. Type another start, such as “yesterday 6pm”."
                    : "Try yesterday 6pm or Mon 9am."
                }
              />
              <p role="alert">{errors.start}</p>
            </>
          )}
          {!imported && kind.distance && (
            <>
              <label htmlFor="hlt-workout-distance">Distance (optional)</label>
              <div className="hlt-time-row">
                <Input
                  id="hlt-workout-distance"
                  inputMode="decimal"
                  value={distance}
                  onChange={(event) => set({ distance: event.target.value })}
                  aria-invalid={!!errors.distance}
                  aria-describedby="hlt-workout-distance-error"
                />
                <select
                  className="hlt-workout-unit"
                  aria-label="Distance unit"
                  value={unit}
                  onChange={(event) => set({ unit: event.target.value as Unit })}
                >
                  <option value="km">km</option>
                  <option value="mi">miles</option>
                  <option value="m">metres</option>
                </select>
              </div>
              <p id="hlt-workout-distance-error" role="alert">
                {errors.distance}
              </p>
            </>
          )}
          <label htmlFor="hlt-workout-note">Note (optional)</label>
          <Textarea
            id="hlt-workout-note"
            value={note}
            onChange={(event) => set({ note: event.target.value })}
            aria-invalid={!!errors.note}
            aria-describedby="hlt-workout-note-error"
          />
          <p id="hlt-workout-note-error" role="alert">
            {errors.note}
          </p>
          {asking && (
            <p role="alert">
              {distance.trim()} {unit === "mi" ? "miles" : unit} in {durationText(seconds)} is very
              fast. Save anyway?
            </p>
          )}
          {failure && <p role="alert">{failure}</p>}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : asking ? "Save anyway" : "Save workout"}
            </Button>
          </div>
        </HealthForm>
      )}
    </HealthSheet>
  );
}
