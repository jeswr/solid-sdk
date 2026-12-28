// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useRef, useState } from "react";
import { type HealthStore, isImported } from "../lib/data/metrics";
import {
  type DeletedReadings,
  deleteReadings,
  editReadings,
  type ReadingChange,
  ReadingChangedError,
  type ReadingCopies,
  restoreReadings,
} from "../lib/data/readings";
import type { Measurement } from "../lib/model";

/** A change shown before the pod has it: these readings are gone, and these stand in for them. */
export interface ReadingEdit {
  generation: number;
  hidden: ReadonlySet<string>;
  shown: readonly Measurement[];
}
export interface ReadingActions {
  readingEdits: readonly ReadingEdit[];
  /** The newest change that a read starting now is sure to include. */
  readingReadGeneration(): number;
  editReading(changes: readonly ReadingChange[], copies: ReadingCopies): Promise<void>;
  /** Deletes at once, with an Undo. `name` is what the message calls the reading. */
  removeReading(readings: readonly Measurement[], name: string): Promise<void>;
}
/** Applies the changes to what was read, oldest first. */
export function showEdits(
  entries: Map<string, Measurement>,
  edits: readonly ReadingEdit[],
  belongs: (entry: Measurement) => boolean,
) {
  for (const { hidden, shown } of edits) {
    for (const iri of hidden) entries.delete(iri);
    for (const entry of shown) if (belongs(entry)) entries.set(entry.iri, entry);
  }
}
const NOTHING: ReadonlySet<string> = new Set();
export function useReadingEdits(
  store: HealthStore,
  mutate: <T>(write: () => Promise<T>, message?: string, inline?: boolean) => Promise<T>,
  /** Drops readings from those just added, which would otherwise outlive this change. */
  forget: (iris: ReadonlySet<string>) => void,
): ReadingActions {
  const [readingEdits, setEdits] = useState<readonly ReadingEdit[]>([]);
  const latest = useRef(0);
  const completed = useRef(0);
  const readingReadGeneration = useCallback(() => completed.current, []);
  const apply = useCallback(
    async (
      hidden: ReadonlySet<string>,
      shown: readonly Measurement[],
      write: () => Promise<void>,
      message?: string,
    ) => {
      const edit: ReadingEdit = { generation: ++latest.current, hidden, shown };
      setEdits((current) => [...current, edit]);
      try {
        await mutate(
          async () => {
            await write();
            completed.current = edit.generation;
          },
          message,
          shown.length > 0 && hidden.size > 0,
        );
        forget(hidden);
      } catch (error) {
        setEdits((current) => current.filter((entry) => entry !== edit));
        throw error;
      }
    },
    [mutate, forget],
  );
  const editReading = useCallback(
    (changes: readonly ReadingChange[], copies: ReadingCopies) =>
      apply(
        new Set(changes.map(({ from }) => from.iri)),
        changes.map(({ to }) => to),
        () => editReadings(store, changes, copies),
        "Measurement saved",
      ),
    [store, apply],
  );
  const removeReading = useCallback(
    async (readings: readonly Measurement[], name: string) => {
      let deleted: DeletedReadings[] = [];
      try {
        await apply(new Set(readings.map(({ iri }) => iri)), [], async () => {
          deleted = await deleteReadings(store, readings);
        });
      } catch {
        // The reading is back in the list, and Health's own message says why.
        return;
      }
      const bringBack = async () => {
        try {
          await apply(
            NOTHING,
            deleted.flatMap((entry) => entry.readings),
            () => restoreReadings(store, deleted),
          );
        } catch (error) {
          // Undoing twice is safe, and this may be the only way left to get the reading back.
          if (!(error instanceof ReadingChangedError))
            toast.message("Undo didn't finish", {
              duration: 60_000,
              action: { label: "Try again", onClick: () => void bringBack() },
            });
        }
      };
      toast.success(`Deleted “${name}”`, {
        duration: 8000,
        ...(readings.some(isImported)
          ? { description: "Importing the same file again won't bring it back." }
          : {}),
        // Nothing to bring back when it was already gone.
        ...(deleted.length ? { action: { label: "Undo", onClick: () => void bringBack() } } : {}),
      });
    },
    [store, apply],
  );
  return { readingEdits, readingReadGeneration, editReading, removeReading };
}
