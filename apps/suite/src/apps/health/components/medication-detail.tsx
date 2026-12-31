// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { type MouseEvent, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { allergyWarnings } from "../lib/data/allergies";
import {
  adherence,
  asNeededDoses,
  type DoseOutcome,
  doseHistory,
  dosesToday,
  isCurrent,
  stopChoice,
  trackingStart,
} from "../lib/data/doses";
import { type ClinicalRecord, followsSchedule } from "../lib/data/records";
import { diaryDay, localZone, shift } from "../lib/diary-time";
import { clockLabel, dateText, momentLabel, shortDay, timeLabel } from "../lib/format";
import { ruleLabel, ruleText } from "../lib/medication/calendar-rule";
import type { useDoses } from "../state/doses";
import { useHealth } from "../state/health-context";
import { AllergyNotice, type AllergyState } from "./allergy-check";
import { active, lastTaken, takenText } from "./as-needed";
import { DoseReview, LastLoadedMedicines, usePress } from "./dose-row";
import { HealthSheet } from "./health-sheet";
import { zoneName } from "./record-sheet";

const HISTORY_DAYS = 14;
const STATE_TEXT = {
  taken: "Taken",
  skipped: "Skipped",
  due: "Due",
  later: "Later",
  missed: "Not logged",
};
export const UNKNOWN_TIME =
  "Couldn't work out today's time. Edit it to check the start date and dose time.";
