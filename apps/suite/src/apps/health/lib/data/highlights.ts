// AUTHORED-BY Claude Opus 5.6
import { diaryDay, shift } from "../diary-time";
import { durationText, valueText } from "../format";
import type { WorkoutSummary } from "../model";
import { average, type DashboardCard, dailyValues } from "./dashboard";
import type { Goals } from "./goals";
import type { MetricId } from "./metrics";
import { countedWorkouts, secondsOf } from "./workout-stats";

export interface Highlight {
  id: string;
  text: string;
  detail: string;
  href: string;
}
const HOUR = 3600;
const values = (days: readonly { value: number | null }[]) =>
  days.flatMap(({ value }) => (value === null ? [] : [value]));
/** Plain sentences about what changed. They describe; they never judge a reading or advise. */
export function highlights(
  cards: readonly DashboardCard[],
  goals: Goals,
  workouts: readonly WorkoutSummary[],
  now: Date,
): Highlight[] {
  const result: Highlight[] = [];
  const card = (id: MetricId) => cards.find((entry) => entry.id === id);
  const steps = card("steps");
  if (steps?.average != null && steps.change !== null && Math.abs(steps.change) >= 5)
    result.push({
      id: "steps",
      text: `You walked ${steps.change > 0 ? "more" : "less"} than the week before`,
      detail: `${valueText("steps", steps.average)} steps a day in the last 7 full days, ${steps.change > 0 ? "up" : "down"} from ${valueText("steps", steps.previousAverage as number)}.`,
      href: "/health/m/steps",
    });
  const stepGoal = goals.steps;
  if (steps && stepGoal && steps.recent.length >= 4) {
    const reached = steps.recent.filter((value) => value >= stepGoal).length;
    result.push({
      id: "step-goal",
      text: `You reached your step goal on ${reached} of ${steps.recent.length} days`,
      detail: `Your goal is ${valueText("steps", stepGoal)} steps. Today isn't counted yet.`,
      href: "/health/m/steps",
    });
  }
  const sleep = card("sleep");
  if (sleep?.average != null && sleep.previousAverage !== null) {
    const minutes = Math.round((sleep.average - sleep.previousAverage) * 60);
    const nightly = `About ${durationText(sleep.average * HOUR)} a night over the last 7 nights.`;
    result.push({
      id: "sleep",
      text:
        Math.abs(minutes) < 10
          ? "Your sleep was about the same as the week before"
          : `You slept about ${durationText(Math.abs(minutes) * 60)} ${minutes > 0 ? "longer" : "less"} a night than the week before`,
      detail: nightly,
      href: "/health/m/sleep",
    });
  }
  const weight = card("weight")?.entries;
  if (weight) {
    const recent = average(values(dailyValues(weight, "weight", now, 7)));
    const monthAgo = average(values(dailyValues(weight, "weight", now, 11, -25)));
    if (recent !== null && monthAgo !== null) {
      const difference = Number((recent - monthAgo).toFixed(1));
      result.push({
        id: "weight",
        text: difference
          ? `Your weight is ${valueText("weight", Math.abs(difference))} kg ${difference > 0 ? "higher" : "lower"} than a month ago`
          : "Your weight is the same as a month ago",
        detail: `Averaging ${valueText("weight", recent)} kg this week and ${valueText("weight", monthAgo)} kg then.`,
        href: "/health/m/weight",
      });
    }
  }
  const week = diaryDay(shift(now, -6));
  const recentRuns = countedWorkouts(
    workouts.filter(({ start }) => start && start <= now && diaryDay(start) >= week),
  );
  if (recentRuns.length) {
    const metres = recentRuns.reduce(
      (total, { distance }) => total + (typeof distance === "number" ? distance : 0),
      0,
    );
    const seconds = recentRuns.reduce((total, run) => total + (secondsOf(run) ?? 0), 0);
    result.push({
      id: "workouts",
      text: `${recentRuns.length} ${recentRuns.length === 1 ? "workout" : "workouts"} in the last 7 days`,
      detail: metres
        ? `${(metres / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km in total.`
        : seconds
          ? `${durationText(seconds)} in total.`
          : "Open them to see your routes.",
      href: "/health/workouts",
    });
  }
  return result;
}
