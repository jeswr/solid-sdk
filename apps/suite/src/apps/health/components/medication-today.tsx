// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { dosesToday, isCurrent } from "../lib/data/doses";
import { followsSchedule } from "../lib/data/records";
import { useDoses } from "../state/doses";
import { useHealth, useRecords } from "../state/health-context";
import { DoseRow } from "./dose-row";
import { scheduleText, UNKNOWN_TIME } from "./medication-detail";

function summary(states: readonly string[]) {
  const due = states.filter((state) => state === "due").length;
  if (due) return `${due} to take now`;
  const later = states.filter((state) => state === "later").length;
  return later ? `${later} later today` : "All done for today";
}
export function MedicationToday() {
  const { clock, invalidate } = useHealth();
  const records = useRecords("medications");
  const doses = useDoses();
  const failed = records.status === "error" || doses.status === "error";
  const loading = records.status === "loading" || doses.doses === null;
  const today =
    failed || loading ? [] : dosesToday(records.data, doses.doses ?? [], new Date(clock));
  // Never "nothing to take" for a medication whose due time nobody could work out.
  const untimed =
    failed || loading
      ? []
      : records.data.filter(
          (record) =>
            isCurrent(record, clock) && (record.frequency === "other" || !followsSchedule(record)),
        );
  return (
    <section className="hlt-panel hlt-medication" aria-label="Medication reminders">
      <div className="hlt-section-heading">
        <h2>Medication</h2>
        <Link href="/health/medications">
          {records.status === "empty" ? "Add a medication" : "All medications"}
        </Link>
      </div>
      {failed ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }}>
          <p>Couldn't load medication reminders.</p>
        </ErrorState>
      ) : loading ? (
        <LoadingSkeleton count={1} label="Loading medication reminders" />
      ) : today.length ? (
        <>
          <p className="hlt-muted">{summary(today.map(({ state }) => state))}</p>
          <ul className="hlt-doses">
            {today.map((entry) => (
              <DoseRow
                key={`${entry.record.iri} ${entry.scheduledAt.getTime()}`}
                entry={entry}
                now={clock}
                doses={doses}
                several={today.some(
                  (other) => other !== entry && other.record.iri === entry.record.iri,
                )}
              />
            ))}
          </ul>
        </>
      ) : (
        !untimed.length && (
          <p className="hlt-muted">
            {records.status === "empty"
              ? "Add what you take to see here when it is due."
              : "Nothing to take today."}
          </p>
        )
      )}
      {untimed.length > 0 && (
        <ul className="hlt-doses">
          {untimed.map((record) => (
            <li key={record.iri} className="hlt-dose">
              <span className="hlt-dose-icon">
                <CircleAlert size={18} aria-hidden="true" />
              </span>
              <div className="hlt-dose-text">
                <p>
                  <strong>{record.name}</strong>
                </p>
                <p className="hlt-muted hlt-small">
                  {record.frequency === "other" ? scheduleText(record) : UNKNOWN_TIME}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
