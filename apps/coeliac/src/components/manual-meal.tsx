// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * Manual meal entry (DESIGN §5.1) — the fallback when a barcode misses or a meal
 * isn't packaged. Add one or more food items by name, pick where you ate it, tap
 * "Ate it now". Optimistic write with a "Saving…/Saved" indicator; no mandatory
 * fields beyond a name.
 */
"use client";
import { type MealContext, MEAL_CONTEXTS } from "@jeswr/solid-health-diary";
import { useId, useState } from "react";
import { useDiaryActions } from "@/lib/session/use-diary-actions";

import { useLogStatus } from "./use-log-status";

export function ManualMeal({
  onLogged,
  initialName = "",
}: {
  onLogged?: () => void;
  initialName?: string;
}) {
  const itemId = useId();
  const { logMeal } = useDiaryActions();
  const [items, setItems] = useState<string[]>(initialName ? [initialName] : []);
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState<MealContext>("home");
  const { phase, message, save, reset } = useLogStatus();

  function addDraft() {
    const name = draft.trim();
    if (!name) return;
    setItems((xs) => [...xs, name]);
    setDraft("");
  }

  async function log() {
    const names = draft.trim() ? [...items, draft.trim()] : items;
    if (phase === "saving" || names.length === 0) return;
    await save(
      () => logMeal({
        items: names.map((name) => ({ name, sourceConfidence: "manual" as const })),
        context,
      }),
      () => {
        setItems([]);
        setDraft("");
        onLogged?.();
      },
    );
  }

  return (
    <form
      className="manual-meal"
      aria-label="Log a meal by hand"
      onChange={reset}
      onSubmit={(e) => {
        e.preventDefault();
        void log();
      }}
    >
      {items.length > 0 ? (
        <ul className="manual-meal__items">
          {items.map((name, i) => (
            <li key={`${name}-${i}`}>
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={phase === "saving"}
                onClick={() => {
                  reset();
                  setItems((xs) => xs.filter((_, j) => j !== i));
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="manual-meal__add">
        <label htmlFor={itemId}>Food / drink</label>
        <input
          id={itemId}
          disabled={phase === "saving"}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. porridge with oat milk"
        />
        <button type="button" className="btn" onClick={addDraft} disabled={phase === "saving" || !draft.trim()}>
          Add another
        </button>
      </div>
      <label className="manual-meal__context">
        Where?
        <select disabled={phase === "saving"} value={context} onChange={(e) => setContext(e.target.value as MealContext)}>
          {MEAL_CONTEXTS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        className="btn btn--primary"
        disabled={phase === "saving" || (items.length === 0 && !draft.trim())}
      >
        {phase === "saving" ? "Saving…" : phase === "saved" ? "Saved ✓" : "Ate it now"}
      </button>
      <span role={phase === "error" ? "alert" : "status"} className="manual-meal__status">{message}</span>
    </form>
  );
}
