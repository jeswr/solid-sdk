// AUTHORED-BY Claude Opus 5.6
/**
 * One collection on its way into the box. Its progress has its own subscribers, so that a tick
 * for every recipe redraws a progress bar and not the whole box.
 */
import type { RecipeRecord } from "@jeswr/solid-recipe";
import type { ImportItem } from "../lib/import-file";
import type { AddResult, NewRecipe } from "./import-recipes";
import type { RecipeState } from "./recipe-state";

export interface RunSnapshot {
  busy: boolean;
  /** How many were tried in this round, of how many. */
  done: number;
  total: number;
  added: readonly RecipeRecord[];
  failed: readonly { name: string; reason: string }[];
  /** How many were never tried, because the person or a lost pod stopped it. */
  left: number;
  withoutPhoto: readonly string[];
}
export interface ImportRun {
  subscribe(listener: () => void): () => void;
  getSnapshot(): RunSnapshot;
  /** Tries what failed or was left, again. Resolves when it has ended. */
  retry(): Promise<void>;
  /** Finishes the recipes it is in the middle of, and begins no more. */
  stop(): void;
  /** Takes back everything it added. Resolves to how many stayed. */
  undo(): Promise<number>;
  /** Settles when the first round has ended. */
  readonly ended: Promise<void>;
}

export function startImport(
  box: Pick<RecipeState, "addAll" | "removeAll">,
  items: readonly ImportItem[],
  shrink: (picture: Blob) => Promise<Blob>,
): ImportRun {
  const listeners = new Set<() => void>();
  // The same objects in every round: the box knows by them what an earlier try had done.
  const recipes: NewRecipe[] = items.map(({ data, picture }) => ({
    data,
    ...(picture && { picture: async () => shrink(await picture()) }),
  }));
  let results: AddResult[] = recipes.map(() => ({ status: "left" }));
  let controller = new AbortController();
  let snapshot: RunSnapshot;
  const update = (busy: boolean, done: number, total: number) => {
    const named = results.map((result, index) => ({
      result,
      name: (recipes[index] as NewRecipe).data.name,
    }));
    snapshot = {
      busy,
      done,
      total,
      added: results.flatMap((result) => (result.status === "added" ? [result.record] : [])),
      failed: named.flatMap(({ result, name }) =>
        result.status === "failed" ? [{ name, reason: result.reason }] : [],
      ),
      left: results.filter(({ status }) => status === "left").length,
      withoutPhoto: named.flatMap(({ result, name }) =>
        result.status === "added" && result.withoutPicture ? [name] : [],
      ),
    };
    for (const listener of listeners) listener();
  };
  async function round() {
    const missing = [...results.keys()].filter((index) => results[index]?.status !== "added");
    controller = new AbortController();
    update(true, 0, missing.length);
    const found = await box.addAll(
      missing.map((index) => recipes[index] as NewRecipe),
      {
        signal: controller.signal,
        onProgress: (done) => {
          snapshot = { ...snapshot, done };
          for (const listener of listeners) listener();
        },
      },
    );
    results = results.map((result, index) => found[missing.indexOf(index)] ?? result);
    update(false, missing.length, missing.length);
  }
  const ended = round();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    retry: round,
    stop: () => controller.abort(),
    undo: () => box.removeAll(snapshot.added),
    ended,
  };
}
