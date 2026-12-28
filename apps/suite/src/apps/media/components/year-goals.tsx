// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { DiaryKind as GoalKind } from "../lib/diary";
import { GoalChanged, type Goals, goalKey, MAX_GOAL, UnreadableGoals } from "../lib/pod-files";
import { countLabel, localMediaDate, SHELF_KINDS, SHELF_LABELS } from "../lib/view";
import { goalPace, type YearReview } from "../lib/year";
import { useMediaApp } from "../state/media-context";
import { FormDialog } from "./dialogs";
import { Field, formReader, storageProblem } from "./fields";

const goalName = (year: number, kind: GoalKind) =>
  kind === "all" ? `Goal for ${year}` : `Goal for ${year}, ${SHELF_LABELS[kind]}`;
const label = (value: GoalKind) => (value === "all" ? "Everything" : SHELF_LABELS[value]);

/** One read for the year chooser, the progress meters and both years being compared. */
export function useYearGoals() {
  const { files } = useMediaApp();
  const attempt = useRef(0);
  const [goals, setGoals] = useState<Goals>();
  const [problem, setProblem] = useState<string>();
  const [status, setStatus] = useState<"loading" | "ready" | "unsupported" | "failed">("loading");
  const retry = useCallback(() => {
    const readNumber = ++attempt.current;
    setStatus("loading");
    void (async () => {
      const opened = await files();
      const read = opened.canStore ? await opened.goals() : {};
      if (readNumber !== attempt.current) return;
      setGoals(read);
      setStatus(opened.canStore ? "ready" : "unsupported");
    })().catch((error: unknown) => {
      if (readNumber !== attempt.current) return;
      setProblem(storageProblem(error));
      setStatus("failed");
    });
  }, [files]);
  useEffect(() => {
    retry();
    return () => {
      attempt.current++;
    };
  }, [retry]);
  return {
    goals: status === "ready" ? goals : undefined,
    problem,
    status,
    retry,
    save: async (key: string, next: number | undefined) => {
      try {
        setGoals(await (await files()).saveGoal(key, next));
      } catch (error) {
        if (error instanceof GoalChanged) {
          const value = error.goals[key];
          throw new TypeError(
            `${value ? `Another device set this goal to ${value}.` : "Another device removed this goal."} Save again to keep your change.`,
          );
        }
        if (error instanceof UnreadableGoals)
          throw new TypeError(
            "Media can’t safely update this goals file. Your change is still here.",
          );
        if (storageProblem(error)) throw error;
        throw new TypeError(
          "Couldn't save your goal. Check your connection and that your settings are private, then try again.",
        );
      }
    },
  };
}

