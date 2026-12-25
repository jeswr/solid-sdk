// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Workouts from an Apple Health export. A phone can have thousands, so a year of them shares one
// document rather than each having its own, which the list would have to fetch one by one.
import { DataFactory } from "n3";
import {
  type AppleWorkout,
  clearDeleted,
  Details,
  emptyHealthDocument,
  type HealthDocument,
  HealthIoError,
  isDeleted,
  markDeleted,
  mentions,
  putBack,
  takeReading,
  WorkoutEnergy,
  type WorkoutSummary,
  withoutReadings,
  workouts,
} from "../model";
import { pause } from "../pause";
import { changeShard, type HealthStore, readShard } from "./metrics";
import { UnansweredDeleteError } from "./unanswered-delete";

/** Where in Health's folder a workout is kept, and its name there: "apple-2026.ttl#apple-…". */
const PLACE = /^(apple-\d{4}\.ttl)#(apple-[A-Za-z0-9_-]+)$/;
const FOLDER = "workouts/";
/** The place of a workout that came from an Apple Health export; undefined for any other. */
export function appleWorkoutPlace(
  store: Pick<HealthStore, "base">,
  iri: string,
): string | undefined {
  const folder = `${store.base}${FOLDER}`;
  const place = iri.startsWith(folder) ? iri.slice(folder.length) : "";
  return PLACE.test(place) ? place : undefined;
}
/** The document, below Health's folder, that holds the workout at this place. */
const pathOf = (place: string) => `${FOLDER}${place.split("#")[0]}`;
const byAddress = (document: HealthDocument) =>
  new Map(workouts(document).map((workout) => [workout.iri, workout]));
// Calories are left out: only a file gives them, and it may have done so later than the rest.
const same = (a: WorkoutSummary, b: WorkoutSummary) =>
  a.start?.getTime() === b.start?.getTime() &&
  a.end?.getTime() === b.end?.getTime() &&
  (["activity", "name", "distance", "source", "note"] as const).every((key) => a[key] === b[key]);

/** Workouts handled between two breaths of the page. */
const AT_ONCE = 200;
/** Health reads a document whole and none over 16 MiB, so a year with more couldn't be opened. */
export const MOST_IN_A_YEAR = 10_000;
/** Only the missing fields filled in on an existing workout. */
export interface WorkoutFill {
  iri: string;
  calories: number;
}
/** What became of one year's workouts from a file. */
export interface SavedYear {
  added: WorkoutSummary[];
  filled: WorkoutFill[];
  /** How many an earlier import had saved. */
  known: number;
  /** How many the person has deleted since. */
  leftOut: number;
  tooMany: number;
}
const emptyYear = (): SavedYear => ({ added: [], filled: [], known: 0, leftOut: 0, tooMany: 0 });
/**
 * Saves workouts, each at the address the file always gives it, so none is saved twice and one
 * that was deleted stays away. `onTry` is told what is about to be saved: when the answer is lost,
 * that may be in the pod all the same.
 */
export async function saveAppleWorkouts(
  store: HealthStore,
  owner: string,
  items: readonly AppleWorkout[],
  fingerprint: (identity: string) => Promise<string>,
  onYear: (saved: SavedYear) => void,
  onTry: (saved: SavedYear) => void = () => {},
): Promise<void> {
  const years = new Map<string, WorkoutSummary[]>();
  for (const { identity, ...workout } of items) {
    const path = `${FOLDER}apple-${workout.start.toISOString().slice(0, 4)}.ttl`;
    const iri = `${store.base}${path}#apple-${await fingerprint(identity)}`;
    const year = years.get(path) ?? [];
    years.set(path, year);
    year.push({ ...workout, iri, gpx: undefined, note: undefined });
  }
  for (const [path, year] of years) {
    let saved = emptyYear();
    await changeShard(store, path, async (document) => {
      // Afresh for each attempt: another device may have written the year meanwhile.
      saved = emptyYear();
      const there = byAddress(document);
      for (const [index, workout] of year.entries()) {
        if (index % AT_ONCE === AT_ONCE - 1) await pause();
        const known = there.get(workout.iri);
        if (known) {
          saved.known++;
          // Health didn't always read them, so a workout saved before that gets them now.
          if (workout.calories !== undefined && !energyOf(document, workout.iri).hasValue) {
            energyOf(document, workout.iri).kilocalories = workout.calories;
            saved.filled.push({ iri: workout.iri, calories: workout.calories });
          }
        }
        // No workout, yet something is said about it: a mark that it was deleted.
        else if (mentions(document, workout.iri)) saved.leftOut++;
        else if (there.size + saved.added.length >= MOST_IN_A_YEAR) saved.tooMany++;
        else {
          describe(document, workout, owner);
          saved.added.push(workout);
        }
      }
      onTry(saved);
      return saved.filled.length + saved.added.length > 0;
    });
    onYear(saved);
    await pause();
  }
}
const energyOf = (document: HealthDocument, iri: string) =>
  new WorkoutEnergy(iri, document, DataFactory);
