// AUTHORED-BY Claude Opus 5.6
// Workouts somebody added by hand. They are the same kind of document as an imported one, without
// a route, so everything that reads workouts counts them. Also what they can change about an
// imported one: what it is called, its kind and its note.
import { DataFactory } from "n3";
import { isToCome } from "../diary-time";
import {
  type ActivityType,
  Details,
  emptyHealthDocument,
  type HealthDocument,
  HealthIoError,
  type WorkoutSummary,
  workouts,
} from "../model";
import { type HealthStore, MANUAL, readShard } from "./metrics";
import { importedId } from "./workouts";

/** What to choose from. A kind the model has no word for is stored as "Other", with its name. */
export interface WorkoutKind {
  readonly label: string;
  readonly activity: ActivityType;
  /** Whether people measure how far they went. */
  readonly distance: boolean;
  /** Kilometres an hour that nobody keeps up: a distance typed in the wrong unit. */
  readonly fastest: number;
}
const kind = (label: string, activity: ActivityType, fastest: number): WorkoutKind => ({
  label,
  activity,
  distance: fastest > 0,
  fastest,
});
export const SOMETHING_ELSE = kind("Something else", "Other", 80);
export const WORKOUT_KINDS: readonly WorkoutKind[] = [
  kind("Run", "Run", 25),
  kind("Walk", "Walk", 12),
  kind("Ride", "Ride", 65),
  kind("Hike", "Hike", 12),
  kind("Swimming", "Other", 8),
  kind("Rowing", "Other", 25),
  kind("Strength training", "Other", 0),
  kind("Yoga", "Other", 0),
  kind("Pilates", "Other", 0),
  kind("Dancing", "Other", 0),
  kind("Football", "Other", 0),
  kind("Tennis", "Other", 0),
  SOMETHING_ELSE,
];
export const LONGEST = 24 * 3600;
export const NAME_LENGTH = 200;
export const NOTE_LENGTH = 2000;
export interface WorkoutDraft {
  kind: WorkoutKind;
  /** Its own name. One of the kinds that are stored by name has none besides. */
  name: string;
  start: Date;
  seconds: number;
  metres: number | null;
  note: string;
}
/** What a person says about a workout, whoever measured it. */
export type WorkoutLabel = Pick<WorkoutDraft, "kind" | "name" | "note">;
/** The kind and name that a stored workout was given. */
export function kindOf({ activity, name }: Pick<WorkoutSummary, "activity" | "name">): {
  kind: WorkoutKind;
  name: string;
} {
  const known = WORKOUT_KINDS.find((entry) =>
    entry.activity === "Other" ? entry.label === name : entry.activity === activity,
  );
  return known?.activity === "Other"
    ? { kind: known, name: "" }
    : { kind: known ?? SOMETHING_ELSE, name: name ?? "" };
}
/** Whether so far in so long is more likely a slip than a fact. */
export const isTooFast = ({ kind, metres, seconds }: WorkoutDraft): boolean =>
  metres !== null && metres / 1000 / (seconds / 3600) > kind.fastest;

