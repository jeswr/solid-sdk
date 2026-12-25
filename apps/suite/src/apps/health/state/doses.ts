// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type DoseOutcome,
  type DoseRecord,
  doseIri,
  loadDoses,
  logDoses,
  medicationOf,
  removeDose,
} from "../lib/data/doses";
import { loadDosesFor } from "../lib/data/opening";
import type { ClinicalRecord } from "../lib/data/records";
import { diaryDay } from "../lib/diary-time";
import { useHealth, useHealthResource } from "./health-context";

interface Edit {
  key: string;
  dose: DoseRecord | null;
  /** The write finished, so the next read of the pod replaces this. */
  done: boolean;
}
const never = () => false;
/** One dose's identity: when it was due, or its own address when taken as needed. */
const keyOf = (dose: Pick<DoseRecord, "statement" | "scheduledAt" | "iri">) =>
  dose.scheduledAt ? `${dose.statement} ${dose.scheduledAt.getTime()}` : dose.iri;

/** The logged doses of the last two months, with a tap shown at once and undone if it fails. */
export function useDoses() {
  const { store, session, clock, mutate, opening } = useHealth();
  const day = diaryDay(clock);
  const loader = useCallback(
    () => opening.take("doses", () => loadDosesFor(store, day)),
    [store, day, opening],
  );
  const state = useHealthResource(loader, never);
  const [edits, setEdits] = useState<Edit[]>([]);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read retires finished edits
  useEffect(() => {
    setEdits((current) =>
      current.some((edit) => edit.done) ? current.filter((edit) => !edit.done) : current,
    );
  }, [loaded]);
  const doses = useMemo(() => {
    if (!loaded) return null;
    const byKey = new Map(loaded.map((dose) => [keyOf(dose), dose]));
    for (const { key, dose } of edits)
      if (dose) byKey.set(key, dose);
      else byKey.delete(key);
    return [...byKey.values()];
  }, [loaded, edits]);
  const apply = useCallback(
    async (key: string, dose: DoseRecord | null, write: () => Promise<unknown>) => {
      const edit: Edit = { key, dose, done: false };
      setEdits((current) => [...current.filter((entry) => entry.key !== key), edit]);
      try {
        await mutate(write);
        setEdits((current) =>
          current.map((entry) => (entry === edit ? { ...entry, done: true } : entry)),
        );
      } catch (error) {
        setEdits((current) => current.filter((entry) => entry !== edit));
        throw error;
      }
    },
    [mutate],
  );
  const log = useCallback(
    (
      record: ClinicalRecord,
      scheduledAt: Date | null,
      outcome: DoseOutcome,
      at: Date = new Date(),
    ) => {
      const input = {
        id: `dose-${crypto.randomUUID()}`,
        statement: record.iri,
        outcome,
        scheduledAt,
        at,
      };
      const dose = { ...input, iri: doseIri(store, input) };
      return apply(keyOf(dose), dose, async () =>
        logDoses(store, session.webId, [
          { ...input, medication: await medicationOf(store, record) },
        ]),
      );
    },
    [store, session, apply],
  );
  const undo = useCallback(
    (dose: DoseRecord) =>
      apply(keyOf(dose), null, async () => {
        // The dose may have been saved under another address than the one first shown.
        const at = dose.scheduledAt ?? dose.at;
        const stored = await loadDoses(store, { start: at, end: new Date(at.getTime() + 1) });
        const match = stored.find((entry) => keyOf(entry) === keyOf(dose));
        if (match) await removeDose(store, match);
      }),
    [store, apply],
  );
  return { status: state.status, doses, log, undo };
}
