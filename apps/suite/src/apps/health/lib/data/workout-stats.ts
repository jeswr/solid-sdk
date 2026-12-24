// AUTHORED-BY Claude Opus 5.6
import { diaryDay, diaryMonday, shift } from "../diary-time";
import { type GpxTrackPoint, haversineMetres, type WorkoutSummary } from "../model";

const KILOMETRE = 1000;
/** Too short a distance says nothing about pace. */
const SHORTEST = 100;
export const metresOf = (workout: Pick<WorkoutSummary, "distance">) =>
  typeof workout.distance === "number" ? workout.distance : null;
export function secondsOf({ start, end }: Pick<WorkoutSummary, "start" | "end">): number | null {
  const seconds = start && end ? (end.getTime() - start.getTime()) / 1000 : 0;
  return seconds > 0 ? seconds : null;
}
/** Seconds for each kilometre, or null when the distance or time isn't known. */
export function paceOf(metres: number | null, seconds: number | null): number | null {
  return metres !== null && seconds !== null && metres >= SHORTEST
    ? seconds / (metres / KILOMETRE)
    : null;
}
/** "6:05 /km" */
export function paceText(secondsPerKilometre: number): string {
  const total = Math.round(secondsPerKilometre);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /km`;
}
/** Its own name, or else what kind it was. "Other" is no name for anything. */
export const workoutKind = ({ activity }: Pick<WorkoutSummary, "activity">) =>
  activity === "Other" ? undefined : activity;
export const workoutName = (workout: Pick<WorkoutSummary, "name" | "activity">): string =>
  workout.name || workoutKind(workout) || "Workout";
/** How fast, the way people say it for what they did: a ride in km/h, a swim for each 100 m. */
export function speedOf(workout: WorkoutSummary): { label: string; text: string } | null {
  const pace = paceOf(metresOf(workout), secondsOf(workout));
  if (pace === null) return null;
  if (workout.activity === "Ride")
    return {
      label: "Average speed",
      text: `${(3600 / pace).toLocaleString(undefined, { maximumFractionDigits: 1 })} km/h`,
    };
  const swim = workout.activity === "Other" && workout.name === "Swimming";
  return {
    label: "Average pace",
    text: swim ? paceText(pace / 10).replace("/km", "/100 m") : paceText(pace),
  };
}
export interface Split {
  /** Metres covered; a full kilometre except for the last. */
  metres: number;
  seconds: number;
  climb: number;
}
/**
 * Time for each kilometre along the track, the crossing of each kilometre placed between the two
 * points around it. Null when the points carry no times. Gaps between segments add no distance.
 */
export function splits(segments: readonly (readonly GpxTrackPoint[])[]): Split[] | null {
  const result: Split[] = [];
  let current: Split = { metres: 0, seconds: 0, climb: 0 };
  for (const segment of segments)
    for (const [index, point] of segment.entries()) {
      const previous = segment[index - 1];
      if (!previous) continue;
      if (!previous.time || !point.time) return null;
      const metres = haversineMetres(previous.lat, previous.long, point.lat, point.long);
      const seconds = (point.time.getTime() - previous.time.getTime()) / 1000;
      if (seconds < 0) return null;
      const climb =
        previous.elevation === undefined || point.elevation === undefined
          ? 0
          : Math.max(0, point.elevation - previous.elevation);
      let left = 1;
      // One step can cross more than one kilometre when points are far apart.
      while (metres > 0 && current.metres + metres * left >= KILOMETRE) {
        const share = (KILOMETRE - current.metres) / metres;
        result.push({
          metres: KILOMETRE,
          seconds: current.seconds + seconds * share,
          climb: current.climb + climb * share,
        });
        current = { metres: 0, seconds: 0, climb: 0 };
        left -= share;
      }
      current = {
        metres: current.metres + metres * left,
        seconds: current.seconds + seconds * left,
        climb: current.climb + climb * left,
      };
    }
  if (current.metres >= SHORTEST) result.push(current);
  return result.length ? result : null;
}
export interface WeekTotal {
  /** The week's Monday, YYYY-MM-DD. */
  week: string;
  metres: number;
  seconds: number;
  count: number;
}
/** Distance and time for each of the last `weeks` weeks, Monday to Sunday, this week last. */
export function weeklyTotals(
  workouts: readonly WorkoutSummary[],
  now: Date,
  weeks = 6,
): WeekTotal[] {
  const monday = diaryMonday(now);
  return Array.from({ length: weeks }, (_, index) => {
    const start = shift(monday, (index - weeks + 1) * 7);
    const end = shift(start, 7);
    const own = workouts.filter(
      (workout) => workout.start && workout.start >= start && workout.start < end,
    );
    return {
      week: diaryDay(start),
      metres: own.reduce((total, workout) => total + (metresOf(workout) ?? 0), 0),
      seconds: own.reduce((total, workout) => total + (secondsOf(workout) ?? 0), 0),
      count: own.length,
    };
  });
}