/** It isn't what it was when it was opened. It counts as a conflict, like a failed If-Match. */
export class WorkoutChangedError extends Error {
  readonly status = 412;
  constructor() {
    super("This workout changed elsewhere");
  }
}
const pathOf = (id: string) => `workouts/${id}.ttl`;
/** The ID of a workout that was added here by hand; undefined for any other. */
export function ownWorkoutId(
  store: Pick<HealthStore, "base">,
  { iri, gpx, source }: Pick<WorkoutSummary, "iri" | "gpx" | "source">,
): string | undefined {
  const folder = `${store.base}workouts/`;
  if (gpx !== undefined || source !== MANUAL || !iri.startsWith(folder)) return undefined;
  return /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.ttl#it$/.exec(iri.slice(folder.length))?.[1];
}
function label(document: HealthDocument, iri: string, { kind, ...text }: WorkoutLabel): void {
  const [name, note] = [text.name.trim(), text.note.trim()];
  if ((kind === SOMETHING_ELSE && !name) || name.length > NAME_LENGTH || note.length > NOTE_LENGTH)
    throw new TypeError("Invalid workout");
  document.workout(iri).activityType = kind.activity;
  const details = new Details(iri, document, DataFactory);
  const named = kind.activity === "Other" && kind !== SOMETHING_ELSE;
  details.name = (named ? kind.label : name) || undefined;
  details.note = note || undefined;
}
function describe(document: HealthDocument, iri: string, draft: WorkoutDraft): void {
  const { start, seconds, metres } = draft;
  if (
    !Number.isFinite(start.getTime()) ||
    !(seconds > 0 && seconds <= LONGEST) ||
    isToCome(new Date(start.getTime() + seconds * 1000)) ||
    !(metres === null || (Number.isFinite(metres) && metres > 0))
  )
    throw new TypeError("Invalid workout");
  const workout = document.mintWorkout(iri);
  workout.startTime = start;
  workout.endTime = new Date(start.getTime() + seconds * 1000);
  workout.distance = metres ?? undefined;
  new Details(iri, document, DataFactory).source = MANUAL;
  label(document, iri, draft);
}
const isConflict = (error: unknown) => error instanceof HealthIoError && error.status === 412;
function versionOf({ etag }: { etag: string | null }): string {
  if (etag === null) throw new TypeError("A strong ETag is required");
  return etag;
}
export async function addWorkout(
  store: HealthStore,
  owner: string,
  id: string,
  draft: WorkoutDraft,
): Promise<void> {
  const iri = `${store.base}${pathOf(id)}#it`;
  const fill = (document: HealthDocument) => {
    describe(document, iri, draft);
    document.workout(iri).patient = owner;
    return document;
  };
  const document = fill(emptyHealthDocument());
  await store.initialize();
  try {
    await store.write(pathOf(id), document, { create: true });
  } catch (error) {
    // An earlier try saved it although its answer got lost: this one replaces that.
    const tried = isConflict(error) ? await readShard(store, pathOf(id)) : null;
    if (!tried) throw error;
    await store.write(pathOf(id), fill(tried.document), { etag: versionOf(tried) });
  }
}
const sameMoment = (a: Date | undefined, b: Date | undefined) => a?.getTime() === b?.getTime();
/** The stored document, when the workout in it is still as it was last seen. */
async function opened(store: HealthStore, seen: WorkoutSummary, path: string | undefined) {
  if (!path) throw new TypeError("This workout can't be changed here");
  const found = await readShard(store, path);
  const now = found && workouts(found.document).find(({ iri }) => iri === seen.iri);
  const same =
    now &&
    sameMoment(now.start, seen.start) &&
    sameMoment(now.end, seen.end) &&
    (["activity", "name", "distance", "note"] as const).every((key) => now[key] === seen[key]);
  if (!found || !same) throw new WorkoutChangedError();
  return { path, document: found.document, etag: versionOf(found) };
}
const ownPath = (store: HealthStore, seen: WorkoutSummary) => {
  const id = ownWorkoutId(store, seen);
  return id && pathOf(id);
};
/** Changes a workout, keeping whatever else is said about it. */
export async function editWorkout(
  store: HealthStore,
  seen: WorkoutSummary,
  draft: WorkoutDraft,
): Promise<void> {
  const { path, document, etag } = await opened(store, seen, ownPath(store, seen));
  describe(document, seen.iri, draft);
  await store.write(path, document, { etag });
}
/**
 * Changes what an imported workout is called, its kind and its note. What was measured stays, and
 * importing the same file again leaves these alone, since a workout that is there is not replaced.
 */
export async function labelImportedWorkout(
  store: HealthStore,
  seen: WorkoutSummary,
  words: WorkoutLabel,
): Promise<void> {
  const { path, document, etag } = await opened(
    store,
    seen,
    // A file's own document, or the one that a year of an Apple Health export shares.
    importedId(store, seen) && seen.iri.slice(store.base.length).split("#")[0],
  );
  label(document, seen.iri, words);
  await store.write(path, document, { etag });
}
/** Nobody can tell whether a workout was deleted: its answer was lost, and so was the check. */
export class UnansweredDeleteError extends Error {
  constructor(
    /** Puts the workout back if it did go. */
    readonly restore: () => Promise<void>,
    readonly cause: unknown,
  ) {
    super("Couldn't tell whether the workout was deleted.");
  }
}
/** Deletes a workout, and returns what puts it back exactly as it was. */
export async function deleteOwnWorkout(
  store: HealthStore,
  seen: WorkoutSummary,
): Promise<() => Promise<void>> {
  const { path, document, etag } = await opened(store, seen, ownPath(store, seen));
  const restore = async () => {
    try {
      await store.write(path, document, { create: true });
    } catch (error) {
      // Put back already, and changed since: that stands.
      if (!isConflict(error)) throw error;
    }
  };
  try {
    await store.remove(path, etag);
  } catch (error) {
    // Refused, so it is still there.
    if (error instanceof HealthIoError && error.status < 500) throw error;
    // Otherwise the answer may be all that was lost.
    const left = await readShard(store, path).catch(() => undefined);
    if (left === undefined) throw new UnansweredDeleteError(restore, error);
    if (left) throw error;
  }
  return restore;
}
