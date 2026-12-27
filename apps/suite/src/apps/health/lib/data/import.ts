// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import type { AppleRoutes } from "../browser/apple-export";
import {
  type AppleWorkout,
  addMeasurement,
  appleIdentity,
  editReading,
  emptyHealthDocument,
  firstAppleIdentity,
  type HealthDocument,
  HealthIoError,
  importAppleHealth,
  type Measurement,
  type MetricKind,
  measurementOf,
  mentions,
  monthKey,
  type Precondition,
  type Range,
  storedReading,
} from "../model";
import { pause } from "../pause";
import {
  APPLE_NAME,
  type AppleReading,
  appleAddresses,
  type Given,
  sameValue,
} from "./apple-readings";
import type { RouteCounts } from "./apple-routes";
import { type SavedWorkout, saveAppleWorkouts, type WorkoutFill } from "./apple-workouts";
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
  /** Those by their kind. */
  tooManyOf: Partial<Record<MetricKind, number>>;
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
  /** Only confirmed changes can be undone. */
  saved: readonly SavedWorkout[];
  routes: RouteCounts;
  /** Confirmed updates and the fields they changed. */
  updated: number;
  filled: readonly WorkoutFill[];
}
export interface ImportResult extends ImportProgress {
  /** The workouts in the file. Given back to the import after a preview, they are saved first. */
  found: readonly AppleWorkout[];
  /** Whether it was cancelled. What was saved by then is counted as always. */
  cancelled: boolean;
}
const some = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
export class PartialImportError extends Error {
  constructor(
    readonly progress: ImportProgress,
    readonly cause: unknown,
  ) {
    const { samplesWritten, workouts } = progress;
    const saved = [
      ...(samplesWritten || !(workouts.written || workouts.updated)
        ? [some(samplesWritten, "measurement")]
        : []),
      ...(workouts.written ? [some(workouts.written, "workout")] : []),
      ...(workouts.updated ? [some(workouts.updated, "workout update")] : []),
    ].join(" and ");
    const denied = cause instanceof HealthIoError && cause.status === 403;
    const totals =
      samplesWritten || workouts.written || workouts.updated || (!denied && !workouts.read)
        ? `${saved} saved. `
        : "";
    const reason = denied
      ? "Your pod refused the change. Check your write access before trying again."
      : workouts.read
        ? "Health couldn't confirm the last save. Check your pod before trying again. Undo covers only confirmed workout changes."
        : "Check your pod before trying again. You can import the same file again without making duplicates.";
    super(`Import stopped. ${totals}${reason}`);
  }
}
type FromFile = Measurement | AppleReading;
function byMonth<T extends Measurement>(samples: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const sample of samples) {
    const key = monthKey(sample.at);
    const group = groups.get(key);
    if (group) group.push(sample);
    else groups.set(key, [sample]);
  }
  return groups;
}
const HOUR = 3_600_000;
const EVER: Range = { start: new Date(-8.64e15), end: new Date(8.64e15) };
/** From one end of the world's time zones to the other. */
const ZONES_APART = 26;
const pathOf = (month: string) => `observations/${month}.ttl`;
/** The name a file gives its reading, whichever month's document that is in. */
const nameOf = (iri: string) => iri.slice(iri.indexOf("#") + 1);
/**
 * The readings by the month they are kept in. A spreadsheet's times are the reader's own, so near
 * the end of a month the same row can fall in another one when the file is imported in another
 * time zone. A row that is known in the month next door stays there. Restore
 * can inspect the same boundary reads for matches with different addresses.
 */
