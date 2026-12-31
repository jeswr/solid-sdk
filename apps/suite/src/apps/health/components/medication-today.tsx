// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { allergyWarnings } from "../lib/data/allergies";
import { doseWindow, isCurrent, summaryDoses } from "../lib/data/doses";
import { followsSchedule, nextDose } from "../lib/data/records";
import { shift } from "../lib/diary-time";
import { momentLabel } from "../lib/format";
import { useDoses } from "../state/doses";
import { useHealth, useRecords } from "../state/health-context";
import { AllergyNotice, useAllergies } from "./allergy-check";
import { AsNeededRow, active, asNeeded } from "./as-needed";
import { DoseReview, DoseRow, LastLoadedMedicines } from "./dose-row";
import { scheduleText, UNKNOWN_TIME } from "./medication-detail";

function summary(states: readonly string[], incomplete: boolean) {
  const missed = states.filter((state) => state === "missed").length;
  const due = states.filter((state) => state === "due").length;
  const later = states.filter((state) => state === "later").length;
  return [
    missed ? `${missed} not logged yesterday` : "",
    due
      ? `${due} to take now`
      : later
        ? `${later} later today`
        : missed
          ? ""
          : incomplete
            ? "Check the medicines without a schedule below."
            : "All done for today",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function MedicationToday() {
  const { clock, invalidate } = useHealth();
  const records = useRecords("medications", true);
  const doses = useDoses(records);
  const allergies = useAllergies();
  const [receipt, setReceipt] = useState<{ statement: string; time: number }>();
  const midnight = shift(clock, 0);
  const failed = records.status === "error" || doses.status === "error";
  const loading = records.status === "loading" || doses.doses === null;
  const today =
    failed || loading ? [] : summaryDoses(records.data, doses.doses ?? [], clock, receipt);
  const optional =
    failed || loading
      ? []
      : records.data.filter((record) => asNeeded(record) && active(record, clock));
  // An as-needed or removed time can still have been logged today. Keep the
  // answer and Undo visible after a schedule edit without crediting a new time.
  const additional =
    failed || loading
      ? []
      : records.data.flatMap((record) =>
          optional.includes(record)
            ? []
            : doseWindow(record, doses.doses ?? [], midnight, shift(clock, 1), clock).extra.map(
                (dose) => ({ record, dose }),
              ),
        );
  // Never "nothing to take" for a medication whose due time nobody could work out.
  const untimed =
    failed || loading
      ? []
      : records.data.filter(
          (record) =>
            isCurrent(record, clock) && (record.frequency === "other" || !followsSchedule(record)),
        );
  const next =
    failed || loading
      ? undefined
      : records.data
          .flatMap((record) => {
            const at = nextDose(record, clock, doses.doses ?? []);
            return at ? [{ at, name: record.name }] : [];
          })
          .sort((a, b) => +a.at - +b.at)[0];
  return (
    <section className="hlt-panel hlt-medication" aria-label="Medicines">
      <div className="hlt-section-heading">
        <h2>Medicines</h2>
        <Link href="/health/medications">
          {records.status === "empty" ? "Add a medicine" : "All medicines"}
        </Link>
      </div>
      {doses.stale && <LastLoadedMedicines />}
      {records.status === "ready" && (
        <AllergyNotice
          {...allergies}
          warnings={allergyWarnings(allergies.items, [
            ...records.data
              .filter((record) => isCurrent(record, clock))
              .map((record) => record.name),
            ...today.map((entry) => entry.record.name),
          ])}
        />
      )}
      {!failed && !loading && <DoseReview entries={doses.review} now={clock} />}
      {failed ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }}>
          <p>Couldn't load medicines.</p>
        </ErrorState>
      ) : loading ? (
        <LoadingSkeleton count={1} label="Loading medicines" />
      ) : today.length ? (
        <>
          <p className="hlt-muted">
            {summary(
              today.map(({ state }) => state),
              untimed.length > 0,
            )}
          </p>
          <ul className="hlt-doses">
            {today.map((entry) => (
              <DoseRow
                key={`${entry.record.iri} ${entry.scheduledAt.getTime()}`}
                entry={entry}
                now={clock}
                doses={{
                  ...doses,
                  log(record, at, outcome) {
                    if (at && at < midnight)
                      setReceipt({ statement: record.iri, time: at.getTime() });
                    return doses.log(record, at, outcome);
                  },
                }}
                several={today.some(
                  (other) =>
                    other !== entry &&
                    other.record.iri === entry.record.iri &&
                    other.scheduledAt >= midnight,
                )}
              />
            ))}
          </ul>
        </>
      ) : (
        !untimed.length &&
        !additional.length &&
        !optional.length && (
          <p className="hlt-muted">
            {records.status === "empty"
              ? "Add what you take to see here when it is due."
              : "Nothing to take today."}
          </p>
        )
      )}
      {additional.length > 0 && (
        <ul aria-label="Other doses logged today" className="hlt-doses">
          {additional.map(({ record, dose }) => (
            <DoseRow
              key={dose.iri}
              entry={{
                record,
                dose,
                scheduledAt: dose.scheduledAt ?? dose.at,
                state: dose.outcome,
              }}
              doses={doses}
              now={clock}
              several
            />
          ))}
        </ul>
      )}
      {next && (
        <p className="hlt-info-note">
          Next · {next.name} · {momentLabel(next.at, clock)}
        </p>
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
      {optional.length > 0 && (
        <>
          <h3 className="hlt-as-needed">As needed</h3>
          <ul aria-label="As needed" className="hlt-doses">
            {optional.map((record) => (
              <AsNeededRow key={record.iri} record={record} doses={doses} now={clock} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
