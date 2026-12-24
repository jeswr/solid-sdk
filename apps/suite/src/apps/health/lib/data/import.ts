// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  type AppleWorkout,
  addMeasurement,
  appleIdentity,
  editReading,
  emptyHealthDocument,
  importAppleHealth,
  type Measurement,
  mentions,
  monthKey,
  type Precondition,
  storedReading,
  type WorkoutSummary,
} from "../model";
import { pause } from "../pause";
import { saveAppleWorkouts } from "./apple-workouts";
import {
  changeShard,
  type HealthStore,
  isEdited,
  isImported,
  readShard,
  startsAsleep,
} from "./metrics";
import type { ReadingChange } from "./readings";

export interface ImportProgress {
  samplesRead: number;
  samplesWritten: number;
  /** Readings an earlier import had already saved. */
  samplesKnown: number;
  /** Readings the person deleted, corrected or moved since, which stay as they left them. */
  samplesLeftOut: number;
  /** Readings there was no room for in their month. */
  samplesTooMany: number;
  shardsWritten: number;
  counts: Record<string, number>;
  start: string | null;
  end: string | null;
  workouts: WorkoutProgress;
}
export interface WorkoutProgress {
  read: number;
  /** Workouts whose time can't be read. */
  unreadable: number;
  start: string | null;
  end: string | null;
  written: number;
  known: number;
  leftOut: number;
  tooMany: number;
  /** Those this import saved, or may have saved when an answer was lost. Undo needs them. */
  saved: readonly WorkoutSummary[];
}
const some = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
export class PartialImportError extends Error {
  constructor(
    readonly progress: ImportProgress,
    readonly cause: unknown,
  ) {
    super(
      `Import stopped. ${some(progress.samplesWritten, "measurement")}${progress.workouts.written ? ` and ${some(progress.workouts.written, "workout")}` : ""} saved. ${progress.workouts.written ? "What was saved is" : "Saved measurements are"} kept. You can safely import the whole file again: nothing is saved twice.`,
    );
  }
}
function byMonth(samples: readonly Measurement[]): Map<string, Measurement[]> {
  const groups = new Map<string, Measurement[]>();
  for (const sample of samples) {
    const key = monthKey(sample.at);
    const group = groups.get(key);
    if (group) group.push(sample);
    else groups.set(key, [sample]);
  }
  return groups;
}
const HOUR = 3_600_000;
/** From one end of the world's time zones to the other. */
const ZONES_APART = 26;
const pathOf = (month: string) => `observations/${month}.ttl`;
/** The name a file gives its reading, whichever month's document that is in. */
const nameOf = (iri: string) => iri.slice(iri.indexOf("#") + 1);
/**
 * The readings by the month they are kept in. A spreadsheet's times are the reader's own, so near
 * the end of a month the same row can fall in another one when the file is imported in another
 * time zone. A row that is known in the month next door stays there.
 */
async function byKnownMonth(
  store: HealthStore,
  samples: readonly Measurement[],
): Promise<Map<string, Measurement[]>> {
  const groups = byMonth(samples);
  const names = new Map<string, Set<string>>();
  const known = async (month: string) => {
    const found = names.get(month);
    if (found) return found;
    const shard = await readShard(store, pathOf(month));
    const all = new Set<string>();
    if (shard) for (const { subject } of shard.document) all.add(nameOf(subject.value));
    names.set(month, all);
    return all;
  };
  const result = new Map<string, Measurement[]>();
  for (const [month, group] of groups) {
    for (const sample of group) {
      let home = month;
      if (isImported(sample) && !startsAsleep(sample))
        for (const hours of [-ZONES_APART, ZONES_APART]) {
          const next = monthKey(new Date(sample.at.getTime() + hours * HOUR));
          if (next === month) continue;
          const name = nameOf(sample.iri);
          if (!(await known(month)).has(name) && (await known(next)).has(name)) home = next;
        }
      const own = result.get(home);
      if (own) own.push(sample);
      else result.set(home, [sample]);
    }
  }
  return result;
}
/** Readings handled between two breaths of the page. */
const AT_ONCE = 200;
/**
 * How many readings a month can hold from files. Health reads a month's document whole and never
 * one over 16 MiB, so a month with more could not be opened again.
 */
