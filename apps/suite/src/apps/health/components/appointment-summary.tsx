// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, ErrorState, Input, LoadingSkeleton, Textarea } from "@jeswr/suite-ui";
import { Printer } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { nativeTarget } from "@/components/native-offline-notice";
import { formatDays } from "@/lib/dates";
import { lookUpAccount } from "@/lib/profile/display-name";
import { setDocumentTitle } from "@/shell/lib/document-title";
import { IncompleteAllergies } from "../lib/data/allergies";
import {
  appointment,
  loadAppointment,
  type Preset,
  presetStart,
  symptomSummary,
} from "../lib/data/appointment";
import { civilToday, EARLIEST_EXPORT_DATE, exportRange } from "../lib/data/export";
import { localZone } from "../lib/diary-time";
import type { Range } from "../lib/model";
import { useDiary } from "../state/diary-context";
import { useHealth, useHealthResource } from "../state/health-context";
import { AppointmentShare } from "./appointment-share";
import { AppointmentSheet, emptyParts, PARTS, type Part } from "./appointment-sheet";
import { useHealthDraft } from "./unsaved";

const PRESETS = [
  ["30d", "Last 30 days"],
  ["3m", "Last 3 months"],
  ["1y", "Last year"],
  ["own", "Own dates"],
] as const;
const never = () => false;
interface Dates {
  from: string;
  to: string;
}
/** The dates as a range, or why they can't be one. */
function rangeOf({ from, to }: Dates): { range: Range } | { error: string } {
  try {
    return { range: exportRange(from, to, localZone()) };
  } catch (cause) {
    return { error: (cause as Error).message };
  }
}
/** The name on the reader's own profile. Without one the page simply has no name. */
function useOwnName(): string | undefined {
  const { session } = useHealth();
  const [name, setName] = useState<string>();
  useEffect(() => {
    let live = true;
    void lookUpAccount(session, session.webId).then((account) => {
      if (live) setName(account.name);
    });
    return () => {
      live = false;
    };
  }, [session]);
  return name;
}
/** Prints under a name of its own, which is what the browser offers to save a PDF as. */
function printAs(title: string) {
  const before = document.title;
  const restore = () => setDocumentTitle(before);
  addEventListener("afterprint", restore, { once: true });
  setDocumentTitle(title);
  window.print();
}
function Preview({
  range,
  dates,
  include,
  questions,
}: {
  range: Range;
  dates: Dates;
  include: ReadonlySet<Part>;
  questions: string;
}) {
  const { store, clock, invalidate, revision, saving } = useHealth();
  const sheet = useRef<HTMLElement>(null);
  const name = useOwnName();
  const start = range.start.getTime();
  const end = range.end.getTime();
  const loader = useCallback(
    async () => ({
      start,
      end,
      revision,
      records: await loadAppointment(store, { start: new Date(start), end: new Date(end) }),
    }),
    [store, start, end, revision],
  );
  const state = useHealthResource(loader, never);
  const diary = useDiary(range);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  // Withdraw stale share and print targets immediately, including an absence
  // statement while a newly reported allergy is still being read.
  const records =
    !saving && loaded?.revision === revision && loaded.start === start && loaded.end === end
      ? loaded.records
      : null;
  const data = useMemo(
    () => records && appointment(records, { start: new Date(start), end: new Date(end) }, clock),
    [records, start, end, clock],
  );
  const wantsDiary = include.has("symptoms");
  const entries =
    diary.state.status === "ready" || diary.state.status === "empty" ? diary.state.data : null;
  const symptoms = useMemo(() => symptomSummary(entries ?? []), [entries]);
  if (state.status === "error" || (wantsDiary && diary.state.status === "error"))
    return (
      <ErrorState
        error="unreachable"
        actions={{
          retry: () => {
            invalidate();
            diary.retry();
          },
        }}
      >
        <p>
          {state.status === "error" && state.error instanceof IncompleteAllergies
            ? "Couldn't read every allergy. Check the list in Medicines before sharing a summary."
            : "Couldn't read everything for this summary, so nothing is shown."}
        </p>
      </ErrorState>
    );
  if (!data || (wantsDiary && !entries))
    return <LoadingSkeleton preset="detail" label="Putting your summary together" />;
  const missing = emptyParts(include, data, symptoms);
  return (
    <>
      <div className="hlt-visit-actions">
        <AppointmentShare sheet={sheet} />
        {nativeTarget() ? (
          <p>To print this or save it as a PDF, open the suite in a browser.</p>
        ) : (
          <Button onClick={() => printAs(`Health summary ${dates.from} to ${dates.to}`)}>
            <Printer size={16} aria-hidden="true" />
            Print or save as PDF
          </Button>
        )}
        <p role="status" className="hlt-muted hlt-small">
          Summary for {formatDays(dates.from, dates.to)}.
          {missing.length > 0 && ` Nothing recorded, so left out: ${missing.join(", ")}.`}
        </p>
      </div>
      <AppointmentSheet
        sheetRef={sheet}
        data={data}
        symptoms={symptoms}
        unreadDiary={diary.failures.length}
        include={include}
        name={name}
        dates={dates}
        questions={questions}
        now={clock}
      />
    </>
  );
}
export function AppointmentSummary() {
  const { clock } = useHealth();
  const today = civilToday(clock, localZone());
  const [preset, setPreset] = useState<Preset | "own">("3m");
  const [own, setOwn] = useState<Dates>({ from: "", to: "" });
  const [include, setInclude] = useState<ReadonlySet<Part>>(
    // Notes were written for the reader alone, so they are only printed when asked for.
    () =>
      new Set(
        PARTS.map(([part]) => part).filter((part) => part !== "notes" && part !== "allergyNotes"),
      ),
  );
  const [questions, setQuestions] = useState("");
  useHealthDraft(questions.length > 0);
  const id = useId();
  const dates = preset === "own" ? own : { from: presetStart(preset, today), to: today };
  const chosen = rangeOf(dates);
  const invalid = "error" in chosen;
  const dateField = (label: string, key: keyof Dates) => (
    <div>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <Input
        id={`${id}-${key}`}
        type="date"
        value={own[key]}
        min={key === "to" ? own.from : EARLIEST_EXPORT_DATE}
        max={key === "from" ? own.to : today}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => setOwn({ ...own, [key]: event.target.value })}
      />
    </div>
  );
  return (
    <>
      <section
        id="appointment"
        className="hlt-panel hlt-import-card hlt-export-card"
        aria-labelledby={`${id}-title`}
      >
        <h2 id={`${id}-title`}>Summary for an appointment</h2>
        <p className="hlt-muted">
          A short page to show, print or save as a PDF. It says what you recorded, and doesn't judge
          it.
        </p>
        <fieldset className="hlt-ranges hlt-visit-presets" aria-label="Dates">
          {PRESETS.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={preset === value ? "secondary" : "ghost"}
              aria-pressed={preset === value}
              onClick={() => {
                // Own dates start from the ones on show.
                if (value === "own" && preset !== "own") setOwn(dates);
                setPreset(value);
              }}
            >
              {label}
            </Button>
          ))}
        </fieldset>
        {preset === "own" && (
          <div className="hlt-export-dates">
            {dateField("First day", "from")}
            {dateField("Last day", "to")}
          </div>
        )}
        {invalid && (
          <p id={`${id}-error`} role="alert" className="hlt-export-error">
            {chosen.error}
          </p>
        )}
        <fieldset className="hlt-visit-include">
          <legend>What to include</legend>
          {PARTS.map(([part, label]) => (
            <label key={part} className="hlt-check">
              <input
                type="checkbox"
                checked={include.has(part)}
                disabled={part === "allergyNotes" && !include.has("allergies")}
                onChange={(event) => {
                  const next = new Set(include);
                  if (event.target.checked) next.add(part);
                  else {
                    next.delete(part);
                    if (part === "allergies") next.delete("allergyNotes");
                  }
                  setInclude(next);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="hlt-visit-ask">
          <label htmlFor={`${id}-ask`}>Things I want to ask (optional)</label>
          <Textarea
            id={`${id}-ask`}
            value={questions}
            aria-describedby={`${id}-ask-help`}
            onChange={(event) => setQuestions(event.target.value)}
          />
          <p id={`${id}-ask-help`} className="hlt-muted hlt-small">
            Included when you share or print. Health forgets your questions when you leave Export.
          </p>
        </div>
      </section>
      {"range" in chosen && (
        <Preview range={chosen.range} dates={dates} include={include} questions={questions} />
      )}
    </>
  );
}
