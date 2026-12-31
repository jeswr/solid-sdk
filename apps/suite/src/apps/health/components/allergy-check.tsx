// AUTHORED-BY GPT-6.3 Astra
"use client";

import { useCallback, useState } from "react";
import {
  type AllergyDraft,
  type AllergyList,
  allergyWarnings,
  readAllergies,
} from "../lib/data/allergies";
import type { HealthStore } from "../lib/data/metrics";
import { useHealth, useHealthResource } from "../state/health-context";

const empty = (data: AllergyList) => !data.items.length;
export function useAllergies(active = true) {
  const { store, revision } = useHealth();
  const state = useHealthResource(
    useCallback(
      async () => ({
        ...(active ? await readAllergies(store) : { items: [], incomplete: false }),
        revision,
        active,
      }),
      [active, store, revision],
    ),
    empty,
  );
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  const stale = loaded && (loaded.revision !== revision || loaded.active !== active);
  return {
    loading: state.status === "loading" || !!stale,
    items: stale ? loaded.items.filter((item) => item.kind !== "none") : (loaded?.items ?? []),
    incomplete: loaded?.incomplete ?? state.status === "error",
  };
}
export type AllergyState = ReturnType<typeof useAllergies>;

export function AllergyNotice({
  warnings,
  loading,
  incomplete,
  onRetry,
}: {
  warnings: readonly string[];
  loading?: boolean;
  incomplete?: boolean;
  onRetry?: () => void;
}) {
  const { invalidate } = useHealth();
  return (
    <div aria-live="polite">
      {loading && <p className="hlt-muted hlt-small">Checking allergy names…</p>}
      {warnings.map((text) => (
        <p key={text} className="hlt-info-note hlt-warning">
          {text}
        </p>
      ))}
      {incomplete && (
        <p className="hlt-info-note hlt-warning">
          Couldn't check every allergy.{" "}
          <button type="button" className="hlt-text-button" onClick={onRetry ?? invalidate}>
            Check again
          </button>
        </p>
      )}
    </div>
  );
}

// Check at submission as well as at first render. Some pods don't notify
// other tabs. A stalled read is an incomplete check, never an empty list.
async function recheck(store: HealthStore) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unavailable: AllergyList = { items: [], incomplete: true };
  try {
    return await Promise.race([
      readAllergies(store).catch(() => unavailable),
      new Promise<AllergyList>((resolve) => {
        timer = setTimeout(() => resolve(unavailable), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
type Review = { key: string; warnings: string[]; incomplete: boolean };
export function useMedicineCheck(names: readonly string[], fromFile: readonly AllergyDraft[] = []) {
  const { store, invalidate } = useHealth();
  const state = useAllergies(names.length > 0 || fromFile.some((item) => item.kind === "none"));
  const [last, update] = useState<Review>();
  const key = JSON.stringify(names);
  const review = last?.key === key ? last : null;
  const warnings = allergyWarnings([...state.items, ...fromFile], names);
  const visible = review ? [...new Set([...review.warnings, ...warnings])] : warnings;
  const reset = () => update(undefined);
  return {
    allergies: state,
    reset,
    notice: (
      <AllergyNotice
        loading={state.loading && !review}
        warnings={visible}
        incomplete={review?.incomplete ?? state.incomplete}
        onRetry={() => {
          reset();
          invalidate();
        }}
      />
    ),
    message: review && (
      <div role="alert" className="hlt-warning">
        <p>
          {review.incomplete
            ? "The allergy check is incomplete. Check again or continue without a full check."
            : "Review the new allergy match before continuing."}
        </p>
        {visible.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
    ),
    unverified: review?.incomplete,
    async check() {
      if (!names.length) return true;
      const fresh = await recheck(store);
      const updated = allergyWarnings([...fresh.items, ...fromFile], names);
      if (
        (fresh.incomplete && !review?.incomplete) ||
        updated.some((message) => !visible.includes(message))
      ) {
        update({
          key,
          warnings: [...new Set([...visible, ...updated])],
          incomplete: fresh.incomplete,
        });
        return false;
      }
      reset();
      return true;
    },
  };
}
