// AUTHORED-BY Claude Opus 5.6
import {
  clearDeleted,
  compareReading,
  editReading,
  emptyHealthDocument,
  type HealthDocument,
  type Measurement,
  markDeleted,
  monthKey,
  placeReading,
  putBack,
  takeReading,
} from "../model";
import {
  changeShard,
  editedSource,
  type HealthStore,
  isEdited,
  isImported,
  MANUAL,
  NO_TIME,
  readShard,
} from "./metrics";

/** The reading isn't what it was when it was opened. It counts as a conflict, like a failed If-Match. */
export class ReadingChangedError extends Error {
  readonly status = 412;
  constructor() {
    super("This reading changed elsewhere");
  }
}
export interface ReadingChange {
  from: Measurement;
  to: Measurement;
}
const documentOf = (iri: string) => iri.split("#")[0] as string;
/** Only a reading kept in one of Health's own monthly documents can be changed here. */
export function canChange(store: Pick<HealthStore, "base">, { iri }: Measurement): boolean {
  return (
    iri.startsWith(`${store.base}observations/`) &&
    /^\d{4}-\d{2}\.ttl#./.test(iri.slice(`${store.base}observations/`.length))
  );
}
/** Takes a reading out for good. One that came from a file leaves a mark, or that file would bring it back. */
function dropReading(document: HealthDocument, iri: string, taken: HealthDocument): void {
  takeReading(document, iri, taken);
  if (isImported({ iri })) markDeleted(document, iri);
}
/**
 * The readings an edit makes, both halves of a blood pressure reading together, so that they go
 * on naming the same source and stay a pair. An address stays the same unless the new time falls in another
 * month, whose document it then belongs to. Once a value or time is no longer what the device or
 * app recorded, the source says so.
 */
export function changesTo(
  store: Pick<HealthStore, "base">,
  edits: readonly (readonly [Measurement, Pick<Measurement, "value" | "at"> & { note: string }])[],
): ReadingChange[] {
  const altered = edits.some(
    ([from, next]) => next.value !== from.value || next.at.getTime() !== from.at.getTime(),
  );
  return edits.map(([from, next]) => changeTo(store, from, next, altered));
}
function changeTo(
  store: Pick<HealthStore, "base">,
  from: Measurement,
  next: Pick<Measurement, "value" | "at"> & { note: string },
  altered: boolean,
): ReadingChange {
  const month = monthKey(next.at);
  const own = [MANUAL, "Unknown"].includes(from.source) || isEdited(from);
  const { note: _, untimed, ...rest } = from;
  const moved = next.at.getTime() !== from.at.getTime();
  // Somebody gave a time, so the note that there was none goes.
  const note = moved && next.note === NO_TIME ? "" : next.note;
  return {
    from,
    to: {
      ...rest,
      iri:
        month === monthKey(from.at)
          ? from.iri
          : `${store.base}observations/${month}.ttl#${from.iri.slice(from.iri.indexOf("#") + 1)}`,
      value: next.value,
      at: next.at,
      source: altered && !own ? editedSource(from.source) : from.source,
      ...(note ? { note } : {}),
      ...(untimed && !moved ? { untimed } : {}),
    },
  };
}
function byDocument<T>(items: Iterable<T>, iriOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const path = documentOf(iriOf(item));
    groups.set(path, [...(groups.get(path) ?? []), item]);
  }
  return groups;
}
/** Takes out the readings that are still as expected; one already gone needs nothing. */
async function takeOut(
  store: HealthStore,
  readings: readonly Measurement[],
): Promise<DeletedReadings[]> {
  const removed: DeletedReadings[] = [];
  for (const [path, group] of byDocument(readings, ({ iri }) => iri)) {
    let taken = emptyHealthDocument();
    let present: Measurement[] = [];
    await changeShard(store, path, (document) => {
      const states = group.map((reading) => compareReading(document, reading));
      if (states.includes("changed")) throw new ReadingChangedError();
      const found = group.filter((_, index) => states[index] === "same");
      // An earlier attempt that took them landed, and only its answer was lost.
      if (!found.length) return false;
      present = found;
      taken = emptyHealthDocument();
      for (const { iri } of present) dropReading(document, iri, taken);
      return true;
    });
    if (present.length) removed.push({ path, readings: present, taken });
  }
  return removed;
}
/** Removes copies an unfinished move left behind, whatever they say now. */
async function dropCopies(store: HealthStore, iris: Iterable<string>): Promise<void> {
  for (const [path, group] of byDocument(iris, (iri) => iri))
    await changeShard(store, path, (document) => {
      const present = group.filter((iri) => document.observation(iri).types.size > 0);
      for (const iri of present) dropReading(document, iri, emptyHealthDocument());
      return present.length > 0;
    });
}
/**
 * Saves changed readings, both halves of a blood pressure reading in one write. A reading that
 * moves to another month is saved there first and only then removed from where it was, so it is
 * never lost. `copies` remembers what an attempt saved elsewhere: pass the same set again when
 * retrying, whatever the edit says by then, and nothing is left twice.
 */
