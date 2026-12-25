// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { AlarmClock, Pause, Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  clock,
  extendTimer,
  isDone,
  type Kitchen,
  parseKitchen,
  pauseTimer,
  remaining,
  removeTimer,
} from "../lib/kitchen";
import { useDevice } from "../state/device";
import { useRecipeReader } from "../state/recipes-context";
import { prepareSound, syncAlarms, watchAlarms } from "./alarm";

const parse = (stored: unknown) => parseKitchen(stored);
/** Cooking progress and timers: on this device, so that they survive a reload mid-recipe. */
export function useKitchen(): [Kitchen, (change: (kitchen: Kitchen) => Kitchen) => void] {
  const { webId } = useRecipeReader();
  return useDevice(webId, "kitchen", parse);
}
/** Keep the alarms in step with the timers. Once, at the top of the app. */
export function useAlarms() {
  const [{ timers }] = useKitchen();
  useEffect(() => syncAlarms(timers), [timers]);
  useEffect(() => watchAlarms(), []);
}

/** Every timer that is running, paused or done, whichever recipe it belongs to. */
export function Timers({ onOpen }: { onOpen?: ((recipe: string) => void) | undefined }) {
  const [{ timers }, change] = useKitchen();
  const [now, setNow] = useState(() => Date.now());
  const active = timers.some((timer) => timer.endsAt !== undefined);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [active]);
  if (!timers.length) return null;
  const done = timers.filter((timer) => isDone(timer, now));
  return (
    <section className="recipes-timers" aria-label="Timers">
      <p role="alert" className="sr-only">
        {done.map((timer) => `${timer.label}: time's up. ${timer.recipeName}.`).join(" ")}
      </p>
      <ul>
        {timers.map((timer) => {
          const finished = isDone(timer, now);
          return (
            <li key={timer.id} data-done={finished || undefined}>
              <AlarmClock aria-hidden="true" />
              <span className="recipes-timer-time" role="timer">
                {finished ? "Time's up" : clock(remaining(timer, now))}
              </span>
              <span className="recipes-timer-label">
                {timer.label}
                {onOpen ? (
                  <button type="button" onClick={() => onOpen(timer.recipe)}>
                    {timer.recipeName}
                  </button>
                ) : (
                  <small dir="auto">{timer.recipeName}</small>
                )}
              </span>
              <span className="recipes-timer-actions">
                <Button
                  variant="ghost"
                  onClick={() => {
                    prepareSound();
                    change((kitchen) => extendTimer(kitchen, timer.id));
                  }}
                  aria-label={`Add a minute to ${timer.label}`}
                >
                  +1 min
                </Button>
                {finished ? (
                  <Button onClick={() => change((kitchen) => removeTimer(kitchen, timer.id))}>
                    Stop
                  </Button>
                ) : (
                  <>
                    <IconButton
                      variant="ghost"
                      label={`${timer.endsAt === undefined ? "Resume" : "Pause"} ${timer.label}`}
                      onClick={() => {
                        prepareSound();
                        change((kitchen) => pauseTimer(kitchen, timer.id));
                      }}
                    >
                      {timer.endsAt === undefined ? (
                        <Play aria-hidden="true" />
                      ) : (
                        <Pause aria-hidden="true" />
                      )}
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      label={`Cancel ${timer.label}`}
                      onClick={() => change((kitchen) => removeTimer(kitchen, timer.id))}
                    >
                      <X aria-hidden="true" />
                    </IconButton>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
