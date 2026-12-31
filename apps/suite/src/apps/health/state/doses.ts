// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LogConflict, type PendingDose, pendingDose, writeEntry } from "../lib/browser/pending";
import {
  type DoseOutcome,
  type DoseRecord,
  doseIri,
  otherAmount,
  regimenOf,
  removeDose,
  sameAnswer,
} from "../lib/data/doses";
import { loadDosesFor } from "../lib/data/opening";
import type { ClinicalRecord } from "../lib/data/records";
import { diaryDay } from "../lib/diary-time";
import { unreachable } from "./device-log";
import { useHealth, useHealthResource, type useRecords } from "./health-context";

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
export function useDoses(medicines: ReturnType<typeof useRecords>) {
  const { store, session, clock, mutate, opening, device, invalidate } = useHealth();
  const { entries, offline, keep, prepareUndo, sentDoses, failures } = device;
  const copies = useMemo(() => {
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
    async () => ({
      sentDoses,
      records: await opening.take("doses", () => loadDosesFor(store, day)),
    }),
    [store, day, opening, sentDoses],
  );
  const snapshotKey = useMemo(() => ({ store, day }), [store, day]);
  const state = useHealthResource(loader, never, snapshotKey);
  const stale = Boolean(
    ("data" in state && state.stale) || ("data" in medicines && medicines.stale),
  );
  useEffect(() => {
    if (!stale) return;
    window.addEventListener("online", invalidate);
    return () => window.removeEventListener("online", invalidate);
  }, [stale, invalidate]);
  const [edits, setEdits] = useState<Edit[]>([]);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  const prescriptions = useMemo(
    () =>
      new Map(
        "data" in medicines ? medicines.data.map((record) => [record.iri, record] as const) : [],
      ),
    [medicines],
  );
  const review = useMemo(
    () =>
      (loaded?.records ?? []).filter((dose) => {
        const record = prescriptions.get(dose.statement);
        return record && otherAmount(record, dose);
      }),
    [loaded, prescriptions],
  );
  // A lost reply or a failed storage removal can leave a local copy of an
  // answer that is already on the pod. Its Undo must reach the pod too.
  const local = useMemo(() => {
    if (!copies.size) return copies;
    const waiting = new Map(copies);
    // Only credit the prescription that was open when the person logged this dose.
    // Keep every copy in the review queue, including conflicts found before a refresh.
    for (const [iri, { entry }] of waiting)
      if (
        entry.undo ||
        !entry.etag ||
        prescriptions.get(entry.statement)?.etag !== entry.etag ||
        failures.get(entry.id) instanceof LogConflict
      )
        waiting.delete(iri);
    if (!loaded) return waiting;
    for (const dose of loaded.records) waiting.delete(dose.iri);
    if (sentDoses !== loaded.sentDoses)
      for (const entry of sentDoses) waiting.delete(pendingDose(store, entry).iri);
    return waiting;
  }, [copies, loaded, sentDoses, prescriptions, store, failures]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read retires finished edits
  useEffect(() => {
    setEdits((current) =>
      current.some((edit) => edit.done) ? current.filter((edit) => !edit.done) : current,
    );
  }, [loaded]);
  const doses = useMemo(() => {
    if (!loaded) return null;
    const byKey = new Map(loaded.records.map((dose) => [keyOf(dose), dose]));
    // After reconnecting, the device copy goes away before the next read
    // finishes. Keep the confirmed dose visible until that read catches up.
    if (sentDoses !== loaded.sentDoses)
      for (const entry of sentDoses) {
        if (prescriptions.get(entry.statement)?.etag !== entry.etag) continue;
        const dose = pendingDose(store, entry);
        byKey.set(keyOf(dose), dose);
      }
    // A more recent choice on another device takes precedence. The unsent copy can still
    // be reviewed without making it look like the stored outcome.
    for (const { dose } of local.values())
      if (!byKey.has(keyOf(dose))) byKey.set(keyOf(dose), dose);
    for (const { key, dose } of edits)
      if (dose) byKey.set(key, dose);
      else byKey.delete(key);
    return [...byKey.values()];
  }, [loaded, prescriptions, edits, local, store, sentDoses]);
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
        regimen: regimenOf(record),
        outcome,
        scheduledAt,
        at,
      };
      const entry: PendingDose = {
        id: input.id,
        statement: record.iri,
        outcome,
        type: "dose",
        name: record.name,
        etag: record.etag,
        at: at.toISOString(),
        scheduledAt: scheduledAt?.toISOString() ?? null,
      };
      if (offline) return keep(entry);
      const dose = { ...input, iri: doseIri(store, input) };
      return apply(keyOf(dose), dose, () => writeEntry(store, session.webId, entry, {})).catch(
        (error: unknown) => {
          if (unreachable(error)) return keep({ ...entry, unconfirmed: true });
          throw error;
        },
      );
    },
    [store, session, apply, offline, keep],
  );
  const undo = useCallback(
    async (dose: DoseRecord) => {
      const pending = copies.get(dose.iri);
      if (pending && sameAnswer(pending.dose, dose)) {
        // The queue lock still checks for an upload in another tab. A refused
        // send or a lost reply may already have left a copy on the pod.
        const here =
          offline &&
          local.has(dose.iri) &&
          !failures.has(pending.entry.id) &&
          !pending.entry.unconfirmed;
        if (here) {
          try {
            await prepareUndo(pending.entry, true)();
            return;
          } catch (error) {
            toast.error("Couldn't undo this dose. Check the copy on this device and try again.");
            throw error;
          }
        }
        return apply(keyOf(dose), null, prepareUndo(pending.entry, false));
      }
      return apply(keyOf(dose), null, () => removeDose(store, dose));
    },
    [store, apply, copies, local, prepareUndo, offline, failures],
  );
  return { status: state.status, doses, review, log, undo, local, stale };
}