export async function byKnownMonth<T extends FromFile>(
  store: HealthStore,
  samples: readonly T[],
  inspect?: (month: string, document: HealthDocument) => void,
): Promise<Map<string, T[]>> {
  const groups = byMonth(samples);
  const names = new Map<string, Set<string>>();
  const known = async (month: string) => {
    const found = names.get(month);
    if (found) return found;
    const shard = await readShard(store, pathOf(month));
    const all = new Set<string>();
    if (shard) {
      inspect?.(month, shard.document);
      for (const { subject } of shard.document) all.add(nameOf(subject.value));
    }
    names.set(month, all);
    return all;
  };
  const result = new Map<string, T[]>();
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
/**
 * How many a day of it can hold of what a sensor writes every few minutes, and in a workout every
 * few seconds. Without a limit they would leave no room for steps and sleep. By the day, a newer
 * export still adds the days that weren't over in the last one.
 */
export const MOST_A_DAY: Partial<Record<MetricKind, number>> = {
  heartRate: 80,
  glucose: 64,
  oxygen: 12,
};
/**
 * How many step counts a month can hold. With what the sensors can take, that leaves some 1,100
 * for sleep and the rest.
 */
export const MOST_STEPS = 4000;
const STEPS = "steps";
/** The kinds that have a share of the month, in the order they are saved. */
const LIMITED: readonly MetricKind[] = [STEPS, ...(Object.keys(MOST_A_DAY) as MetricKind[])];
/** What a reading takes its room from: the month's steps, or its kind's part of the day. */
const shareOf = ({ kind, at }: Pick<Measurement, "kind" | "at">) =>
  kind === STEPS ? STEPS : `${kind} ${at.toISOString().slice(0, 10)}`;
/** So many of the items as fit, taken from all along the list. */
const spread = <T>(items: readonly T[], most: number): T[] =>
  items.length <= most
    ? [...items]
    : items.filter(
        (_, index) =>
          Math.floor((index * most) / items.length) !==
          Math.floor(((index - 1) * most) / items.length),
      );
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
 * answer is lost, that may be in the pod all the same. `signal` stops it between two months, or
 * before the write of the one it is at: a write that has begun is waited for. `given` is for an
 * import in several batches: by month, the addresses that readings of earlier ones have.
 */
export async function saveImported(
  store: HealthStore,
  samples: readonly FromFile[],
  owner: string,
  onMonth: (saved: SavedMonth) => void,
  onTry: (saved: SavedMonth) => void = () => {},
  signal?: AbortSignal,
  given = new Map<string, Given>(),
): Promise<void> {
  await store.initialize();
  // Once is enough for all the months.
  const ready: HealthStore = { ...store, initialize: async () => {} };
  for (const [key, group] of await byKnownMonth(ready, samples)) {
    const path = pathOf(key);
    let saved = nothingSaved();
    let gave: Given = new Map();
    await changeShard(ready, path, async (document) => {
      // Afresh for each attempt: another device may have written the month meanwhile.
      saved = nothingSaved();
      let room = MOST_IN_A_MONTH - [...document.observations].length;
      const apple = await appleAddresses(
        document,
        `${store.base}${path}`,
        group.filter((sample) => "firstName" in sample),
        given.get(path),
      );
      gave = apple.given;
      let handled = 0;
      const breathe = async () => {
        if (++handled % AT_ONCE) return;
        await pause();
        signal?.throwIfAborted();
      };
      const addressOf = (sample: FromFile) =>
        apple.addresses.get(sample) ?? `${store.base}${path}#${nameOf(sample.iri)}`;
      const save = (sample: FromFile, fits: boolean) => {
        const place = apple.addresses.get(sample);
        const iri = addressOf(sample);
        const { firstName: _, ...said } = { firstName: "", ...sample };
        const reading: Measurement = { ...said, iri };
        const there = storedReading(document, reading);
        // Something there that isn't one of our readings is a mark that it was deleted, or what
        // another app made of it.
        const theirs = there ? isEdited(there) : mentions(document, iri);
        if (theirs) saved.leftOut.push(reading);
        else if (!there && !fits) saved.tooMany.push(reading);
        else if (!there) {
          room--;
          addMeasurement(document, reading);
          document.observation(iri).patient = owner;
          saved.added.push(reading);
        } else if (place ? sameValue(there, reading) : there.value === reading.value)
          saved.known.push(reading);
        // Another file may count another device, so neither its lower nor its higher total is better.
        // A reading from Apple Health is no total that grows: another app gave it this value.
        else if (place || there.source !== reading.source || there.value > reading.value)
          saved.standing.push(reading);
        else {
          const at = monthKey(reading.at) === key ? reading.at : there.at;
          const to = { ...there, value: reading.value, at };
          editReading(document, to);
          saved.updated.push({ from: there, to });
        }
      };
      const others = group.filter(({ kind }) => !LIMITED.includes(kind));
      const limited = LIMITED.flatMap((kind) => group.filter((sample) => sample.kind === kind));
      // Counted by address first, so that each kind keeps to its own share whichever comes first
      // in the file, or in an earlier batch of it.
      const fresh = new Map<string, Measurement>();
      const shares = new Map<string, number>();
      const count = (reading: Pick<Measurement, "kind" | "at">) => {
        const share = shareOf(reading);
        shares.set(share, (shares.get(share) ?? 0) + 1);
      };
      const gone = new Map<string, Measurement>();
      for (const sample of limited) {
        await breathe();
        const iri = addressOf(sample);
        if (!mentions(document, iri)) fresh.set(iri, sample);
        // One that was deleted or moved keeps its place. Else the next import would fill that with
        // one of those there was no room for.
        else if (!storedReading(document, { iri, kind: sample.kind })) gone.set(iri, sample);
      }
      for (const sample of gone.values()) count(sample);
      if (fresh.size)
        for (const observation of document.observations) {
          await breathe();
          for (const kind of LIMITED) {
            const stored = measurementOf(document, observation, kind, EVER, () => {});
            if (stored) count(stored);
          }
        }
      const chosen = new Set<string>();
      const waiting = new Map<string, [string, Measurement][]>();
      for (const entry of fresh) {
        await breathe();
        const share = shareOf(entry[1]);
        const entries = waiting.get(share);
        if (entries) entries.push(entry);
        else waiting.set(share, [entry]);
      }
      for (const [share, entries] of waiting) {
        const [first] = entries as [[string, Measurement]];
        const most = MOST_A_DAY[first[1].kind] ?? MOST_STEPS;
        const inOrder = entries.sort(([, a], [, b]) => a.at.getTime() - b.at.getTime());
        const fits = Math.max(most - (shares.get(share) ?? 0), 0);
        // Steps are added up, so they stay whole for as long as there is room. The first heart
        // rates alone would leave the end of the day blank.
        const kept = share === STEPS ? inOrder.slice(0, fits) : spread(inOrder, fits);
        for (const [iri] of kept) chosen.add(iri);
      }
      for (const [index, sample] of others.entries()) {
        await breathe();
        // Half a blood pressure reading is none, so a month without room for both is full.
        if (room === 1 && isPair(sample, others[index + 1])) room = 0;
        save(sample, room > 0);
      }
      for (const sample of limited) {
        await breathe();
        save(sample, room > 0 && chosen.has(addressOf(sample)));
      }
      signal?.throwIfAborted();
      onTry(saved);
      return saved.added.length + saved.updated.length > 0;
    });
    given.set(path, gave);
    onMonth(saved);
    await pause();
    signal?.throwIfAborted();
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
/**
 * Readings held in memory before some are saved. A month's document is read, written and checked as
 * a whole, so readings that go into it together take far less time than a few at a time; an export
 * lists them by kind, and only then by date.
 */
const MOST_HELD = 50_000;
/** Readings between two reports of how far the file has been read. */
const REPORT_EVERY = 1000;
async function* until<T>(signal: AbortSignal | undefined, items: AsyncIterable<T>) {
  for await (const item of items) {
    signal?.throwIfAborted();
    yield item;
  }
}
export async function importHealth(
  store: HealthStore,
  owner: string,
  chunks: AsyncIterable<string>,
  options: {
    preview: boolean;
    /** Whether to save the readings, which is what happens by default. */
    measurements?: boolean;
    /** Whether to save the workouts, which is what happens by default. */
    workouts?: boolean;
    /** Present only with explicit permission to save the location tracks in this ZIP. */
    routes?: AppleRoutes;
    onRoutes?: (done: number) => void;
    /**
     * The workouts a preview found in this file. An export has them after all of its readings, so
     * only with these can they be saved first, and without reading the file when that is all.
     */
    found?: readonly AppleWorkout[];
    fingerprint: (sourceRecord: string) => Promise<string>;
    onProgress?: (progress: ImportProgress) => void;
    /** Cancels a preview or an import, which then returns what it had done. */
    signal?: AbortSignal;
    mostHeld?: number;
  },
): Promise<ImportResult> {
  const { found, signal, mostHeld = MOST_HELD } = options;
  const withReadings = options.measurements !== false;
  const withWorkouts = options.workouts !== false;
  const progress: ImportProgress = {
    samplesRead: 0,
    samplesWritten: 0,
    samplesKnown: 0,
    samplesLeftOut: 0,
    samplesTooMany: 0,
    tooManyOf: {},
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
      updated: 0,
      filled: [],
      routes: { linked: 0, known: 0, leftOut: 0 },
    },
  };
  // Unlike the readings these are all kept: they are few, and a year is written once.
  const workouts = new Map<string, AppleWorkout>();
  const count = progress.workouts;
  const onWorkout = (workout: AppleWorkout | undefined) => {
    if (!workout) {
      count.unreadable++;
      return;
    }
    // Copies share one address. A later copy can omit the earlier one's statistics
    // or track. Keep the first set of route references, as for a paused workout.
    const previous = workouts.get(workout.identity);
    workouts.set(
      workout.identity,
      previous
        ? {
            ...workout,
            calories: workout.calories ?? previous.calories,
            distance: workout.distance ?? previous.distance,
            routes: previous.routes.length ? previous.routes : workout.routes,
          }
        : workout,
    );
    count.read = workouts.size;
    const at = workout.start.toISOString();
    if (count.start === null || at < count.start) count.start = at;
    if (count.end === null || at > count.end) count.end = at;
  };
  const current = (): ImportProgress => ({
    ...progress,
    counts: { ...progress.counts },
    tooManyOf: { ...progress.tooManyOf },
    workouts: { ...count, routes: { ...count.routes } },
  });
  const result = (cancelled: boolean): ImportResult => ({
    ...current(),
    found: [...workouts.values()],
    cancelled,
  });
  const report = () => options.onProgress?.(current());
  const saveWorkouts = () =>
    saveAppleWorkouts(
      store,
      owner,
      [...workouts.values()],
      options.fingerprint,
      ({ added, filled, known, leftOut, tooMany, routes }) => {
        count.routes.linked += routes.linked;
        count.routes.known += routes.known;
        count.routes.leftOut += routes.leftOut;
        count.saved = [...count.saved, ...added];
        count.filled = [...count.filled, ...filled];
        count.updated += filled.length;
        count.written += added.length;
        count.known += known;
        count.leftOut += leftOut;
        count.tooMany += tooMany;
        report();
        signal?.throwIfAborted();
      },
      options.routes ? { files: options.routes, signal, onRoutes: options.onRoutes } : { signal },
    );
  const waiting = new Map<string, AppleReading[]>();
  let held = 0;
  const given = new Map<string, Given>();
  /** Saves the fullest months until no more than `most` readings wait for others of their month. */
  const saveReadings = async (most: number) => {
    const batch: AppleReading[][] = [];
    for (const [month, group] of [...waiting].sort(([, a], [, b]) => b.length - a.length)) {
      if (held <= most) break;
      waiting.delete(month);
      held -= group.length;
      batch.push(group);
    }
    await saveImported(
      store,
      batch.flat(),
      owner,
      ({ added, updated, known, standing, leftOut, tooMany }) => {
        const written = added.length + updated.length;
        progress.samplesWritten += written;
        progress.samplesKnown += known.length + standing.length;
        progress.samplesLeftOut += leftOut.length;
        progress.samplesTooMany += tooMany.length;
        for (const { kind } of tooMany)
          progress.tooManyOf[kind] = (progress.tooManyOf[kind] ?? 0) + 1;
        if (written) progress.shardsWritten++;
        report();
      },
      undefined,
      signal,
      given,
    );
  };
  const readFile = async () => {
    // What the file says of each reading that is on its way; none of it is saved.
    const said = new Map<string, Readonly<Record<string, string>>>();
    let last = Number.NaN;
    for await (const sample of importAppleHealth(
      until(signal, chunks),
      (index, attributes) => {
        const iri = `${store.base}observations/import#${index}`;
        said.set(iri, attributes);
        return iri;
      },
      found ? undefined : onWorkout,
    )) {
      const attributes = said.get(sample.iri) as Readonly<Record<string, string>>;
      said.delete(sample.iri);
      progress.samplesRead++;
      progress.counts[sample.kind] = (progress.counts[sample.kind] ?? 0) + 1;
      const date = sample.at.toISOString();
      if (progress.start === null || date < progress.start) progress.start = date;
      if (progress.end === null || date > progress.end) progress.end = date;
      if (!options.preview && withReadings) {
        const at = sample.at.getTime();
        // Readings of the same moment are saved together, or two alike would pass for one.
        if (held >= mostHeld && at !== last) await saveReadings(mostHeld / 2);
        last = at;
        const [name, firstName] = await Promise.all([
          options.fingerprint(appleIdentity(attributes)),
          options.fingerprint(firstAppleIdentity(attributes)),
        ]);
        const reading: AppleReading = {
          ...sample,
          iri: `${store.base}observations/import#${APPLE_NAME}${name}`,
          firstName: `apple-${firstName}`,
        };
        const month = monthKey(sample.at);
        const group = waiting.get(month);
        if (group) group.push(reading);
        else waiting.set(month, [reading]);
        held++;
      }
      if (progress.samplesRead % REPORT_EVERY === 0) report();
    }
    if (held) await saveReadings(0);
  };
  try {
    signal?.throwIfAborted();
    if (found && withWorkouts) {
      for (const workout of found) onWorkout(workout);
      await saveWorkouts();
    }
    if (withReadings || !found) await readFile();
    if (!found && !options.preview && withWorkouts) await saveWorkouts();
    return result(false);
  } catch (error) {
    if (signal?.aborted && error === signal.reason) return result(true);
    throw new PartialImportError(current(), error);
  }
}
