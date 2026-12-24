// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import {
  addMeasurement,
  editReading,
  emptyHealthDocument,
  importAppleHealth,
  type Measurement,
  monthKey,
  type Precondition,
  storedReading,
} from "../model";
import { pause } from "../pause";
import { changeShard, type HealthStore, readShard } from "./metrics";
import { isEdited, type ReadingChange } from "./readings";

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
}
export class PartialImportError extends Error {
  constructor(
    readonly progress: ImportProgress,
    readonly cause: unknown,
  ) {
    super(
      `Import stopped. ${progress.samplesWritten} measurements saved. Saved measurements are kept. You can safely import the whole file again: nothing is saved twice.`,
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
/**
 * How many readings a month can hold from files. Health reads a month's document whole and never
 * one over 16 MiB, so a month with more could not be opened again.
 */
export const MOST_IN_A_MONTH = 10_000;
/** What became of one month's readings from a file. */
export interface SavedMonth {
  added: Measurement[];
  /** A day's total the file knows better by now, such as steps exported before the day was over. */
  updated: ReadingChange[];
  known: Measurement[];
  leftOut: Measurement[];
  /** Readings there was no room for. */
  tooMany: Measurement[];
}
const nothing = (): SavedMonth => ({ added: [], updated: [], known: [], leftOut: [], tooMany: [] });
/**
 * Saves readings from a file, each at the address the file always gives it. One that is there
 * already is not saved again, and one the person deleted, corrected or moved stays as they left
 * it. A month with nothing new is not written.
 */
export async function saveImported(
  store: HealthStore,
  samples: readonly Measurement[],
  owner: string,
  onMonth: (saved: SavedMonth) => void,
): Promise<void> {
  await store.initialize();
  // Once is enough for all the months.
  const ready: HealthStore = { ...store, initialize: async () => {} };
  for (const [key, group] of byMonth(samples)) {
    const path = `observations/${key}.ttl`;
    let saved = nothing();
    await changeShard(ready, path, (document) => {
      // Afresh for each attempt: another device may have written the month meanwhile.
      saved = nothing();
      let room = MOST_IN_A_MONTH - [...document.observations].length;
      for (const sample of group) {
        const iri = `${store.base}${path}#${sample.iri.split("#").at(-1)}`;
        const reading = { ...sample, iri };
        const there = storedReading(document, reading);
        // Something there that isn't one of our readings is a mark that it was deleted, or what
        // another app made of it.
        const theirs = there
          ? isEdited(there)
          : document.match(DataFactory.namedNode(iri)).size > 0;
        if (theirs) saved.leftOut.push(reading);
        else if (!there && room <= 0) saved.tooMany.push(reading);
        else if (!there) {
          room--;
          addMeasurement(document, reading);
          document.observation(iri).patient = owner;
          saved.added.push(reading);
        } else if (there.value === reading.value) saved.known.push(reading);
        else {
          const to = { ...there, value: reading.value, at: reading.at };
          editReading(document, to);
          saved.updated.push({ from: there, to });
        }
      }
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
  };
  let batch: Measurement[] = [];
  const report = () => options.onProgress?.({ ...progress, counts: { ...progress.counts } });
  const flush = async () => {
    await saveImported(store, batch, owner, ({ added, updated, known, leftOut, tooMany }) => {
      const written = added.length + updated.length;
      progress.samplesWritten += written;
      progress.samplesKnown += known.length;
      progress.samplesLeftOut += leftOut.length;
      progress.samplesTooMany += tooMany.length;
      if (written) progress.shardsWritten++;
      report();
    });
    batch = [];
  };
  try {
    for await (const sample of importAppleHealth(
      chunks,
      // Attribute order and export order are not source identity. Include all source
      // attributes (including end/creation time and device) to distinguish readings
      // with equal values. The temporary identity is never persisted as RDF.
      (_index, attributes) =>
        `${store.base}observations/import#${encodeURIComponent(JSON.stringify(Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b))))}`,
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
    return progress;
  } catch (error) {
    throw new PartialImportError({ ...progress, counts: { ...progress.counts } }, error);
  }
}
