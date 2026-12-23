// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { dosesToday } from "../lib/data/doses";
import { useDoses } from "../state/doses";
import { useHealth, useRecords } from "../state/health-context";
import { DoseRow } from "./dose-row";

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
  return (
    <section className="hlt-panel hlt-medication" aria-label="Medication reminders">
      <div className="hlt-section-heading">
        <h2>Medication</h2>
        <Link href="/health/medications">All medications</Link>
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
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="hlt-muted">Nothing to take today.</p>
      )}
    </section>
  );
}
