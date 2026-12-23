// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { adherence, isCurrent } from "../lib/data/doses";
import {
  type ClinicalKind,
  type ClinicalRecord,
  followsSchedule,
  nextDose,
} from "../lib/data/records";
import { dateText, momentLabel } from "../lib/format";
import { useDoses } from "../state/doses";
import { useHealth, useRecords } from "../state/health-context";
import { HealthSheet } from "./health-sheet";
import { adherenceText, MedicationDetail, scheduleText, UNKNOWN_TIME } from "./medication-detail";
import { RecordSheet, SINGULAR } from "./record-sheet";

const TITLES = {
  medications: "Medications",
  conditions: "Conditions",
  immunisations: "Immunisations",
};
interface CardText {
  detail: string;
  lines: string[];
}
function RecordCard({
  record,
  text,
  onOpen,
}: {
  record: ClinicalRecord;
  text: CardText;
  onOpen(): void;
}) {
  return (
    <li className="hlt-record">
      <div>
        <h2>
          <button type="button" className="hlt-plain-button hlt-stretched" onClick={onOpen}>
            {record.name}
          </button>
        </h2>
        {text.detail && <p>{text.detail}</p>}
        {text.lines.map((line) => (
          <p key={line} className="hlt-muted hlt-small">
            {line}
          </p>
        ))}
      </div>
      <ChevronRight size={18} aria-hidden="true" />
    </li>
  );
}
function RecordDetail({
  kind,
  record,
  onEdit,
  onClose,
}: {
  kind: ClinicalKind;
  record: ClinicalRecord;
  onEdit(): void;
  onClose(): void;
}) {
  return (
    <HealthSheet title={record.name} onClose={onClose}>
      <dl className="hlt-facts">
        <div>
          <dt>{kind === "immunisations" ? "Received" : "Recorded"}</dt>
          <dd>{record.date ? dateText(record.date) : "No date"}</dd>
        </div>
        {record.note && (
          <div>
            <dt>Notes</dt>
            <dd>{record.note}</dd>
          </div>
        )}
      </dl>
      <div className="hlt-form-actions">
        <Button variant="outline" disabled={!record.etag} onClick={onEdit}>
          Edit {SINGULAR[kind]}
        </Button>
      </div>
    </HealthSheet>
  );
}
type Open =
  | { mode: "new" }
  | { mode: "detail"; iri: string }
  // The version that was opened, so a change made elsewhere meanwhile is refused, not overwritten.
  | { mode: "edit"; record: ClinicalRecord };
export function RecordsView({ kind }: { kind: ClinicalKind }) {
  return kind === "medications" ? <Medications /> : <Records kind={kind} />;
}
function Medications() {
  const doses = useDoses();
  return <Records kind="medications" doses={doses} />;
}
function Records({
  kind,
  doses,
}: {
  kind: ClinicalKind;
  doses?: ReturnType<typeof useDoses> | undefined;
}) {
  const state = useRecords(kind);
  const { invalidate, clock } = useHealth();
  const [open, setOpen] = useState<Open | null>(null);
  const title = TITLES[kind];
  const singular = SINGULAR[kind];
  const close = () => setOpen(null);
  const records = state.status === "ready" || state.status === "empty" ? state.data : [];
  const selected =
    open?.mode === "detail" ? records.find((record) => record.iri === open.iri) : undefined;
  const describe = (record: ClinicalRecord): CardText => {
    if (kind !== "medications")
      return {
        detail: record.date ? dateText(record.date) : "",
        lines: [record.note].filter(Boolean),
      };
    const current = isCurrent(record, clock);
    const next = current ? nextDose(record, clock) : null;
    const week = current
      ? adherenceText(adherence(record, doses?.doses ?? [], clock), clock)
      : null;
    return {
      detail: [record.dose, scheduleText(record)].filter(Boolean).join(" · "),
      lines: current
        ? [
            next
              ? `Next: ${momentLabel(next, clock)}`
              : followsSchedule(record)
                ? ""
                : UNKNOWN_TIME,
            week ?? "",
          ].filter(Boolean)
        : [`Ended ${dateText(record.endDate as string)}`],
    };
  };
  const list = (items: readonly ClinicalRecord[], label: string) => (
    <ul className="hlt-records" aria-label={label}>
      {items.map((record) => (
        <RecordCard
          key={record.iri}
          record={record}
          text={describe(record)}
          onOpen={() => setOpen({ mode: "detail", iri: record.iri })}
        />
      ))}
    </ul>
  );
  // Newest first where the date is the point; medicines stay in name order.
  const ordered =
    kind === "medications"
      ? records.filter((record) => isCurrent(record, clock))
      : [...records].sort((a, b) => b.date.localeCompare(a.date));
  const past = kind === "medications" ? records.filter((record) => !isCurrent(record, clock)) : [];
  return (
    <div className="hlt-page hlt-narrow">
      <header className="hlt-page-header">
        <h1>{title}</h1>
        <Button onClick={() => setOpen({ mode: "new" })}>
          <Plus size={16} aria-hidden="true" />
          Add {singular}
        </Button>
      </header>
      {state.status === "loading" ? (
        <LoadingSkeleton preset="list" label={`Loading ${title.toLowerCase()}`} />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : state.status === "empty" ? (
        <EmptyState
          title={`No ${title.toLowerCase()} yet`}
          body={
            kind === "medications"
              ? "Add one to be reminded when it's due and keep track of what you've taken."
              : kind === "conditions"
                ? "Keep a note of anything a new doctor would ask about."
                : "Keep the dates of your vaccines in one place."
          }
          primaryAction={<Button onClick={() => setOpen({ mode: "new" })}>Add {singular}</Button>}
        />
      ) : (
        <>
          {ordered.length > 0 && list(ordered, title)}
          {past.length > 0 && (
            <section>
              <h2>Past medications</h2>
              {list(past, "Past medications")}
            </section>
          )}
          {kind === "medications" && (
            <p className="hlt-muted hlt-small">
              Reminders follow the schedule you enter. They aren't dosage advice.
            </p>
          )}
        </>
      )}
      {open?.mode === "new" && <RecordSheet kind={kind} onClose={close} />}
      {open?.mode === "edit" && <RecordSheet kind={kind} record={open.record} onClose={close} />}
      {selected &&
        (doses ? (
          <MedicationDetail
            record={selected}
            doses={doses}
            onEdit={() => setOpen({ mode: "edit", record: selected })}
            onClose={close}
          />
        ) : (
          <RecordDetail
            kind={kind}
            record={selected}
            onEdit={() => setOpen({ mode: "edit", record: selected })}
            onClose={close}
          />
        ))}
    </div>
  );
}
