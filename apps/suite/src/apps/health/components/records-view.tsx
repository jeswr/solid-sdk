// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { ChevronRight, Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { encodeRef } from "@/lib/refs";
import { allergyWarnings } from "../lib/data/allergies";
import { adherence, dosesToday, isCurrent } from "../lib/data/doses";
import {
  type ClinicalKind,
  type ClinicalRecord,
  followsSchedule,
  nextDose,
} from "../lib/data/records";
import { dateText, momentLabel, timeLabel } from "../lib/format";
import { useDoses } from "../state/doses";
import { useHealth, useRecords } from "../state/health-context";
import { Allergies } from "./allergies";
import { type AllergyState, useAllergies } from "./allergy-check";
import { asNeeded, lastTaken, takenText } from "./as-needed";
import { DoseReview, LastLoadedMedicines } from "./dose-row";
import { HealthSheet } from "./health-sheet";
import { adherenceText, MedicationDetail, scheduleText, UNKNOWN_TIME } from "./medication-detail";
import { DOSE_TIMES, RecordSheet, SINGULAR } from "./record-sheet";

const TITLES = {
  medications: "Medicines",
  conditions: "Conditions",
  immunisations: "Immunisations",
};
/** The button that opens a record, which gets focus back when the record is closed. */
const cardId = (iri: string) => `hlt-record-${encodeRef(iri)}`;
interface CardText {
  detail: string;
  lines: string[];
  warnings?: string[];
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
          <button
            type="button"
            id={cardId(record.iri)}
            aria-describedby={text.warnings?.length ? `${cardId(record.iri)}-allergy` : undefined}
            className="hlt-plain-button hlt-stretched"
            onClick={onOpen}
          >
            {record.name}
          </button>
        </h2>
        {!!text.warnings?.length && (
          <div className="hlt-warning" id={`${cardId(record.iri)}-allergy`}>
            {text.warnings.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}
        {text.detail && <p>{text.detail}</p>}
        {text.lines.map((line) => (
          <p key={line} className="hlt-muted hlt-small">
            {line}
          </p>
        ))}
      </div>
      <ChevronRight className="suite-rtl-mirror" size={18} aria-hidden="true" />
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
    <HealthSheet title={record.name} returnTo={cardId(record.iri)} onClose={onClose}>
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
  | { mode: "detail"; ref: string }
  // The version that was opened, so a change made elsewhere meanwhile is refused, not overwritten.
  | { mode: "edit"; record: ClinicalRecord };
export function RecordsView({ kind }: { kind: ClinicalKind }) {
  const state = useRecords(kind, kind === "medications");
  return kind === "medications" ? (
    <Medications state={state} />
  ) : (
    <Records kind={kind} state={state} />
  );
}
function Medications({ state }: { state: ReturnType<typeof useRecords> }) {
  const doses = useDoses(state);
  const allergies = useAllergies();
  return <Records kind="medications" state={state} doses={doses} allergies={allergies} />;
}
function Records({
  kind,
  state,
  doses,
  allergies,
}: {
  kind: ClinicalKind;
  state: ReturnType<typeof useRecords>;
  allergies?: AllergyState;
  doses?: ReturnType<typeof useDoses> | undefined;
}) {
  const { invalidate, clock } = useHealth();
  // Search opens the record it found.
  const asked = useSearchParams().get("open");
  const router = useRouter();
  const [open, setOpen] = useState<Open | null>(asked ? { mode: "detail", ref: asked } : null);
  // A search made on this page can ask for another one.
  const [answered, setAnswered] = useState(asked);
  if (asked !== answered) {
    setAnswered(asked);
    if (asked) setOpen({ mode: "detail", ref: asked });
  }
  const title = TITLES[kind];
  const singular = SINGULAR[kind];
  const close = () => {
    setOpen(null);
    if (asked) router.replace(`/health/${kind}`, { scroll: false });
  };
  const records = state.status === "ready" || state.status === "empty" ? state.data : [];
  const selected =
    open?.mode === "detail"
      ? records.find((record) => encodeRef(record.iri) === open.ref)
      : undefined;
  // A link can outlive its record, or the record be deleted elsewhere while it is open.
  const gone = open?.mode === "detail" && !selected;
  const describe = (record: ClinicalRecord): CardText => {
    if (kind !== "medications")
      return {
        detail: record.date ? dateText(record.date) : "",
        lines: [record.note].filter(Boolean),
      };
    const current = isCurrent(record, clock);
    const next = current && doses?.doses ? nextDose(record, clock, doses.doses) : null;
    // Before the next one: a dose that is waiting. Only once it is known what was taken.
    const due = doses?.doses
      ? dosesToday([record], doses.doses, clock).find(({ state }) => state === "due")
      : undefined;
    const week = current
      ? adherenceText(adherence(record, doses?.doses ?? [], clock), clock)
      : null;
    return {
      warnings: allergyWarnings(allergies?.items ?? [], [record.name]),
      detail: [record.dose, scheduleText(record)].filter(Boolean).join(" · "),
      lines: current
        ? [
            asNeeded(record)
              ? doses?.doses
                ? takenText(lastTaken(record, doses.doses), clock)
                : doses?.status === "error"
                  ? "Couldn't load the last dose."
                  : "Loading doses…"
              : "",
            current && due ? `Due today at ${timeLabel(due.scheduledAt)}` : "",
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
          onOpen={() => setOpen({ mode: "detail", ref: encodeRef(record.iri) })}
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
        <Button className="hlt-main-action" onClick={() => setOpen({ mode: "new" })}>
          <Plus size={16} aria-hidden="true" />
          <span>Add {singular}</span>
        </Button>
      </header>
      {doses?.stale && <LastLoadedMedicines />}
      {allergies && <Allergies state={allergies} />}
      {doses && state.status !== "loading" && <DoseReview entries={doses.review} now={clock} />}
      {state.status === "loading" ? (
        <LoadingSkeleton preset="list" label={`Loading ${title.toLowerCase()}`} />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : gone ? (
        <p role="status" className="hlt-info-note">
          That {singular} is no longer in Health.
        </p>
      ) : null}
      {state.status === "empty" ? (
        <EmptyState
          title={`No ${title.toLowerCase()} yet`}
          body={
            kind === "medications"
              ? `Keep track of what you've taken. ${DOSE_TIMES}`
              : kind === "conditions"
                ? "Keep a note of anything a new doctor would ask about."
                : "Keep the dates of your vaccines in one place."
          }
          primaryAction={<Button onClick={() => setOpen({ mode: "new" })}>Add {singular}</Button>}
        />
      ) : state.status === "ready" ? (
        <>
          {ordered.length > 0 && list(ordered, title)}
          {past.length > 0 && (
            <section>
              <h2>Past medicines</h2>
              {list(past, "Past medicines")}
            </section>
          )}
          {kind === "medications" && (
            <p className="hlt-muted hlt-small">{DOSE_TIMES} Your schedule isn't dosage advice.</p>
          )}
        </>
      ) : null}
      {open?.mode === "new" && <RecordSheet kind={kind} onClose={close} />}
      {open?.mode === "edit" && (
        <RecordSheet
          kind={kind}
          record={open.record}
          returnTo={cardId(open.record.iri)}
          onClose={close}
        />
      )}
      {selected &&
        (doses ? (
          <MedicationDetail
            record={selected}
            allergies={allergies}
            doses={doses}
            returnTo={cardId(selected.iri)}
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
