// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";

import { useDateLocale } from "@jeswr/suite-i18n/react";
import { useEffect, useId, useRef, useState } from "react";
import { type DateTimeValue, formatDateTime, parseDateTime } from "./date-value.js";
import { useLocalTimeZone } from "./use-local-time-zone.js";

export interface DateTimeFieldProps {
  label: string;
  /** Defaults to the suite's date locale (`useDateLocale`). */
  locale?: string | undefined;
  value: DateTimeValue | null;
  onChange: (value: DateTimeValue | null) => void;
  referenceDate?: Date;
  disabled?: boolean;
  /** An initial draft, useful when restoring an unfinished edit. */
  initialText?: string;
  /**
   * The value is wall-clock time in a zone the caller owns, written as a UTC instant
   * (`2027-03-28T01:30:00.000Z` is 01:30 on the wall). It is shown and read without the
   * host zone, so the host's clock changes never move it.
   */
  wallClock?: boolean;
  /** An example of what can be typed, for a field where "tomorrow" makes no sense. */
  hint?: string;
}
export function DateTimeField({
  label,
  locale: localeProp,
  value,
  onChange,
  referenceDate,
  disabled = false,
  initialText,
  wallClock = false,
  hint = "Try tomorrow 5pm or next Mon.",
}: DateTimeFieldProps) {
  const id = useId();
  const suiteLocale = useDateLocale();
  const locale = localeProp ?? suiteLocale;
  const hostZone = useLocalTimeZone();
  // Wall-clock values need no host zone: "UTC" reads them back exactly as written.
  const timeZone = wallClock ? "UTC" : hostZone;
  const input = useRef<HTMLInputElement>(null);
  const [clock] = useState(() => new Date());
  const signature = JSON.stringify(value);
  const emitted = useRef(signature);
  const [text, setText] = useState(
    initialText ?? (value ? formatDateTime(value, locale, timeZone ?? "UTC") : ""),
  );
  const [editing, setEditing] = useState(initialText !== undefined);
  const previousLocale = useRef(locale);
  useEffect(() => {
    if (previousLocale.current === locale) return;
    previousLocale.current = locale;
    // Accept a new controlled value before reinterpreting the previous draft.
    if (!editing || emitted.current !== signature) return;
    const result = parseDateTime(text, locale, referenceDate ?? clock, { wallClock });
    if (result.status !== "invalid") {
      const next = result.status === "valid" ? result.value : null;
      emitted.current = JSON.stringify(next);
      onChange(next);
    }
  }, [locale, editing, text, referenceDate, clock, onChange, signature, wallClock]);
  useEffect(() => {
    if (emitted.current !== signature) {
      setText(value ? formatDateTime(value, locale, timeZone ?? "UTC") : "");
      setEditing(false);
      emitted.current = signature;
    }
  }, [signature, value, locale, timeZone]);
  const parsed =
    editing && timeZone !== undefined
      ? parseDateTime(text, locale, referenceDate ?? clock, { wallClock })
      : null;
  const error = parsed?.status === "invalid" ? parsed.message : "";
  const interpreted = parsed?.status === "valid" ? parsed.value : !editing ? value : null;
  useEffect(() => {
    input.current?.setCustomValidity(error);
  }, [error]);
  return (
    <div className="suite-date-field suite-date-stack">
      <label htmlFor={id}>{label}</label>
      <input
        ref={input}
        id={id}
        className="suite-date-control"
        type="text"
        value={editing ? text : value ? formatDateTime(value, locale, timeZone ?? "UTC") : ""}
        disabled={disabled}
        placeholder="Tomorrow 5pm"
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-hint ${id}-result`}
        onChange={(event) => {
          const draft = event.target.value;
          setText(draft);
          setEditing(true);
          const result = parseDateTime(draft, locale, referenceDate ?? clock, { wallClock });
          if (result.status !== "invalid") {
            const next = result.status === "valid" ? result.value : null;
            emitted.current = JSON.stringify(next);
            onChange(next);
          }
        }}
      />
      <p id={`${id}-hint`} className="suite-date-note">
        {hint}
      </p>
      <p
        id={`${id}-result`}
        role={error ? "alert" : "status"}
        className={error ? "suite-date-error" : "suite-date-note"}
      >
        {error ||
          (interpreted
            ? `${formatDateTime(interpreted, locale, timeZone ?? "UTC")}${interpreted.kind === "date" ? " · All day" : ""}`
            : "No date selected")}
      </p>
    </div>
  );
}
