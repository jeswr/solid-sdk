// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { HealthStore } from "../lib/data/metrics";
import { loadUnits, saveUnits } from "../lib/data/unit-settings";
import { chosenUnits, setChosenUnits, subscribeUnits, type Units } from "../lib/display-units";

/** Renders the component again when another unit is chosen. */
export function useUnitRefresh(): void {
  useSyncExternalStore(subscribeUnits, chosenUnits, chosenUnits);
}
/** Shows readings in the units that this storage's owner chose, also when they change elsewhere. */
export function useStoredUnits(store: HealthStore, ready: boolean, revision: number): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision says that something changed
  useEffect(() => {
    if (!ready) return;
    let live = true;
    // Without them readings are still right, in the units of the reader's language.
    void loadUnits(store).then(
      (units) => live && setChosenUnits(units),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [store, ready, revision]);
  // The next account has its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each store
  useEffect(() => () => setChosenUnits(), [store]);
}
export function useSaveUnits(
  store: HealthStore,
  mutate: <T>(write: () => Promise<T>, message?: string) => Promise<T>,
) {
  return useCallback(
    async (units: Partial<Units>) => {
      await mutate(() => saveUnits(store, units), "Units saved");
      setChosenUnits(units);
    },
    [store, mutate],
  );
}
