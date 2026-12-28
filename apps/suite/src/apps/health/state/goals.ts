// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createGoalStore, type Goals, type StoredGoals } from "../lib/data/goals";
import { useHealth, useHealthResource } from "./health-context";

const never = () => false;
const NONE: Goals = {};
export function useGoals(enabled = true) {
  const { store, mutate, opening } = useHealth();
  const goalStore = useMemo(() => createGoalStore(store), [store]);
  const loader = useCallback(
    () =>
      enabled
        ? opening.take("goals", goalStore.load)
        : Promise.resolve({ goals: NONE, version: null }),
    [opening, goalStore, enabled],
  );
  const state = useHealthResource(loader, never);
  const [saved, setSaved] = useState<Goals | null>(null);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read replaces what was just saved
  useEffect(() => setSaved(null), [loaded]);
  const save = useCallback(
    async (goals: Goals, version: StoredGoals["version"]) => {
      setSaved(await mutate(() => goalStore.save(goals, version), "Goals saved", true));
    },
    [goalStore, mutate],
  );
  return {
    goals: saved ?? loaded?.goals ?? NONE,
    /** What a form starts from; null until the stored version is known, as just after a save. */
    stored: saved ? null : loaded,
    load: goalStore.load,
    save,
  };
}
