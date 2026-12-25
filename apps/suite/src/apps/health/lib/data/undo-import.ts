// AUTHORED-BY Claude Opus 5.6
import {
  editReading,
  type Measurement,
  mentions,
  sameReading,
  storedReading,
  withoutReadings,
} from "../model";
import { pause } from "../pause";
import { changeShard, type HealthStore } from "./metrics";
import type { ReadingChange } from "./readings";

/** What an import saved, which is all that Undo needs. */
export interface FinishedImport {
  /** Some may never have arrived, when the answer to a write was lost. */
  readonly added: readonly Measurement[];
  readonly updated: readonly ReadingChange[];
}
/** Readings handled between two breaths of the page. */
const AT_ONCE = 200;
/**
 * Takes back one import: only what it saved, and of that only what is still as it saved it.
 * Nothing is remembered as deleted, so the same file can be imported again, with other units for
 * instance. A second try after a failure does the rest, and one that is already gone or back as it
 * was needs nothing. Returns the readings it left alone: those that were corrected, moved or
 * deleted since.
 */
export async function undoImport(
  store: HealthStore,
  { added, updated }: FinishedImport,
): Promise<Measurement[]> {
  const months = new Map<string, ReadingChange[]>();
  for (const change of [...added.map((to) => ({ from: to, to })), ...updated]) {
    const path = change.to.iri.split("#")[0] as string;
    const group = months.get(path);
    if (group) group.push(change);
    else months.set(path, [change]);
  }
  const kept: Measurement[] = [];
  for (const [path, changes] of months) {
    let left: Measurement[] = [];
    await changeShard(store, path, async (document) => {
      left = [];
      let changed = false;
      const taken: string[] = [];
      for (const [index, { from, to }] of changes.entries()) {
        if (index % AT_ONCE === AT_ONCE - 1) await pause();
        const there = storedReading(document, to);
        // One the person deleted or moved leaves a mark, unlike one an earlier try took back.
        if (!there && !mentions(document, to.iri)) continue;
        if (there && from !== to && sameReading(there, from)) continue;
        if (!there || !sameReading(there, to)) {
          left.push(to);
          continue;
        }
        if (from === to) taken.push(to.iri);
        else editReading(document, from);
        changed = true;
      }
      return taken.length ? withoutReadings(document, taken) : changed;
    });
    kept.push(...left);
    await pause();
  }
  return kept;
}
