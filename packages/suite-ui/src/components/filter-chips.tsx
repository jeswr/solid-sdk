// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";

import { Check } from "lucide-react";

export interface FilterChip {
  id: string;
  label: string;
  disabled?: boolean;
}
export interface FilterChipsProps {
  label: string;
  options: readonly FilterChip[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  resultCount: number;
}

export function FilterChips({ label, options, value, onChange, resultCount }: FilterChipsProps) {
  return (
    <div className="suite-filter-chips">
      <fieldset className="suite-chip-row">
        <legend className="suite-sr-only">{label}</legend>
        {options.map((option) => (
          <button
            key={option.id}
            className="suite-chip"
            type="button"
            aria-pressed={value.includes(option.id)}
            disabled={option.disabled}
            onClick={() =>
              onChange(
                value.includes(option.id)
                  ? value.filter((id) => id !== option.id)
                  : [...value, option.id],
              )
            }
          >
            {/* Shown by CSS when pressed, in room every chip keeps for it, so a toggle moves nothing. */}
            <Check className="suite-chip-check" size={14} strokeWidth={2.5} aria-hidden="true" />
            {option.label}
          </button>
        ))}
        {value.length > 0 && (
          <button
            type="button"
            className="suite-button suite-small suite-ghost"
            onClick={(event) => {
              // The button is about to go: keep the keyboard among the filters.
              event.currentTarget.parentElement
                ?.querySelector<HTMLElement>("button:enabled")
                ?.focus();
              onChange([]);
            }}
          >
            Clear
          </button>
        )}
      </fieldset>
      <p className="suite-hint" role="status" aria-live="polite" aria-atomic="true">
        {resultCount} {resultCount === 1 ? "result" : "results"}
      </p>
    </div>
  );
}
