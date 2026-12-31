// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
"use client";

import { Button } from "@jeswr/suite-ui";
import { Pill } from "lucide-react";
import { useRef, useState } from "react";
import { DOSE_DAYS, type DoseRecord, isCurrent, scheduleDay } from "../lib/data/doses";
import type { ClinicalRecord } from "../lib/data/records";
import { momentLabel } from "../lib/format";
import type { useDoses } from "../state/doses";
import { usePress } from "./dose-row";

export const asNeeded = (record: ClinicalRecord) =>
  record.frequency === "none" && (record.date !== "" || !record.reminders.length);
export const active = (record: ClinicalRecord, clock: Date) =>
  isCurrent(record, clock) && record.date <= scheduleDay(record, clock);

/** A skip is never a dose taken. A dose taken before the medicine was edited still counts. */
export function lastTaken(record: ClinicalRecord, logged: readonly DoseRecord[]) {
  let last: DoseRecord | undefined;
  for (const dose of logged)
    if (dose.statement === record.iri && dose.outcome === "taken" && (!last || dose.at > last.at))
      last = dose;
  return last;
}
export function takenText(last: DoseRecord | undefined, clock: Date) {
  if (!last) return `No dose logged in the last ${DOSE_DAYS} days`;
  const minutes = Math.floor((clock.getTime() - last.at.getTime()) / 60_000);
  // The clock is refreshed once a minute. A tap can be newer than the last tick.
  const age =
    minutes < -1 || minutes >= 1440
      ? ""
      : minutes <= 0
        ? "just now"
        : minutes < 60
          ? `${minutes} min ago`
          : `${Math.floor(minutes / 60)} h ago`;
  return `Last taken ${age ? `${age} · ` : ""}${momentLabel(last.at, clock)}`;
}

export function AsNeededRow({
  record,
  doses,
  now,
}: {
  record: ClinicalRecord;
  doses: ReturnType<typeof useDoses>;
  now: Date;
}) {
  const press = usePress();
  const [added, setAdded] = useState<number>();
  const logButton = useRef<HTMLButtonElement>(null);
  const last = lastTaken(record, doses.doses ?? []);
  return (
    <li className="hlt-dose">
      <span className="hlt-dose-icon">
        <Pill size={18} aria-hidden="true" />
      </span>
      <div className="hlt-dose-text">
        <p>
          <strong>{record.name}</strong>
          {record.dose && ` · ${record.dose}`}
        </p>
        <p className="hlt-muted hlt-small" aria-live="polite">
          {takenText(last, now)}
          {last && doses.local.has(last.iri) && " · Waiting to send"}
        </p>
        {last && last.at.getTime() === added && (
          <button
            type="button"
            className="hlt-text-button"
            aria-label={`Undo last dose of ${record.name}`}
            onClick={(event) => {
              if (press(event, () => doses.undo(last))) logButton.current?.focus();
            }}
          >
            Undo
          </button>
        )}
      </div>
      <div className="hlt-dose-actions">
        <Button
          ref={logButton}
          disabled={!record.etag}
          variant="outline"
          size="sm"
          aria-label={`Log a dose of ${record.name}`}
          onClick={(event) =>
            press(event, () => {
              const at = new Date();
              setAdded(at.getTime());
              return doses.log(record, null, "taken", at);
            })
          }
        >
          Log a dose
        </Button>
      </div>
    </li>
  );
}
