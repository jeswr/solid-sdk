// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  convertTemperatures,
  findTimers,
  formatIngredient,
  ingredientsInStep,
  isHeading,
  type RecipeRecord,
  type UnitSystem,
} from "@jeswr/solid-recipe";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Label,
} from "@jeswr/suite-ui";
import { ArrowLeft, ArrowRight, ListChecks, Sun, SunDim, Timer, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearProgress, goToStep, progressOf, startTimer, toggleIngredient } from "../lib/kitchen";
import { methodSteps } from "../lib/method";
import { prepareSound } from "./alarm";
import { StarInput } from "./bits";
import { CookNote, type Notes } from "./recipe-notes";
import { Timers, useKitchen } from "./timers";
import { useWakeLock } from "./use-wake-lock";

const SWIPE = 60;

/** The whole screen for one step at a time, readable from the other side of the worktop. */
export function CookMode({
  record,
  factor,
  units,
  disabled,
  onRate,
  notes,
  onClose,
}: {
  record: Pick<RecipeRecord, "url" | "data">;
  factor: number;
  units: UnitSystem | undefined;
  disabled: boolean;
  /** Absent for someone else's recipe. */
  onRate?: ((rating: number | undefined) => void) | undefined;
  /** Absent for someone else's recipe. */
  notes?: Notes | undefined;
  onClose: () => void;
}) {
  const { url, data } = record;
  const [kitchen, change] = useKitchen();
  const steps = useMemo(() => methodSteps(data.instructions), [data.instructions]);
  const progress = progressOf(kitchen, url);
  const at = Math.min(progress.step, steps.length);
  const finished = at === steps.length;
  const step = steps[at];
  const [listOpen, setListOpen] = useState(false);
  const [awake, setAwake] = useState(true);
  const wake = useWakeLock(awake);
  const heading = useRef<HTMLParagraphElement>(null);
  const touch = useRef<{ x: number; y: number } | undefined>(undefined);
  const move = (to: number) => {
    if (to < 0 || to > steps.length) return;
    change((current) => goToStep(current, url, to));
  };
  const lines = data.ingredients.map((line) => formatIngredient(line, { factor, units }));
  const needed = useMemo(
    () => (step ? ingredientsInStep(step.text, data.ingredients) : []),
    [step, data.ingredients],
  );
  const waits = step ? findTimers(step.text) : [];
  // A new step is read out and starts at the top of its text.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the step number is the trigger
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.parentElement?.scrollTo?.({ top: 0 });
  }, [at]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="recipes-cook"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if ((event.target as Element).closest("input, textarea")) return;
          if (event.key === "ArrowRight") move(at + 1);
          else if (event.key === "ArrowLeft") move(at - 1);
        }}
      >
        <header className="recipes-cook-header">
          <IconButton variant="ghost" label="Leave cook mode" onClick={onClose}>
            <X aria-hidden="true" />
          </IconButton>
          <DialogTitle>{data.name}</DialogTitle>
          <DialogDescription className="sr-only">
            One step at a time. Use the left and right arrow keys, or swipe, to move between steps.
          </DialogDescription>
          {wake !== "unsupported" && (
            <IconButton
              variant="ghost"
              label={awake ? "Let the screen turn off" : "Keep the screen on"}
              onClick={() => setAwake((value) => !value)}
            >
              {awake && wake !== "refused" ? (
                <Sun aria-hidden="true" />
              ) : (
                <SunDim aria-hidden="true" />
              )}
            </IconButton>
          )}
          <Button
            variant={listOpen ? "secondary" : "outline"}
            className="recipes-cook-list-toggle"
            aria-expanded={listOpen}
            aria-controls="cook-ingredients"
            onClick={() => setListOpen((open) => !open)}
          >
            <ListChecks aria-hidden="true" />
            Ingredients
          </Button>
        </header>
        {steps.length > 0 && (
          <div
            className="recipes-cook-progress"
            role="progressbar"
            aria-label="Steps done"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={at}
          >
            <span style={{ width: `${(at / steps.length) * 100}%` }} />
          </div>
        )}
        <div className="recipes-cook-body" data-list={listOpen || undefined}>
          <section
            id="cook-ingredients"
            className="recipes-cook-ingredients"
            aria-label="Ingredients"
          >
            <h3>Ingredients</h3>
            <ul className="recipes-checklist">
              {lines.map((line, index) =>
                isHeading(line) ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
                  <li dir="auto" key={index} className="recipes-part">
                    {line.trim().slice(0, -1)}
                  </li>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
                  <li key={index} data-needed={needed.includes(index) || undefined}>
                    <Checkbox
                      id={`cook-ingredient-${index}`}
                      checked={progress.ticked.includes(index)}
                      onCheckedChange={() =>
                        change((current) => toggleIngredient(current, url, index))
                      }
                    />
                    <Label dir="auto" htmlFor={`cook-ingredient-${index}`}>
                      {line}
                    </Label>
                  </li>
                ),
              )}
            </ul>
          </section>
          <section
            className="recipes-cook-step"
            aria-label="Method"
            onPointerDown={(event) => {
              touch.current =
                event.pointerType === "mouse" ? undefined : { x: event.clientX, y: event.clientY };
            }}
            onPointerUp={(event) => {
              const start = touch.current;
              touch.current = undefined;
              if (!start) return;
              const x = event.clientX - start.x;
              if (Math.abs(x) < SWIPE || Math.abs(x) < 2 * Math.abs(event.clientY - start.y))
                return;
              move(at + (x < 0 ? 1 : -1));
            }}
          >
            {step ? (
              <>
                <p className="recipes-cook-count">
                  Step {at + 1} of {steps.length}
                  {step.part && ` · ${step.part}`}
                </p>
                <p dir="auto" ref={heading} tabIndex={-1} className="recipes-cook-text">
                  {convertTemperatures(step.text, units)}
                </p>
                {waits.length > 0 && (
                  <div className="recipes-cook-waits">
                    {waits.map((wait) => {
                      const label = `${wait.action ?? "Timer"}, step ${at + 1}`;
                      const id = `${url}:${at}:${wait.action ?? ""}:${wait.duration}`;
                      const running = kitchen.timers.some((timer) => timer.id === id);
                      return (
                        <Button
                          key={id}
                          variant={running ? "outline" : "secondary"}
                          onClick={() => {
                            prepareSound();
                            change((current) =>
                              startTimer(current, {
                                id,
                                recipe: url,
                                recipeName: data.name,
                                label,
                                seconds: wait.seconds,
                              }),
                            );
                          }}
                        >
                          <Timer aria-hidden="true" />
                          {running ? "Restart" : "Start"} {wait.duration} timer
                        </Button>
                      );
                    })}
                  </div>
                )}
                {needed.length > 0 && (
                  <ul className="recipes-cook-needed" aria-label="For this step">
                    {needed.map((index) => (
                      <li dir="auto" key={index}>
                        {lines[index]}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <p ref={heading} tabIndex={-1} className="recipes-cook-text">
                  {steps.length ? "All done. Enjoy your meal." : "This recipe has no method yet."}
                </p>
                {steps.length > 0 && onRate && (
                  <StarInput value={data.rating} disabled={disabled} onChange={onRate} />
                )}
                {steps.length > 0 && notes && (
                  <CookNote notes={notes} offline={disabled} disabled={url.startsWith("local:")} />
                )}
              </>
            )}
          </section>
        </div>
        <Timers />
        <footer className="recipes-cook-footer">
          <Button variant="outline" disabled={at === 0} onClick={() => move(at - 1)}>
            <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" />
            Back
          </Button>
          {finished ? (
            <Button
              disabled={notes?.saving}
              onClick={async () => {
                // A note that couldn't be saved stays on the screen. One that has to wait for a
                // connection or a choice is on the recipe's page.
                if (notes && !(await notes.finish())) return;
                change((current) => clearProgress(current, url));
                onClose();
              }}
            >
              {notes?.saving ? "Saving…" : "Finish"}
            </Button>
          ) : (
            <Button onClick={() => move(at + 1)}>
              {at === steps.length - 1 ? "Last step done" : "Next step"}
              <ArrowRight className="suite-rtl-mirror" aria-hidden="true" />
            </Button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
