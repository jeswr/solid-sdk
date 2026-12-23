// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createGoalStore, type Goals } from "../lib/data/goals";
import { useHealth, useHealthResource } from "./health-context";

const never = () => false;
const NONE: Goals = {};
export function useGoals() {
  const { store, mutate } = useHealth();
  const goalStore = useMemo(() => createGoalStore(store), [store]);
  const state = useHealthResource(goalStore.read, never);
  const [saved, setSaved] = useState<Goals | null>(null);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read replaces what was just saved
  useEffect(() => setSaved(null), [loaded]);
  const save = useCallback(
    async (goals: Goals) => {
      setSaved(await mutate(() => goalStore.save(goals), "Goals saved"));
    },
    [goalStore, mutate],
  );
  return { goals: saved ?? loaded ?? NONE, ready: loaded !== null, save };
}
