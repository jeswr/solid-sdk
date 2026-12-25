// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type PendingDose, pendingDose } from "../lib/browser/pending";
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
import { unreachable } from "./device-log";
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
  const { store, session, clock, mutate, opening, device } = useHealth();
  const { entries, offline, keep, discard } = device;
  const local = useMemo(() => {
    const pending = new Map<string, { dose: DoseRecord; entry: PendingDose }>();
    for (const entry of entries)
      if (entry.type === "dose") {
        const dose = pendingDose(store, entry);
        pending.set(dose.iri, { dose, entry });
      }
    return pending;
  }, [entries, store]);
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
    // A more recent choice on another device takes precedence. The unsent copy can still
    // be reviewed without making it look like the stored outcome.
    for (const { dose } of local.values())
      if (!byKey.has(keyOf(dose))) byKey.set(keyOf(dose), dose);
    for (const { key, dose } of edits)
      if (dose) byKey.set(key, dose);
      else byKey.delete(key);
    return [...byKey.values()];
  }, [loaded, edits, local]);
  const apply = useCallback(
    async (key: string, dose: DoseRecord | null, write: () => Promise<unknown>) => {
      const edit: Edit = { key, dose, done: false };
      setEdits((current) => [...current.filter((entry) => entry.key !== key), edit]);
      try {
        await mutate(write, undefined, dose ? unreachable : false);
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
      const wait = () =>
        keep({
          ...input,
          type: "dose",
          name: record.name,
          etag: record.etag,
          at: at.toISOString(),
          scheduledAt: scheduledAt?.toISOString() ?? null,
        });
      if (offline) return wait();
      const dose = { ...input, iri: doseIri(store, input) };
      return apply(keyOf(dose), dose, async () =>
        logDoses(store, session.webId, [
          { ...input, medication: await medicationOf(store, record) },
        ]),
      ).catch((error: unknown) => {
        if (unreachable(error)) return wait();
        throw error;
      });
    },
    [store, session, apply, offline, keep],
  );
  const undo = useCallback(
    async (dose: DoseRecord) => {
      const pending = local.get(dose.iri);
      if (pending) return discard(pending.entry);
      return apply(keyOf(dose), null, async () => {
        // The dose may have been saved under another address than the one first shown.
        const at = dose.scheduledAt ?? dose.at;
        const stored = await loadDoses(store, { start: at, end: new Date(at.getTime() + 1) });
        const match = stored.find((entry) => keyOf(entry) === keyOf(dose));
        if (match) await removeDose(store, match);
      });
    },
    [store, apply, local, discard],
  );
  return { status: state.status, doses, log, undo, local };
}