export function scheduleText(record: ClinicalRecord): string {
  if (record.frequency === "other")
    return record.repeat === "Text only"
      ? "Schedule not supported here. Check directions."
      : "Schedule not supported here";
  if (record.frequency === "none") return "As needed";
  const start = new Date(`${record.date}T12:00:00`);
  const days = ruleText(record)
    ? ruleLabel(record)
    : record.frequency === "weekly" && Number.isFinite(start.getTime())
      ? `Every ${start.toLocaleDateString(dateLocale(), { weekday: "long" })}`
      : record.frequency === "weekly"
        ? "Every week"
        : "Every day";
  const zone = record.timeZone === localZone() ? "" : ` ${zoneName(record.timeZone)} time`;
  const times = new Intl.ListFormat(undefined).format(record.times.map(clockLabel));
  return `${days} at ${times}${zone}`;
}
export function adherenceText(
  value: ReturnType<typeof adherence>,
  now: Date,
  days = 7,
): string | null {
  if (!value) return null;
  const { taken, skipped, expected, since } = value;
  const period = since ? `since ${shortDay(since, now)}` : `in the last ${days} days`;
  return `${taken} of ${expected} ${expected === 1 ? "dose" : "doses"} taken ${period}${skipped ? `, ${skipped} skipped` : ""}`;
}
export function MedicationDetail({
  record,
  doses,
  allergies,
  returnTo,
  onEdit,
  onClose,
}: {
  record: ClinicalRecord;
  allergies?: AllergyState | undefined;
  doses: ReturnType<typeof useDoses>;
  returnTo?: string | undefined;
  onEdit(): void;
  onClose(): void;
}) {
  const { clock, save, saving, recordEdits, stopped } = useHealth();
  const press = usePress();
  const [confirmExtra, setConfirmExtra] = useState(false);
  const logged = doses.doses ?? [];
  const history = doseHistory(
    record,
    logged,
    shift(clock, 1 - HISTORY_DAYS),
    shift(clock, 1),
    clock,
  )
    .filter(({ state }) => state !== "later")
    .reverse();
  const extra = asNeededDoses(record, logged);
  // Days before anything was logged aren't gaps, so the list starts at the first logged dose.
  const tracking = trackingStart(record, logged, clock);
  const first = tracking && diaryDay(tracking.began);
  const today = diaryDay(clock);
  const shown = history.filter(({ scheduledAt }) => {
    const day = diaryDay(scheduledAt);
    return day === today || (first && day >= first);
  });
  // With more than one dose a day, each needs its time to be told from the others.
  const several =
    record.times.length > 1 ||
    new Set(shown.map(({ scheduledAt }) => diaryDay(scheduledAt))).size < shown.length;
  const week = adherenceText(adherence(record, logged, clock), clock);
  const month = adherenceText(adherence(record, logged, clock, 30), clock, 30);
  const untimed = !followsSchedule(record);
  // With no due time to answer, a dose can still be noted when it is taken.
  const unscheduled = untimed || record.frequency === "none" || record.frequency === "other";
  // Only an end this page set can be taken back here: any other was somebody's plan, for Edit.
  const stop = stopped.get(record.iri);
  const taken = stop !== undefined && stop.end === record.endDate;
  const choice = isCurrent(record, clock) ? stopChoice(record, clock) : null;
  const last = choice?.day ?? null;
  const stoppable = last !== null && (!record.endDate || record.endDate > last);
  // Until the saved version is read back, another change would be refused as out of date.
  const busy = saving > 0 || !record.etag || recordEdits.some(({ iri }) => iri === record.iri);
  const setEnd = (endDate: string) =>
    // Health's own message says what went wrong, and the medication stays as it was.
    void save("medications", { ...record, endDate }, record).catch(() => {});
  return (
    <HealthSheet
      title={record.name}
      description={[record.dose, scheduleText(record)].filter(Boolean).join(" · ")}
      returnTo={returnTo}
      onClose={onClose}
    >
      {doses.stale && <LastLoadedMedicines />}
      {allergies && (
        <AllergyNotice {...allergies} warnings={allergyWarnings(allergies.items, [record.name])} />
      )}
      <dl className="hlt-facts">
        {record.date && (
          <div>
            <dt>Started</dt>
            <dd>{dateText(record.date)}</dd>
          </div>
        )}
        {record.endDate && (
          <div>
            <dt>{isCurrent(record, clock) ? "Ends" : "Ended"}</dt>
            <dd>{dateText(record.endDate)}</dd>
          </div>
        )}
        {record.note && (
          <div>
            <dt>Notes</dt>
            <dd>{record.note}</dd>
          </div>
        )}
      </dl>
      <DoseReview
        entries={doses.review.filter((dose) => dose.statement === record.iri)}
        now={clock}
      />
      {untimed && <p className="hlt-info-note">{UNKNOWN_TIME}</p>}
      {unscheduled && doses.doses && (
        <p className="hlt-muted" role="status">
          {takenText(lastTaken(record, logged), clock)}
        </p>
      )}
      {unscheduled && active(record, clock) && (
        <Button
          className="hlt-start"
          onClick={(event) => press(event, () => doses.log(record, null, "taken"))}
          disabled={!record.etag || doses.doses === null}
        >
          Log a dose now
        </Button>
      )}
      {!unscheduled &&
        active(record, clock) &&
        doses.doses &&
        !dosesToday([record], logged, clock).length && (
          <div className="hlt-info-note">
            <p role="status">
              {confirmExtra
                ? "No dose is scheduled today. Log an extra dose now?"
                : "No dose scheduled today."}
            </p>
            <Button
              variant="outline"
              disabled={!record.etag}
              onClick={(event) => {
                if (!confirmExtra) {
                  setConfirmExtra(true);
                  return;
                }
                if (press(event, () => doses.log(record, null, "taken"))) setConfirmExtra(false);
              }}
            >
              {confirmExtra ? "Yes, log dose" : "Log an extra dose"}
            </Button>
            {confirmExtra && (
              <Button variant="ghost" onClick={() => setConfirmExtra(false)}>
                Cancel
              </Button>
            )}
          </div>
        )}
      <section aria-labelledby="hlt-dose-history">
        <h3 id="hlt-dose-history">Doses</h3>
        {doses.status === "error" ? (
          <p role="alert">Couldn't load the doses you logged.</p>
        ) : doses.doses === null ? (
          <p className="hlt-muted">Loading doses…</p>
        ) : (
          <>
            {week && <p>{week}</p>}
            {month && month !== week && <p className="hlt-muted hlt-small">{month}</p>}
            {!shown.length && !extra.length && (
              <p className="hlt-muted">Doses you log will be listed here.</p>
            )}
            <ul className="hlt-history">
              {shown.map(({ scheduledAt, dose, state }) => {
                const day = [
                  shortDay(scheduledAt, clock),
                  ...(several ? [timeLabel(scheduledAt)] : []),
                ].join(", ");
                const mark =
                  (outcome: DoseOutcome, onTime = false) =>
                  (event: MouseEvent<HTMLButtonElement>) => {
                    // The first button stays, as the one that takes this back.
                    event.currentTarget.parentElement?.querySelector("button")?.focus();
                    press(event, () =>
                      doses.log(
                        record,
                        scheduledAt,
                        outcome,
                        // A dose noted on a later day was taken about when it was due, not now.
                        onTime || diaryDay(scheduledAt) !== today ? scheduledAt : new Date(),
                      ),
                    );
                  };
                const time = timeLabel(scheduledAt);
                return (
                  <li key={scheduledAt.getTime()} data-state={state}>
                    <span>{day}</span>
                    <span className={state === "missed" ? "hlt-muted" : ""}>
                      {STATE_TEXT[state]}
                      {dose && doses.local.has(dose.iri) && " · Waiting to send"}
                      {state === "taken" && dose
                        ? diaryDay(dose.at) === diaryDay(scheduledAt)
                          ? ` at ${timeLabel(dose.at)}`
                          : ` ${momentLabel(dose.at, clock)}`
                        : ""}
                    </span>
                    <span className="hlt-history-actions">
                      {dose ? (
                        <button
                          type="button"
                          className="hlt-text-button"
                          aria-label={`Undo ${day}`}
                          onClick={(event) => press(event, () => doses.undo(dose))}
                        >
                          Undo
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="hlt-text-button"
                          aria-label={`Mark as taken, ${day}`}
                          disabled={!record.etag}
                          onClick={mark("taken")}
                        >
                          Mark as taken
                        </button>
                      )}
                      {state === "due" && (
                        <>
                          <button
                            type="button"
                            className="hlt-text-button"
                            aria-label={`Taken at ${time}, ${day}`}
                            disabled={!record.etag}
                            onClick={mark("taken", true)}
                          >
                            Taken at {time}
                          </button>
                          <button
                            type="button"
                            className="hlt-text-button"
                            aria-label={`Skip, ${day}`}
                            disabled={!record.etag}
                            onClick={mark("skipped")}
                          >
                            Skip
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
              {extra.map((dose) => (
                <li key={dose.iri} data-state={dose.outcome}>
                  <span>{momentLabel(dose.at, clock)}</span>
                  <span>
                    {unscheduled ? STATE_TEXT[dose.outcome] : "Extra dose"}
                    {doses.local.has(dose.iri) && " · Waiting to send"}
                  </span>
                  <button
                    type="button"
                    className="hlt-text-button"
                    aria-label={`Undo ${momentLabel(dose.at, clock)}`}
                    onClick={(event) => press(event, () => doses.undo(dose))}
                  >
                    Undo
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <div className="hlt-form-actions">
        {(taken || stoppable) && (
          <Button
            variant="ghost"
            className="hlt-start-aside"
            // Not `disabled`, which would drop the keyboard's place while the press is saved.
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              if (taken) return setEnd(stop.before);
              const end = last as string;
              stopped.set(record.iri, { end, before: record.endDate ?? "" });
              setEnd(end);
            }}
          >
            {taken
              ? "Keep taking it"
              : choice?.lastDose
                ? `Stop after ${momentLabel(choice.lastDose, clock)}`
                : "Stop after today"}
          </Button>
        )}
        <Button variant="outline" disabled={!record.etag} onClick={onEdit}>
          Edit medicine
        </Button>
      </div>
    </HealthSheet>
  );
}