export async function editReadings(
  store: HealthStore,
  changes: readonly ReadingChange[],
  copies: Set<string> = new Set(),
): Promise<void> {
  const moves = changes.filter(({ from, to }) => from.iri !== to.iri);
  const originals = new Map<string, HealthDocument>();
  // An original that changed meanwhile stands, so what was copied from it goes.
  const withdraw = async () => {
    await dropCopies(store, copies);
    copies.clear();
  };
  for (const { from } of moves) {
    const shard = await readShard(store, documentOf(from.iri));
    const state = shard ? compareReading(shard.document, from) : "gone";
    if (state === "changed") {
      await withdraw();
      throw new ReadingChangedError();
    }
    if (!shard || state === "gone") continue;
    const taken = emptyHealthDocument();
    takeReading(shard.document, from.iri, taken);
    originals.set(from.iri, taken);
  }
  for (const [path, group] of byDocument(changes, ({ to }) => to.iri))
    await changeShard(store, path, (document) => {
      let changed = false;
      for (const { from, to } of group) {
        const there = compareReading(document, to);
        // An earlier attempt got this far and only its answer was lost.
        if (there === "same") continue;
        if (from.iri === to.iri) {
          if (compareReading(document, from) !== "same") throw new ReadingChangedError();
        } else {
          const original = originals.get(from.iri);
          // Never over a reading that this edit didn't put there itself.
          if (!original || (there === "changed" && !copies.has(to.iri)))
            throw new ReadingChangedError();
          takeReading(document, to.iri, emptyHealthDocument());
          placeReading(document, original, from.iri, to.iri);
          copies.add(to.iri);
        }
        editReading(document, to);
        changed = true;
      }
      return changed;
    });
  try {
    await takeOut(
      store,
      moves.map(({ from }) => from),
    );
  } catch (error) {
    if (error instanceof ReadingChangedError) await withdraw();
    throw error;
  }
  const saved = new Set(changes.map(({ to }) => to.iri));
  await dropCopies(
    store,
    [...copies].filter((iri) => !saved.has(iri)),
  );
  copies.clear();
}
/** What was stored about readings that were deleted together, to put back as it was. */
export interface DeletedReadings {
  path: string;
  readings: Measurement[];
  taken: HealthDocument;
}
/** Deletes readings unless they changed since they were opened. Returns what it removed. */
export async function deleteReadings(
  store: HealthStore,
  readings: readonly Measurement[],
): Promise<DeletedReadings[]> {
  return takeOut(store, readings);
}
/** Puts deleted readings back exactly as they were stored, unless something took their place. */
export async function restoreReadings(
  store: HealthStore,
  deleted: readonly DeletedReadings[],
): Promise<void> {
  for (const { path, readings, taken } of deleted)
    await changeShard(store, path, (document) => {
      const states = readings.map((reading) => compareReading(document, reading));
      if (states.includes("changed")) throw new ReadingChangedError();
      if (!states.includes("gone")) return false;
      for (const { iri } of readings) clearDeleted(document, iri);
      putBack(document, taken, readings);
      return true;
    });
}
