// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { Check, Clock, Pill, SkipForward, Undo2 } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useRef } from "react";
import { localDate } from "../lib/data/civil-range";
import type { DoseRecord, ScheduledDose } from "../lib/data/doses";
import { momentLabel, timeLabel } from "../lib/format";
import type { useDoses } from "../state/doses";
import { useHealth } from "../state/health-context";

export function LastLoadedMedicines() {
  const { invalidate } = useHealth();
  return (
    <div role="status" className="hlt-info-note">
      Last loaded medicines. Other devices may have newer doses.{" "}
      <button type="button" className="hlt-text-button" onClick={invalidate}>
        Refresh medicines
      </button>
    </div>
  );
}

export function DoseReview({ entries, now }: { entries: DoseRecord[]; now: Date }) {
  if (!entries.length) return null;
  return (
    <details className="hlt-info-note">
      <summary>
        Review {entries.length} {entries.length === 1 ? "dose" : "doses"} under earlier instructions
      </summary>
      <p>The dose of the medicine has changed since you logged these.</p>
      <ul>
        {entries.map(({ iri, regimen, outcome, at }) => (
          <li key={iri}>
            {regimen?.name} · {regimen?.directions} · {outcome} · {momentLabel(at, now)}
          </li>
        ))}
      </ul>
    </details>
  );
}

const ICONS = { taken: Check, skipped: SkipForward, due: Pill, later: Clock, missed: Clock };
function stateText({ state, scheduledAt, dose }: ScheduledDose, now: Date) {
  const due = timeLabel(scheduledAt);
  if (state === "due") return `Due at ${due}`;
  if (state === "later") return `Later, at ${due}`;
  if (state === "skipped") return `Skipped (due at ${due})`;
  if (state === "missed") return "Not logged";
  const at = dose?.at ?? scheduledAt;
  return localDate(at) === localDate(scheduledAt)
    ? `Taken at ${timeLabel(at)}`
    : `Taken ${momentLabel(at, now)}`;
}
const DOUBLE_TAP = 400;
/**
 * Runs what a press asks for, even while an earlier one is still being saved: writes queue up. The
 * second half of a double tap is dropped, since it lands on the button that replaced the first.
 */
export function usePress() {
  const last = useRef(Number.NEGATIVE_INFINITY);
  return useCallback((event: MouseEvent, write: () => Promise<void>) => {
    // A key press has no click count, so it is never half of a double tap.
    const tap = event.detail > 0;
    if (tap && event.timeStamp - last.current < DOUBLE_TAP) return false;
    last.current = tap ? event.timeStamp : Number.NEGATIVE_INFINITY;
    // A failed save is announced by Health's own message, and the list goes back by itself.
    void write().catch(() => {});
    return true;
  }, []);
}
/** One dose of today: a tap logs it, and the same row takes the tap back. */
export function DoseRow({
  entry,
  now,
  doses,
  several = false,
  onOpen,
}: {
  entry: ScheduledDose;
  now: Date;
  doses: Pick<ReturnType<typeof useDoses>, "log" | "undo" | "local">;
  /** The medication has another dose today, so the buttons say which one they are for. */
  several?: boolean;
  onOpen?(): void;
}) {
  const { record, scheduledAt, dose, state } = entry;
  const press = usePress();
  const undoButton = useRef<HTMLButtonElement>(null);
  const takenButton = useRef<HTMLButtonElement>(null);
  // The button that was pressed has gone, so focus moves to the one that replaced it.
  const moveFocus = useRef(false);
  const logged = dose !== null;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (logged ? undoButton : takenButton).current?.focus();
  }, [logged]);
  const run = (event: MouseEvent, write: () => Promise<void>) => {
    if (press(event, write)) moveFocus.current = true;
  };
  const Icon = ICONS[state];
  const name = record.name;
  const previous = localDate(scheduledAt) < localDate(now) ? momentLabel(scheduledAt, now) : "";
  const which = previous
    ? `${name}, ${previous}`
    : several
      ? `${name}, ${timeLabel(scheduledAt)}`
      : name;
  return (
    <li className="hlt-dose" data-state={state}>
      <span className="hlt-dose-icon">
        <Icon size={18} aria-hidden="true" />
      </span>
      <div className="hlt-dose-text">
        <p>
          {onOpen ? (
            <button type="button" className="hlt-plain-button" onClick={onOpen}>
              {name}
            </button>
          ) : (
            <strong>{name}</strong>
          )}
        </p>
        <p className="hlt-muted hlt-small" aria-live="polite">
          {[
            record.dose,
            previous,
            stateText(entry, now),
            dose && doses.local.has(dose.iri) ? "Waiting to send" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="hlt-dose-actions">
        {dose ? (
          <Button
            ref={undoButton}
            size="sm"
            variant="ghost"
            aria-label={`Undo ${which}`}
            onClick={(event) => run(event, () => doses.undo(dose))}
          >
            <Undo2 size={16} aria-hidden="true" />
            Undo
          </Button>
        ) : (
          <>
            {(state === "due" || state === "missed") && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!record.etag}
                aria-label={`Skip ${which}`}
                onClick={(event) => run(event, () => doses.log(record, scheduledAt, "skipped"))}
              >
                Skip
              </Button>
            )}
            <Button
              ref={takenButton}
              size="sm"
              variant={state === "due" ? "default" : "outline"}
              disabled={!record.etag}
              aria-label={`Taken ${which}`}
              onClick={(event) => run(event, () => doses.log(record, scheduledAt, "taken"))}
            >
              <Check size={16} aria-hidden="true" />
              Taken
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
