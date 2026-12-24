// AUTHORED-BY Claude Opus 5.6
import {
  editReading,
  emptyHealthDocument,
  type Measurement,
  sameReading,
  storedReading,
  takeReading,
} from "../model";
import { pause } from "../pause";
import { changeShard, type HealthStore } from "./metrics";
import type { ReadingChange } from "./readings";

/** What an import saved, which is all that Undo needs. */
export interface FinishedImport {
  readonly added: readonly Measurement[];
  readonly updated: readonly ReadingChange[];
}
/**
 * Takes back one import: only what it saved, and of that only what is still as it saved it.
 * Nothing is remembered as deleted, so the same file can be imported again, with other units for
 * instance. A second try after a failure does the rest. Returns the readings it left alone:
 * those that were corrected, moved or deleted since.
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
    await changeShard(store, path, (document) => {
      left = [];
      let changed = false;
      for (const { from, to } of changes) {
        const there = storedReading(document, to);
        if (!there || !sameReading(there, to)) {
          left.push(to);
          continue;
        }
        if (from === to) takeReading(document, to.iri, emptyHealthDocument());
        else editReading(document, from);
        changed = true;
      }
      return changed;
    });
    kept.push(...left);
    await pause();
  }
  return kept;
}