/** Keep the field and its value when the person changes what to count. */
function GoalEditor({
  year,
  initial,
  choices,
  goals,
  save,
  close,
}: {
  year: number;
  initial: GoalKind;
  choices: GoalKind[];
  goals: Goals;
  save: ReturnType<typeof useYearGoals>["save"];
  close: (reload: boolean) => void;
}) {
  const id = useId();
  const [kind, setKind] = useState(initial);
  const previous = goals[goalKey(year - 1, kind)];
  const original = goals[goalKey(year, initial)];
  const [amount, setAmount] = useState(String(original ?? ""));
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  return (
    <FormDialog
      title={goalName(year, kind)}
      description="Your goals are private. Count each finish, including a reread or a rewatch."
      save="Save"
      changed={amount !== String(original ?? "") || kind !== initial}
      onClose={() => close(changedElsewhere)}
      onSubmit={async (form) => {
        const next = formReader(form).number("goal");
        if (
          (next === undefined && !original) ||
          (next !== undefined && (!Number.isInteger(next) || next < 1 || next > MAX_GOAL))
        )
          throw new TypeError(`Enter a whole number from 1 to ${MAX_GOAL}.`);
        try {
          await save(goalKey(year, kind), next);
        } catch (error) {
          setChangedElsewhere(true);
          throw error;
        }
        close(false);
      }}
    >
      {(saving) => (
        <>
          {choices.length > 1 && (
            <div className="media-field">
              <Label htmlFor={id}>Count</Label>
              <Select
                disabled={saving}
                value={kind}
                onValueChange={(value) => setKind(value as GoalKind)}
              >
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((value) => (
                    <SelectItem key={value} value={value}>
                      {label(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Field
            label={kind === "all" ? "Things to finish" : `${label(kind)} to finish`}
            name="goal"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_GOAL}
            required={!original}
            readOnly={saving}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            hint={
              original
                ? "Leave empty and save to remove this goal."
                : `Enter a whole number from 1 to ${MAX_GOAL}.`
            }
          />
          {previous && !original && (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setAmount(String(previous))}
            >
              Use the {year - 1} goal of {previous}
            </Button>
          )}
        </>
      )}
    </FormDialog>
  );
}

export function GoalsPanel({
  year,
  kind,
  whole,
  file,
}: {
  year: number;
  kind: GoalKind;
  whole: YearReview;
  file: ReturnType<typeof useYearGoals>;
}) {
  const { offline } = useMediaApp();
  const [editing, setEditing] = useState<GoalKind>();
  const { goals, status } = file;
  if (status === "unsupported") return null;
  if (status === "failed")
    return (
      <section className="media-panel media-goals">
        <h2>Goals for {year}</h2>
        <p role="alert">
          {file.problem ??
            "Couldn’t read your goals. Check your connection and that your Media settings are private, then try again."}
        </p>
        <Button variant="outline" onClick={file.retry}>
          Try again
        </Button>
      </section>
    );
  if (!goals || status === "loading") return <p role="status">Loading your goals…</p>;
  const kinds: GoalKind[] = kind === "all" ? ["all", ...SHELF_KINDS] : [kind];
  const set = kinds.filter((value) => goals[goalKey(year, value)]);
  const free = kinds.filter((value) => !set.includes(value));
  return (
    <section className="media-panel media-goals" aria-labelledby="media-goal">
      <h2 id="media-goal">{set.length > 1 ? `Goals for ${year}` : goalName(year, kind)}</h2>
      {set.map((value) => {
        const goal = goals[goalKey(year, value)] as number;
        const done =
          value === "all"
            ? whole.total
            : (whole.kinds.find((item) => item.kind === value)?.count ?? 0);
        const pace = goalPace(done, goal, year, localMediaDate());
        return (
          <div key={value}>
            <p className="media-figure">
              {done}{" "}
              <span className="media-small">
                of {value === "all" ? goal : countLabel(value, goal)}
              </span>
            </p>
            <div
              className="media-meter"
              role="progressbar"
              aria-label={goalName(year, value)}
              aria-valuemin={0}
              aria-valuemax={goal}
              aria-valuenow={Math.min(goal, done)}
              aria-valuetext={`${done} of ${goal}. ${pace.message}.`}
            >
              <span style={{ width: `${pace.share * 100}%` }} />
            </div>
            <div className="media-goal-foot">
              <p className="media-small">{pace.message}</p>
              <Button
                size="sm"
                variant="ghost"
                disabled={offline}
                aria-label={
                  value === "all" ? "Change goal" : `Change goal for ${SHELF_LABELS[value]}`
                }
                onClick={() => setEditing(value)}
              >
                Change
              </Button>
            </div>
          </div>
        );
      })}
      {!set.length && (
        <p className="media-small">
          {kind === "all"
            ? "Set a target for everything you finish, or choose one kind, like books."
            : `Choose how many to finish in ${year}.`}
        </p>
      )}
      {free.length > 0 && (
        <Button
          size="sm"
          variant={set.length ? "ghost" : "outline"}
          disabled={offline}
          onClick={() => setEditing(free[0])}
        >
          {set.length ? "Add another goal" : "Set a goal"}
        </Button>
      )}
      {editing && (
        <GoalEditor
          year={year}
          goals={goals}
          initial={editing}
          choices={set.includes(editing) ? [editing] : free}
          save={file.save}
          close={(reload) => {
            setEditing(undefined);
            if (reload) file.retry();
          }}
        />
      )}
    </section>
  );
}
