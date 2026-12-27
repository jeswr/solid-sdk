// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  addMeasurement,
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
/** A retry of a manual entry can confirm the same values, never edit an existing entry. */
export async function addReadings(
  store: HealthStore,
  readings: readonly Measurement[],
  owner: string,
) {
  for (const [path, group] of byDocument(readings, ({ iri }) => iri))
    await changeShard(store, path, async (document) => {
      const states = group.map((reading) => compareReading(document, reading));
      if (states.every((state) => state === "same")) {
        await store.confirm(path, undefined);
        return false;
      }
      // A pair is written in one go. A missing half is also an external change.
      if (states.some((state) => state !== "gone")) throw new ReadingChangedError();
      for (const reading of group) {
        addMeasurement(document, reading);
        document.observation(reading.iri).patient = owner;
      }
      return true;
    });
}
/** Takes out the readings that are still as expected; one already gone needs nothing. */
async function takeOut(
  store: HealthStore,
  readings: readonly Measurement[],
  checkDestination?: () => Promise<void>,
): Promise<DeletedReadings[]> {
  const removed: DeletedReadings[] = [];
  for (const [path, group] of byDocument(readings, ({ iri }) => iri)) {
    let taken = emptyHealthDocument();
    let present: Measurement[] = [];
    await changeShard(store, path, async (document) => {
      const states = group.map((reading) => compareReading(document, reading));
      if (states.includes("changed")) throw new ReadingChangedError();
      await checkDestination?.();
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
/** If an answer is lost, either the attempted or the last confirmed value may be there. */
export type ReadingCopies = Map<
  string,
  { attempted: Measurement; previous: Measurement | undefined }
>;
async function findCopies(store: HealthStore, copies: ReadingCopies) {
  const found = new Map<string, Measurement>();
  for (const [path, group] of byDocument(copies.values(), ({ attempted }) => attempted.iri)) {
    const shard = await readShard(store, path);
    if (!shard) continue;
    for (const { attempted, previous } of group) {
      const state = compareReading(shard.document, attempted);
      if (state === "gone") continue;
      if (state === "same") found.set(attempted.iri, attempted);
      else if (previous && compareReading(shard.document, previous) === "same")
        found.set(attempted.iri, previous);
      else throw new ReadingChangedError();
    }
  }
  return found;
}
/** Check both halves again before removing the originals, even on a conditional retry. */
async function checkDestination(store: HealthStore, moves: ReadingChange[]) {
  for (const [path, group] of byDocument(moves, ({ to }) => to.iri)) {
    const shard = await readShard(store, path);
    if (!shard || group.some(({ to }) => compareReading(shard.document, to) !== "same"))
      throw new ReadingChangedError();
  }
}
/**
 * Saves changed readings, both halves of a blood pressure reading in one write. A reading that
 * moves to another month is saved there first and only then removed from where it was, so it is
 * never lost. Pass the same map on a retry. Only an exact copy we wrote can be replaced or removed.
 */
export async function editReadings(
  store: HealthStore,
  changes: readonly ReadingChange[],
  copies: ReadingCopies = new Map(),
): Promise<void> {
  const moves = changes.filter(({ from, to }) => from.iri !== to.iri);
  const saved = new Set(changes.map(({ to }) => to.iri));
  const verified = await findCopies(store, copies);
  const obsolete = [...verified.values()].filter(({ iri }) => !saved.has(iri));
  const originals = new Map<string, HealthDocument>();
  // An original that changed meanwhile stands, so what was copied from it goes.
  const withdraw = async () => {
    await takeOut(store, [...verified.values()]);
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
  for (const [path, group] of byDocument(changes, ({ to }) => to.iri)) {
    const written: Measurement[] = [];
    await changeShard(store, path, async (document) => {
      // A refused PUT retries this callback with a fresh document. It gave us no claim on it.
      written.length = 0;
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
          const previous = verified.get(to.iri);
          if (
            !original ||
            (there === "changed" && (!previous || compareReading(document, previous) !== "same"))
          )
            throw new ReadingChangedError();
          takeReading(document, to.iri, emptyHealthDocument());
          placeReading(document, original, from.iri, to.iri);
          written.push(to);
        }
        editReading(document, to);
        changed = true;
      }
      if (!changed) await store.confirm(path, undefined);
      return changed;
    }).finally(() => {
      for (const attempted of written)
        copies.set(attempted.iri, { attempted, previous: verified.get(attempted.iri) });
    });
    for (const reading of written) verified.set(reading.iri, reading);
  }
  try {
    await takeOut(
      store,
      moves.map(({ from }) => from),
      () => checkDestination(store, moves),
    );
  } catch (error) {
    if (error instanceof ReadingChangedError) await withdraw();
    throw error;
  }
  await takeOut(store, obsolete);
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
