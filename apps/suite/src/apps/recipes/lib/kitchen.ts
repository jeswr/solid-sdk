// AUTHORED-BY Claude Opus 5.6
/** What is going on at the stove: where each recipe has got to, and the timers that are running. */
export interface CookProgress {
  step: number;
  /** Positions of the ingredients that are ready. */
  ticked: number[];
  at: number;
}
export interface KitchenTimer {
  id: string;
  recipe: string;
  /** "Simmer, step 2" */
  label: string;
  recipeName: string;
  seconds: number;
  /** When it goes off, while running. */
  endsAt?: number | undefined;
  /** Milliseconds to go, while paused. */
  left?: number | undefined;
}
export interface Kitchen {
  progress: Record<string, CookProgress>;
  timers: KitchenTimer[];
}

const HOUR = 3_600_000;
/** Yesterday's half-finished cooking should not greet the next cook. */
const KEEP_PROGRESS = 12 * HOUR;
const KEEP_FINISHED = HOUR;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function isTimer(value: unknown): value is KitchenTimer {
  return (
    isRecord(value) &&
    [value.id, value.recipe, value.label, value.recipeName].every(
      (text) => typeof text === "string",
    ) &&
    isTime(value.seconds) &&
    isTime(value.endsAt) !== isTime(value.left)
  );
}
export function parseKitchen(stored: unknown, now = Date.now()): Kitchen {
  const { progress, timers } = isRecord(stored) ? stored : {};
  return {
    progress: Object.fromEntries(
      Object.entries(isRecord(progress) ? progress : {}).filter(
        (entry): entry is [string, CookProgress] => {
          const value = entry[1];
          return (
            isRecord(value) &&
            isTime(value.step) &&
            isTime(value.at) &&
            Array.isArray(value.ticked) &&
            value.ticked.every(isTime) &&
            now - value.at < KEEP_PROGRESS
          );
        },
      ),
    ),
    timers: (Array.isArray(timers) ? timers : [])
      .filter(isTimer)
      .filter((timer) => remaining(timer, now) > -KEEP_FINISHED),
  };
}

const NEW: CookProgress = { step: 0, ticked: [], at: 0 };
export const progressOf = (kitchen: Kitchen, recipe: string): CookProgress =>
  kitchen.progress[recipe] ?? NEW;
function withProgress(
  kitchen: Kitchen,
  recipe: string,
  change: Partial<CookProgress>,
  now: number,
): Kitchen {
  return {
    ...kitchen,
    progress: {
      ...kitchen.progress,
      [recipe]: { ...progressOf(kitchen, recipe), ...change, at: now },
    },
  };
}
export const goToStep = (kitchen: Kitchen, recipe: string, step: number, now = Date.now()) =>
  withProgress(kitchen, recipe, { step }, now);
export function toggleIngredient(
  kitchen: Kitchen,
  recipe: string,
  index: number,
  now = Date.now(),
): Kitchen {
  const { ticked } = progressOf(kitchen, recipe);
  return withProgress(
    kitchen,
    recipe,
    {
      ticked: ticked.includes(index) ? ticked.filter((item) => item !== index) : [...ticked, index],
    },
    now,
  );
}
export function clearProgress(kitchen: Kitchen, recipe: string): Kitchen {
  const { [recipe]: _, ...progress } = kitchen.progress;
  return { ...kitchen, progress };
}

export function remaining(timer: KitchenTimer, now: number): number {
  return timer.endsAt === undefined ? (timer.left as number) : timer.endsAt - now;
}
export const isDone = (timer: KitchenTimer, now: number) => remaining(timer, now) <= 0;
export function startTimer(
  kitchen: Kitchen,
  timer: Omit<KitchenTimer, "endsAt" | "left">,
  now = Date.now(),
): Kitchen {
  return {
    ...kitchen,
    // Starting the same wait again restarts it.
    timers: [
      ...kitchen.timers.filter(({ id }) => id !== timer.id),
      { ...timer, endsAt: now + timer.seconds * 1000 },
    ],
  };
}
const change = (kitchen: Kitchen, id: string, next: (timer: KitchenTimer) => KitchenTimer) => ({
  ...kitchen,
  timers: kitchen.timers.map((timer) => (timer.id === id ? next(timer) : timer)),
});
export const pauseTimer = (kitchen: Kitchen, id: string, now = Date.now()): Kitchen =>
  change(kitchen, id, (timer) =>
    timer.endsAt === undefined
      ? { ...timer, endsAt: now + remaining(timer, now), left: undefined }
      : { ...timer, endsAt: undefined, left: Math.max(0, remaining(timer, now)) },
  );
/** One more minute, counted from now when the timer has already gone off. */
export const extendTimer = (kitchen: Kitchen, id: string, now = Date.now()): Kitchen =>
  change(kitchen, id, (timer) =>
    timer.endsAt === undefined
      ? { ...timer, left: remaining(timer, now) + 60_000 }
      : { ...timer, endsAt: Math.max(now, timer.endsAt) + 60_000 },
  );
export const removeTimer = (kitchen: Kitchen, id: string): Kitchen => ({
  ...kitchen,
  timers: kitchen.timers.filter((timer) => timer.id !== id),
});
/** "4:05", "1:02:09" */
export function clock(milliseconds: number): string {
  const total = Math.max(0, Math.ceil(milliseconds / 1000));
  const seconds = String(total % 60).padStart(2, "0");
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}
