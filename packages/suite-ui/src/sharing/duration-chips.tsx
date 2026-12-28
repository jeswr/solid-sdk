// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { en } from "@jeswr/suite-i18n";
import { useT } from "@jeswr/suite-i18n/react";

import { RadioGroup } from "radix-ui";
import { useId } from "react";
import { useArrowChoice } from "../lib/arrow-choice.js";
import type { DisabledReason } from "./role-select.js";

export type SharingDuration = "until-revoked" | "day" | "month" | "year" | "custom";
export const sharingDurations = [
  ["until-revoked", en.sharing["until-revoked"]],
  ["day", en.sharing.day],
  ["month", en.sharing.month],
  ["year", en.sharing.year],
  ["custom", en.sharing.custom],
] as const;
export type DurationChipsProps = {
  value: SharingDuration;
  onChange: (value: SharingDuration) => void;
  /** Restrict to durations the consuming API can represent; defaults to all options. */
  durations?: readonly SharingDuration[];
  customDate?: string;
  onCustomDateChange?: (date: string) => void;
} & DisabledReason;

export function DurationChips({
  value,
  onChange,
  durations,
  customDate = "",
  onCustomDateChange,
  disabled = false,
  reason,
}: DurationChipsProps) {
  const t = useT();
  const id = useId();
  const choice = useArrowChoice();
  return (
    <fieldset
      className="su-fieldset su-stack"
      disabled={disabled}
      title={disabled ? reason : undefined}
      aria-describedby={disabled ? `${id}-reason` : undefined}
    >
      <legend className="su-label">{t("sharing.duration")}</legend>
      <RadioGroup.Root
        {...choice}
        className="su-wrap"
        value={value}
        disabled={disabled}
        aria-label={t("sharing.duration")}
        aria-describedby={disabled ? `${id}-reason` : undefined}
        onValueChange={(next) => onChange(next as SharingDuration)}
      >
        {sharingDurations
          .filter(([key]) => !durations || durations.includes(key))
          .map(([key]) => (
            <RadioGroup.Item className="su-chip" value={key} key={key}>
              {t(`sharing.${key}`)}
            </RadioGroup.Item>
          ))}
      </RadioGroup.Root>
      {value === "custom" && (
        <label className="su-stack" htmlFor={`${id}-date`}>
          {t("sharing.ends")}
          <input
            className="su-input"
            type="date"
            id={`${id}-date`}
            value={customDate}
            disabled={disabled}
            onChange={(event) => onCustomDateChange?.(event.target.value)}
          />
        </label>
      )}
      {disabled && (
        <p className="su-muted" id={`${id}-reason`}>
          {reason}
        </p>
      )}
    </fieldset>
  );
}
