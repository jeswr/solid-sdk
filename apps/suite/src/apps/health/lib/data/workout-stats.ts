// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { diaryDay, diaryMonday, shift } from "../diary-time";
import { distanceText, distanceUnit, metresInUnit } from "../format";
import { type GpxTrackPoint, haversineMetres, type WorkoutSummary } from "../model";
import { kindOf, SOMETHING_ELSE } from "./own-workouts";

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
const clock = (seconds: number) => {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
/** "6:05 /km", or for each mile */
export const paceText = (secondsPerKilometre: number): string =>
  `${clock((secondsPerKilometre * metresInUnit()) / KILOMETRE)} /${distanceUnit()}`;
/** Its own name, or else what kind it was. "Other" is no name for anything. */
export const workoutKind = ({ activity }: Pick<WorkoutSummary, "activity">) =>
  activity === "Other" ? undefined : activity;
export const workoutName = (workout: Pick<WorkoutSummary, "name" | "activity">): string =>
  workout.name || workoutKind(workout) || "Workout";
/** How fast, the way people say it for what they did: a ride by the hour, a swim for each 100 m. */
export function speedOf(workout: WorkoutSummary): { label: string; text: string } | null {
  const pace = paceOf(metresOf(workout), secondsOf(workout));
  if (pace === null) return null;
  if (workout.activity === "Ride")
    return {
      label: "Average speed",
      text: distanceText((3600 / pace) * KILOMETRE)
        .replace(/ km$/, " km/h")
        .replace(/ mi$/, " mph"),
    };
  const swim = workout.activity === "Other" && workout.name === "Swimming";
  return {
    label: "Average pace",
    text: swim ? `${clock(pace / 10)} /100 m` : paceText(pace),
  };
}
export interface Split {
  /** Metres covered; a full kilometre or mile except for the last. */
  metres: number;
  seconds: number;
  climb: number;
}
/**
 * Time for each `length` of metres along the track, the crossing of each placed between the two
 * points around it. Null when the points carry no times. Gaps between segments add no distance.
 */
export function splits(
  segments: readonly (readonly GpxTrackPoint[])[],
  length: number = KILOMETRE,
): Split[] | null {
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
      // One step can cross more than one length when points are far apart.
      while (metres > 0 && current.metres + metres * left >= length) {
        const share = (length - current.metres) / metres;
        result.push({
          metres: length,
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
/** Between the start somebody remembers and the one a watch recorded, in milliseconds. */
const SAME_START = 5 * 60_000;
/** A length typed from memory, or with the breaks left out, is about this much out. */
const SAME_LENGTH = 0.2;
const kindName = (workout: WorkoutSummary) => {
  const { kind, name } = kindOf(workout);
  // "Other" is no kind, so its name or another app's own word for it says what it was.
  return kind === SOMETHING_ELSE
    ? (name || workout.activity || "").trim().toLowerCase()
    : kind.label.toLowerCase();
};
type Timed = WorkoutSummary & { start: Date; end: Date };
const timed = (workout: WorkoutSummary): workout is Timed => secondsOf(workout) !== null;
const lengthOf = ({ start, end }: Timed) => end.getTime() - start.getTime();
/** Whether two workouts were going on at once for most of the shorter one. */
const together = (a: Timed, b: Timed) =>
  Math.min(a.end.getTime(), b.end.getTime()) - Math.max(a.start.getTime(), b.start.getTime()) >
  Math.min(lengthOf(a), lengthOf(b)) / 2;
/** Whether they are one workout recorded twice: the same kind, start and length, near enough. */
const alike = (a: Timed, b: Timed) =>
  together(a, b) &&
  Math.abs(a.start.getTime() - b.start.getTime()) <= SAME_START &&
  Math.abs(lengthOf(a) - lengthOf(b)) <= Math.max(lengthOf(a), lengthOf(b)) * SAME_LENGTH &&
  kindName(a) === kindName(b);
export interface Twin {
  other: WorkoutSummary;
  /** Whether totals count the two once. They don't when these may be different workouts. */
  once: boolean;
}
/** By address, the workout that was going on at the same time as it. */
export function twins(workouts: readonly WorkoutSummary[]): Map<string, Twin> {
  const found = new Map<string, Twin>();
  const pair = (one: Timed, other: Timed, once: boolean) => {
    if (!found.get(one.iri)?.once) found.set(one.iri, { other, once });
  };
  const inOrder = workouts.filter(timed).sort((a, b) => a.start.getTime() - b.start.getTime());
  for (const [index, one] of inOrder.entries())
    for (const other of inOrder.slice(index + 1)) {
      if (other.start >= one.end) break;
      if (!together(one, other)) continue;
      const once = alike(one, other);
      pair(one, other, once);
      pair(other, one, once);
    }
  return found;
}
/**
 * The workouts that totals count. One recorded twice is counted once, by the record that says most:
 * one with a distance, and of those the one that was measured.
 */
export function countedWorkouts(workouts: readonly WorkoutSummary[]): WorkoutSummary[] {
  const says = (workout: WorkoutSummary) =>
    (metresOf(workout) === null ? 0 : 2) + (workout.gpx === undefined ? 0 : 1);
  const counted: WorkoutSummary[] = [];
  for (const workout of [...workouts].sort((a, b) => says(b) - says(a)))
    if (!(timed(workout) && counted.some((other) => timed(other) && alike(workout, other))))
      counted.push(workout);
  return counted;
}
/** A watch can have a clock that's ahead. A future finish earns no minutes yet.
 * A workout without a finish time still counts as an outing, with no duration. */
export function completedWorkouts(workouts: readonly WorkoutSummary[], from: Date, now: Date) {
  return countedWorkouts(
    workouts.filter(
      ({ start, end }) => start && start >= from && start <= now && (!end || end <= now),
    ),
  );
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
  const first = shift(monday, (1 - weeks) * 7);
  const recent = completedWorkouts(workouts, first, now);
  return Array.from({ length: weeks }, (_, index) => {
    const start = shift(monday, (index - weeks + 1) * 7);
    const end = shift(start, 7);
    const own = recent.filter(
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
