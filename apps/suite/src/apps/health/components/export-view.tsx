// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { FileJson, LockKeyhole } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { IncompleteAllergies } from "../lib/data/allergies";
import { presetStart } from "../lib/data/appointment";
import {
  AllergyStatusRequired,
  civilToday,
  EARLIEST_EXPORT_DATE,
  type ExportCounts,
  type ExportLeftOut,
  exportHealth,
  exportRange,
} from "../lib/data/export";
import { FhirExportError } from "../lib/fhir";
import { useHealth } from "../state/health-context";
import { AppointmentSummary } from "./appointment-summary";

const RANGE_ERROR = "range";
const plural = (count: number, noun: string, many = `${noun}s`) =>
  `${count} ${count === 1 ? noun : many}`;

export function ExportView() {
  const { store, clock, pending } = useHealth();
  const zone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const today = civilToday(clock, zone);
  const [includeAllergyNotes, setIncludeAllergyNotes] = useState(false);
  const [from, setFrom] = useState(() => presetStart("1y", today));
  const [to, setTo] = useState(today);
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [result, setResult] = useState<{ counts: ExportCounts; skipped: ExportLeftOut }>();
  // `attempt` remounts the alert so a repeated message is announced again.
  const [error, setError] = useState<{ text: string; kind: string; attempt: number }>();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const fail = (text: string, kind = "export") => {
    setError((current) => ({ text, kind, attempt: (current?.attempt ?? 0) + 1 }));
    setPhase("error");
  };
  const run = async () => {
    if (phase === "working") return;
    setResult(undefined);
    let range: ReturnType<typeof exportRange>;
    try {
      range = exportRange(from, to, zone);
    } catch (cause) {
      fail((cause as Error).message, RANGE_ERROR);
      return;
    }
    setError(undefined);
    setPhase("working");
    try {
      const exported = await exportHealth(store, range, {
        clock: () => new Date(),
        uuid: () => crypto.randomUUID(),
        // Includes readings still saving; if one then fails, the file still has the user's entry.
        unsaved: pending,
        includeAllergyNotes,
      });
      const url = URL.createObjectURL(new Blob([exported.json], { type: "application/fhir+json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `health-${from}-to-${to}.fhir.json`;
      document.body.append(link);
      link.click();
      link.remove();
      // Safari can cancel a download whose URL is revoked straight away.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setResult({ counts: exported.counts, skipped: exported.skipped });
      setIncludeAllergyNotes(false);
      setPhase("done");
    } catch (cause) {
      if (cause instanceof AllergyStatusRequired) fail(cause.message);
      else if (cause instanceof IncompleteAllergies)
        fail("Couldn't read every allergy. Check the list in Medicines. No file was made.");
      else if (cause instanceof FhirExportError && cause.code === "TOO_MANY_RECORDS")
        fail("That's too many readings for one file. Choose a shorter date range.", RANGE_ERROR);
      else if (cause instanceof FhirExportError)
        fail(
          "Some of your health data couldn't be converted to FHIR, so no file was made. A reading, workout, medicine, condition or immunisation may be missing a name or have an unusual value.",
        );
      else fail("Couldn't export your health data. Check your connection and try again.");
    }
  };
  const skips = result
    ? [
        result.skipped.unpairedBloodPressure &&
          `${plural(result.skipped.unpairedBloodPressure, "blood pressure reading")} without a matching systolic or diastolic value`,
        result.skipped.undatedRecords &&
          `${plural(result.skipped.undatedRecords, "medicine, condition or immunisation", "medicines, conditions or immunisations")} without a date`,
        result.skipped.unnamedDoses &&
          `${plural(result.skipped.unnamedDoses, "dose")} of a deleted medicine`,
        result.skipped.untimedWorkouts &&
          `${plural(result.skipped.untimedWorkouts, "workout")} without a start and end time`,
        result.skipped.otherUnit &&
          `${plural(result.skipped.otherUnit, "reading")} in a unit that Health can't convert`,
      ].filter((value): value is string => Boolean(value))
    : [];
  return (
    <div className="hlt-page hlt-export">
      <header className="hlt-page-header">
        <div>
          <h1>Export</h1>
          <p className="hlt-muted">Take your records to an appointment or another health app.</p>
        </div>
      </header>
      <AppointmentSummary />
      <section className="hlt-panel hlt-import-card hlt-export-card" aria-labelledby="hlt-fhir">
        <div className="hlt-import-icon">
          <FileJson size={24} aria-hidden="true" />
        </div>
        <h2 id="hlt-fhir">File for another health app</h2>
        <p className="hlt-muted">
          This FHIR R4 file has readings, sleep, workouts and logged doses for these dates, plus
          medicines, conditions, immunisations and current allergy information. It includes allergy
          notes only if you choose them below. Other notes, routes, goals and your diary stay out.
        </p>
        <div className="hlt-export-dates">
          <div>
            <label htmlFor={fromId}>From</label>
            <Input
              id={fromId}
              type="date"
              disabled={phase === "working"}
              value={from}
              min={EARLIEST_EXPORT_DATE}
              max={to}
              aria-invalid={error?.kind === RANGE_ERROR || undefined}
              aria-describedby={error?.kind === RANGE_ERROR ? errorId : undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor={toId}>To</label>
            <Input
              id={toId}
              type="date"
              disabled={phase === "working"}
              value={to}
              min={from}
              max={today}
              aria-invalid={error?.kind === RANGE_ERROR || undefined}
              aria-describedby={error?.kind === RANGE_ERROR ? errorId : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
        <label className="hlt-check">
          <input
            type="checkbox"
            checked={includeAllergyNotes}
            disabled={phase === "working"}
            onChange={(event) => setIncludeAllergyNotes(event.target.checked)}
          />
          Include allergy notes in this file
        </label>
        <Button aria-disabled={phase === "working" || undefined} onClick={() => void run()}>
          {phase === "working" ? "Preparing file…" : "Download FHIR file"}
        </Button>
        <div role="status" aria-atomic="true">
          {phase === "done" && result && (
            <div className="hlt-import-preview">
              <h3>Download ready</h3>
              <dl>
                <div>
                  <dt>Readings, sleep and workouts</dt>
                  <dd>{result.counts.observations}</dd>
                </div>
                <div>
                  <dt>Medicines</dt>
                  <dd>{result.counts.medications}</dd>
                </div>
                <div>
                  <dt>Doses</dt>
                  <dd>{result.counts.doses}</dd>
                </div>
                <div>
                  <dt>Conditions</dt>
                  <dd>{result.counts.conditions}</dd>
                </div>
                <div>
                  <dt>Immunisations</dt>
                  <dd>{result.counts.immunisations}</dd>
                </div>
                {result.counts.allergies && (
                  <div>
                    <dt>Allergy records</dt>
                    <dd>{result.counts.allergies}</dd>
                  </div>
                )}
              </dl>
              {skips.length > 0 && (
                <>
                  <p className="hlt-muted hlt-small">Left out:</p>
                  <ul className="hlt-muted hlt-small">
                    {skips.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
        {error && (
          <p key={error.attempt} id={errorId} role="alert" className="hlt-export-error">
            {error.text}
          </p>
        )}
      </section>
      <p className="hlt-bottom-note">
        <LockKeyhole size={16} aria-hidden="true" />
        Both are made on this device. Nothing is sent anywhere else. They contain personal health
        information, so share them with care.
      </p>
    </div>
  );
}
