// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { Button } from "@jeswr/suite-ui";
import { FileJson } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { allergySummary } from "../lib/data/allergies";
import { schedule } from "../lib/data/export";
import {
  type HealthFile,
  previewHealthFile,
  type RestoreProgress,
  saveHealthFile,
} from "../lib/data/fhir-import";
import { dateText } from "../lib/format";
import { useHealth } from "../state/health-context";
import { useMedicineCheck } from "./allergy-check";
import { Outcome } from "./import-progress";

const numberOf = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;
const initial = { added: 0, kept: 0, full: 0 };
function result({ added, kept, full }: RestoreProgress) {
  return [
    `Added ${numberOf(added, "item")}.`,
    kept ? `${kept.toLocaleString()} left unchanged.` : "",
    full ? `No room for ${numberOf(full, "reading")} in the month.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function RecordList({ records }: { records: HealthFile["records"] }) {
  const [shown, setShown] = useState(25);
  return (
    <>
      <ul>
        {records.slice(0, shown).map(({ kind, draft, id }) => (
          <li key={`${kind}-${id}`}>
            <strong>{draft.name}</strong> · {dateText(draft.date)}
            {draft.endDate && ` to ${dateText(draft.endDate)}`}
            {kind === "medications" &&
              (draft.frequency === "other" ? (
                <div>
                  {draft.dose}
                  <p className="hlt-warning">
                    No dose times will be set. Check the directions in Medicines.
                  </p>
                </div>
              ) : (
                <div>
                  {[draft.dose, schedule(draft)].filter(Boolean).join(", ")}
                  {draft.firstDoseAt && (
                    <p>
                      First dose at{" "}
                      {draft.firstDoseAt.toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: draft.timeZone,
                      })}{" "}
                      ({draft.timeZone})
                    </p>
                  )}
                </div>
              ))}
          </li>
        ))}
      </ul>
      {shown < records.length && (
        <Button variant="outline" size="sm" onClick={() => setShown(shown + 25)}>
          Show more records
        </Button>
      )}
    </>
  );
}

const Preview = memo(function Preview({ file }: { file: HealthFile }) {
  const { readings, records, conflictingMedicines, unsupported, doses, workouts } = file;
  const leftOut = [
    doses && numberOf(doses, "logged dose"),
    workouts && numberOf(workouts, "workout"),
    unsupported && numberOf(unsupported, "unrecognised item"),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="hlt-import-preview">
      <h3>In this file</h3>
      <dl>
        <div>
          <dt>Readings</dt>
          <dd>{readings.length.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Medicines</dt>
          <dd>
            {records.filter((item) => item.kind === "medications").length +
              conflictingMedicines.length}
          </dd>
        </div>
        <div>
          <dt>Conditions</dt>
          <dd>{records.filter((item) => item.kind === "conditions").length}</dd>
        </div>
        <div>
          <dt>Immunisations</dt>
          <dd>{records.filter((item) => item.kind === "immunisations").length}</dd>
        </div>
      </dl>
      {file.allergies && (
        <details open>
          <summary>Allergies and intolerances ({file.allergies.length})</summary>
          <p>Existing reactions keep your latest edits, including status and notes.</p>
          {file.allergies.map((item) => (
            <p key={allergySummary(item, true)}>{allergySummary(item, true)}</p>
          ))}
        </details>
      )}
      {leftOut && <p>Left out — {leftOut}.</p>}
      {conflictingMedicines.length > 0 && (
        <section aria-labelledby="hlt-prescription-review">
          <h3 id="hlt-prescription-review">Medicines left out for review</h3>
          <p>
            These prescriptions have the same name and start date but different instructions or end
            dates. Check them before adding them separately in Medicines.
          </p>
          <RecordList records={conflictingMedicines} />
        </section>
      )}
      {records.length > 0 && (
        <details open={records.length <= 10}>
          <summary>Check names and dates</summary>
          <RecordList records={records} />
        </details>
      )}
      <p>Matching readings and records with the same name and date stay as they are.</p>
    </div>
  );
});

export function FhirImport() {
  const { store, session, mutate } = useHealth();
  const [chosen, setFile] = useState<HealthFile | null>(null);
  const reading = useRef(0);
  const [includeMedicines, setIncludeMedicines] = useState(false);
  const [phase, setPhase] = useState<
    "idle" | "reading" | "preview" | "saving" | "stopping" | "stopped" | "error" | "done"
  >("idle");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(initial);
  const active = useRef<AbortController>(null);
  useEffect(() => () => active.current?.abort(), []);
  const busy = phase === "saving" || phase === "stopping";
  const hasMedicines = chosen?.records.some((item) => item.kind === "medications");
  const check = useMedicineCheck(
    chosen?.records.filter((item) => item.kind === "medications").map((item) => item.draft.name) ??
      [],
    chosen?.allergies,
  );
  const absence = chosen?.allergies?.find((item) => item.kind === "none");
  const reactions = check.allergies.items.some((item) => item.kind !== "none");
  const withheld = absence && (reactions || check.allergies.loading || check.allergies.incomplete);
  const file = useMemo(() => {
    if (!withheld || !chosen) return chosen;
    const { allergies: _, ...rest } = chosen;
    return rest;
  }, [chosen, withheld]);
  const selected = useMemo(
    () => file?.records.filter((item) => item.kind !== "medications" || includeMedicines) ?? [],
    [file, includeMedicines],
  );
  const count = (file?.readings.length ?? 0) + selected.length + (file?.allergies?.length ?? 0);
  const review = file?.conflictingMedicines.length
    ? ` ${numberOf(file.conflictingMedicines.length, "prescription")} left out for review.`
    : "";
  const choose = async (next?: File) => {
    if (!next || busy) return;
    const attempt = ++reading.current;
    check.reset();
    setProgress(initial);
    setIncludeMedicines(false);
    setFile(null);
    setError("");
    setPhase("reading");
    if (next.size > 64_000_000) {
      setError("Choose a file up to 64 MB. You can export a shorter date range.");
      setPhase("idle");
      return;
    }
    try {
      const json = await next.text();
      if (attempt !== reading.current) return;
      setFile(previewHealthFile(json));
      setPhase("preview");
    } catch {
      if (attempt !== reading.current) return;
      setError(
        "Choose a JSON file exported by Health. Other FHIR files aren’t supported. Nothing was saved.",
      );
      setPhase("idle");
    }
  };
  const save = async () => {
    if (!file || !count || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress(initial);
    setError("");
    setPhase("saving");
    try {
      if (includeMedicines && !(await check.check())) {
        setPhase("preview");
        return;
      }
      await mutate(
        () =>
          saveHealthFile(
            store,
            session.webId,
            { ...file, records: selected },
            setProgress,
            controller.signal,
          ),
        undefined,
        true,
      );
      setPhase("done");
    } catch (cause) {
      if (controller.signal.aborted && cause === controller.signal.reason) setPhase("stopped");
      else {
        setPhase("error");
        setError(
          "Couldn’t confirm the last save. Check your connection and private access. You can retry without adding the same item twice.",
        );
      }
    } finally {
      active.current = null;
    }
  };
  return (
    <section className="hlt-panel hlt-import-card" aria-labelledby="hlt-fhir-title">
      <div className="hlt-import-icon">
        <FileJson size={24} aria-hidden="true" />
      </div>
      <h2 id="hlt-fhir-title">Health FHIR file</h2>
      <p className="hlt-muted">
        Restore readings, medicines, conditions, immunisations and allergies from your own Health
        export. Check that the file is yours.
      </p>
      <label htmlFor="hlt-fhir-file" className="hlt-file-label">
        Choose a Health FHIR file
      </label>
      <input
        type="file"
        id="hlt-fhir-file"
        accept=".json,application/json,application/fhir+json"
        disabled={busy}
        onClick={(event) => {
          event.currentTarget.value = "";
        }}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <p role="status" aria-atomic="true" aria-label="FHIR preview status">
        {phase === "reading"
          ? "Checking your file…"
          : phase === "preview" && file
            ? file.readings.length + file.records.length + (file.allergies?.length ?? 0) === 0
              ? review || "Nothing in this file can be restored."
              : `${numberOf(count, "item")} selected.${review}`
            : ""}
      </p>
      {file && phase !== "done" && (
        <>
          <Preview file={file} />
          {(hasMedicines || absence) && check.notice}
          {absence && reactions && (
            <p role="status">
              You have recorded reactions. The file’s statement from {dateText(absence.date)} will
              be left out.
            </p>
          )}
          {hasMedicines && (
            <>
              <p>
                Logged doses aren’t restored. Check the medicines, times and doses before adding
                them to your summary.
              </p>
              <label className="hlt-check" htmlFor="hlt-include-medicines">
                <input
                  id="hlt-include-medicines"
                  type="checkbox"
                  checked={includeMedicines}
                  disabled={busy}
                  onChange={(event) => setIncludeMedicines(event.target.checked)}
                />
                Include these medicines and dose times
              </label>
            </>
          )}
          {includeMedicines && check.message}
          {busy ? (
            <>
              <Outcome>
                {phase === "stopping"
                  ? "Stopping after this save…"
                  : `${progress.added + progress.kept + progress.full} of ${count} checked. Keep this page open.`}
              </Outcome>
              <Button
                variant="outline"
                disabled={phase === "stopping"}
                onClick={() => {
                  setPhase("stopping");
                  active.current?.abort();
                }}
              >
                Stop import
              </Button>
            </>
          ) : (
            <>
              {(phase === "stopped" || phase === "error") && (
                <Outcome>
                  {phase === "stopped" && "Import stopped. "}
                  {result(progress)}
                </Outcome>
              )}
              <Button disabled={count === 0} onClick={save}>
                {phase === "error"
                  ? "Retry import"
                  : check.unverified && includeMedicines
                    ? "Import without check"
                    : `Import ${numberOf(count, "item")}`}
              </Button>
            </>
          )}
        </>
      )}
      {phase === "done" && <Outcome>{result(progress) + review}</Outcome>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