export const MOST_IN_A_MONTH = 10_000;
const isPair = (upper: Measurement, lower: Measurement | undefined) =>
  upper.kind === "systolic" && lower?.iri === upper.iri.replace(/-systolic$/, "-diastolic");
/** What became of one month's readings from a file. */
export interface SavedMonth {
  added: Measurement[];
  /** A day's total that grew in the same file, such as steps exported before the day was over. */
  updated: ReadingChange[];
  known: Measurement[];
  /** A day's total that stays as it is: this one is lower, or from another file. */
  standing: Measurement[];
  leftOut: Measurement[];
  /** Readings there was no room for. */
  tooMany: Measurement[];
}
export const nothingSaved = (): SavedMonth => ({
  added: [],
  updated: [],
  known: [],
  standing: [],
  leftOut: [],
  tooMany: [],
});
/**
 * Saves readings from a file, each at the address the file always gives it. One that is there
 * already is not saved again, and one the person deleted, corrected or moved stays as they left
 * it. A month with nothing new is not written. `onTry` is told what is about to be saved: when the
 * answer is lost, that may be in the pod all the same.
 */
export async function saveImported(
  store: HealthStore,
  samples: readonly Measurement[],
  owner: string,
  onMonth: (saved: SavedMonth) => void,
  onTry: (saved: SavedMonth) => void = () => {},
): Promise<void> {
  await store.initialize();
  // Once is enough for all the months.
  const ready: HealthStore = { ...store, initialize: async () => {} };
  for (const [key, group] of await byKnownMonth(ready, samples)) {
    const path = pathOf(key);
    let saved = nothingSaved();
    await changeShard(ready, path, async (document) => {
      // Afresh for each attempt: another device may have written the month meanwhile.
      saved = nothingSaved();
      let room = MOST_IN_A_MONTH - [...document.observations].length;
      for (const [index, sample] of group.entries()) {
        if (index % AT_ONCE === AT_ONCE - 1) await pause();
        const iri = `${store.base}${path}#${nameOf(sample.iri)}`;
        const reading = { ...sample, iri };
        const there = storedReading(document, reading);
        // Something there that isn't one of our readings is a mark that it was deleted, or what
        // another app made of it.
        const theirs = there ? isEdited(there) : mentions(document, iri);
        // Half a blood pressure reading is none, so a month without room for both is full.
        if (room === 1 && isPair(sample, group[index + 1])) room = 0;
        if (theirs) saved.leftOut.push(reading);
        else if (!there && room <= 0) saved.tooMany.push(reading);
        else if (!there) {
          room--;
          addMeasurement(document, reading);
          document.observation(iri).patient = owner;
          saved.added.push(reading);
        } else if (there.value === reading.value) saved.known.push(reading);
        // Another file may count another device, so neither its lower nor its higher total is better.
        else if (there.source !== reading.source || there.value > reading.value)
          saved.standing.push(reading);
        else {
          const at = monthKey(reading.at) === key ? reading.at : there.at;
          const to = { ...there, value: reading.value, at };
          editReading(document, to);
          saved.updated.push({ from: there, to });
        }
      }
      onTry(saved);
      return saved.added.length + saved.updated.length > 0;
    });
    onMonth(saved);
    await pause();
  }
}
/** Bounded batches; unknown RDF and existing samples survive every conditional write. */
export async function writeSamples(
  store: HealthStore,
  samples: readonly Measurement[],
  owner: string,
  onShard: (count: number) => void,
) {
  await store.initialize();
  for (const [key, group] of byMonth(samples)) {
    const path = `observations/${key}.ttl`;
    const existing = await readShard(store, path);
    const document = existing?.document ?? emptyHealthDocument();
    let condition: Precondition = { create: true };
    if (existing) {
      if (!existing.etag) throw new TypeError("A strong ETag is required");
      condition = { etag: existing.etag };
    }
    for (const sample of group) {
      const iri = `${store.base}${path}#${sample.iri.split("#").at(-1)}`;
      addMeasurement(document, { ...sample, iri });
      document.observation(iri).patient = owner;
    }
    await store.write(path, document, condition);
    onShard(group.length);
  }
}
export async function importHealth(
  store: HealthStore,
  owner: string,
  chunks: AsyncIterable<string>,
  options: {
    preview: boolean;
    /** Whether to save the workouts as well as the readings, which is what happens by default. */
    workouts?: boolean;
    fingerprint: (sourceRecord: string) => Promise<string>;
    onProgress?: (progress: ImportProgress) => void;
  },
) {
  const progress: ImportProgress = {
    samplesRead: 0,
    samplesWritten: 0,
    samplesKnown: 0,
    samplesLeftOut: 0,
    samplesTooMany: 0,
    shardsWritten: 0,
    counts: {},
    start: null,
    end: null,
    workouts: {
      read: 0,
      unreadable: 0,
      start: null,
      end: null,
      written: 0,
      known: 0,
      leftOut: 0,
      tooMany: 0,
      saved: [],
    },
  };
  // Unlike the readings these are kept until the end: they are few, and a year is written once.
  const workouts = new Map<string, AppleWorkout>();
  const count = progress.workouts;
  const onWorkout = (workout: AppleWorkout | undefined) => {
    if (!workout) {
      count.unreadable++;
      return;
    }
    // A file that says the same thing twice has one workout.
    workouts.set(workout.identity, workout);
    count.read = workouts.size;
    const at = workout.start.toISOString();
    if (count.start === null || at < count.start) count.start = at;
    if (count.end === null || at > count.end) count.end = at;
  };
  const saveWorkouts = async () => {
    let trying: readonly WorkoutSummary[] = [];
    try {
      await saveAppleWorkouts(
        store,
        owner,
        [...workouts.values()],
        options.fingerprint,
        ({ added, known, leftOut, tooMany }) => {
          count.saved = [...count.saved, ...added];
          count.written = count.saved.length;
          count.known += known;
          count.leftOut += leftOut;
          count.tooMany += tooMany;
          trying = [];
          report();
        },
        (added) => {
          trying = added;
        },
      );
    } catch (error) {
      count.saved = [...count.saved, ...trying];
      throw error;
    }
  };
  let batch: Measurement[] = [];
  const current = (): ImportProgress => ({
    ...progress,
    counts: { ...progress.counts },
    workouts: { ...count },
  });
  const report = () => options.onProgress?.(current());
  const flush = async () => {
    await saveImported(
      store,
      batch,
      owner,
      ({ added, updated, known, standing, leftOut, tooMany }) => {
        const written = added.length + updated.length;
        progress.samplesWritten += written;
        progress.samplesKnown += known.length + standing.length;
        progress.samplesLeftOut += leftOut.length;
        progress.samplesTooMany += tooMany.length;
        if (written) progress.shardsWritten++;
        report();
      },
    );
    batch = [];
  };
  try {
    for await (const sample of importAppleHealth(
      chunks,
      // Neither the order of the export nor the day it was made is source identity. All other
      // attributes (including end/creation time and device) distinguish readings
      // with equal values. The temporary identity is never persisted as RDF.
      (_index, attributes) =>
        `${store.base}observations/import#${encodeURIComponent(appleIdentity(attributes))}`,
      onWorkout,
    )) {
      progress.samplesRead++;
      progress.counts[sample.kind] = (progress.counts[sample.kind] ?? 0) + 1;
      const date = sample.at.toISOString();
      if (progress.start === null || date < progress.start) progress.start = date;
      if (progress.end === null || date > progress.end) progress.end = date;
      if (!options.preview) {
        const identity = sample.iri.slice(sample.iri.indexOf("#") + 1);
        batch.push({
          ...sample,
          iri: `${store.base}observations/import#apple-${await options.fingerprint(identity)}`,
        });
        if (batch.length === 250) await flush();
      }
      report();
    }
    if (batch.length) await flush();
    if (!options.preview && options.workouts !== false) await saveWorkouts();
    return progress;
  } catch (error) {
    throw new PartialImportError(current(), error);
  }
}