function describe(document: HealthDocument, summary: WorkoutSummary, owner: string): void {
  const workout = document.mintWorkout(summary.iri);
  workout.patient = owner;
  workout.activityType = summary.activity as AppleWorkout["activity"];
  workout.startTime = summary.start;
  workout.endTime = summary.end;
  workout.distance = summary.distance as number | undefined;
  energyOf(document, summary.iri).kilocalories = summary.calories;
  const details = new Details(summary.iri, document, DataFactory);
  details.name = summary.name;
  details.source = summary.source;
}
/**
 * Takes back what an import saved, and of that only what is still as it saved it. Nothing is
 * remembered as deleted, so the same file can be imported again. Returns how many it left alone
 * because they were changed or deleted since. Trying again after a failure does the rest.
 */
export async function undoAppleWorkouts(
  store: HealthStore,
  added: readonly WorkoutSummary[],
  filled: readonly WorkoutFill[] = [],
): Promise<number> {
  const years = new Map<string, { added: WorkoutSummary[]; filled: WorkoutFill[] }>();
  function yearOf(iri: string) {
    const path = pathOf(iri.slice(store.base.length + FOLDER.length));
    const year = years.get(path) ?? { added: [], filled: [] };
    years.set(path, year);
    return year;
  }
  for (const workout of added) yearOf(workout.iri).added.push(workout);
  for (const change of filled) yearOf(change.iri).filled.push(change);
  let kept = 0;
  for (const [path, year] of years) {
    let left = 0;
    await changeShard(store, path, (document) => {
      const there = byAddress(document);
      const taken: string[] = [];
      left = 0;
      let changed = false;
      for (const { iri, calories } of year.filled) {
        const now = there.get(iri);
        // A retry may have already removed these calories. Keep later edits to other fields.
        if (now && now.calories === undefined) continue;
        if (now?.calories !== calories) left++;
        else {
          energyOf(document, iri).kilocalories = undefined;
          changed = true;
        }
      }
      for (const workout of year.added) {
        const now = there.get(workout.iri);
        if (now && same(now, workout)) taken.push(workout.iri);
        // One that an earlier try took back left nothing.
        else if (now || mentions(document, workout.iri)) left++;
      }
      return taken.length ? withoutReadings(document, taken) : changed;
    });
    kept += left;
    await pause();
  }
  return kept;
}
/**
 * Deletes one workout and leaves a mark, or its file would bring it back. Returns everything that
 * was stored about it; null when it was gone already.
 */
export async function deleteAppleWorkout(
  store: HealthStore,
  place: string,
  seen: WorkoutSummary,
): Promise<HealthDocument | null> {
  const removed: { taken?: HealthDocument } = {};
  const path = pathOf(place);
  const remove = changeShard(store, path, (document) => {
    const now = byAddress(document).get(seen.iri);
    // An earlier attempt that took it landed, and only its answer was lost.
    if (!now) return false;
    // It changed since it was opened, which is a conflict like any other.
    if (!same(now, seen)) throw new HealthIoError(412, "delete workout");
    removed.taken = emptyHealthDocument();
    takeReading(document, seen.iri, removed.taken);
    markDeleted(document, seen.iri);
    return true;
  });
  try {
    await remove;
  } catch (error) {
    const { taken } = removed;
    // Refused, so it is still there.
    if (!taken || (error instanceof HealthIoError && error.status < 500)) throw error;
    // Otherwise the answer may be all that was lost.
    const left = await readShard(store, path).catch(() => undefined);
    if (!left)
      throw new UnansweredDeleteError(() => restoreAppleWorkout(store, place, taken), error);
    if (!isDeleted(left.document, seen.iri)) throw error;
  }
  return removed.taken ?? null;
}
/** Puts back what `deleteAppleWorkout` returned. One that is there again already stays as it is. */
export async function restoreAppleWorkout(
  store: HealthStore,
  place: string,
  taken: HealthDocument,
): Promise<void> {
  const iri = `${store.base}${FOLDER}${place}`;
  await changeShard(store, pathOf(place), (document) => {
    if (mentions(document, iri) && !isDeleted(document, iri)) return false;
    clearDeleted(document, iri);
    putBack(document, taken, []);
    return true;
  });
}
