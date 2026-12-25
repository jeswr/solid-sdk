// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { EMERGENCY_GUIDANCE } from "@jeswr/health-insights";
import { Button, EmptyState, ErrorState, Input, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { diaryPatterns, likelyDiaryTriggers } from "../lib/data/diary";
import { type CoOccurrence, strongestPatterns } from "../lib/data/diary-insights";
import { capital } from "../lib/format";
import { useDiary } from "../state/diary-context";
import { useDiaryMode } from "../state/diary-mode-context";
import { useHealth } from "../state/health-context";
import { CoeliacDiagnosis, CoeliacForm, useCoeliacDiagnosis } from "./coeliac-diagnosis";
import { DiaryReadNote } from "./diary-read-note";

const NO_ENTRIES: readonly never[] = [];
const words = (value: string) => value.replaceAll("-", " ");
const list = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
function patternText(row: CoOccurrence, hours: number) {
  return `You logged ${words(row.symptomType)} within ${hours} hours after ${row.followed} of ${row.meals} meals with ${list(row.foods)}, and after ${row.otherFollowed} of ${row.otherMeals} other meals.`;
}
export function DiaryPatterns() {
  const { state, failures, retry } = useDiary();
  const { clock } = useHealth();
  const mode = useDiaryMode();
  const diagnosis = useCoeliacDiagnosis();
  const diagnosed = diagnosis === "yes";
  const { forVisit } = mode;
  const coeliacVisit = useSearchParams().get("mode") === "coeliac";
  useEffect(() => {
    if (coeliacVisit) forVisit();
  }, [coeliacVisit, forVisit]);
  const [minimum, setMinimum] = useState("2"),
    [maximum, setMaximum] = useState("24");
  const [window, setWindow] = useState({ min: 2, max: 24 });
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const entries = state.status === "ready" || state.status === "empty" ? state.data : NO_ENTRIES;
  // The pairwise analysis reruns only when the entries, the window or the minute clock change,
  // not on every render (Diary F4). One time source serves the table and the likely triggers,
  // read when the entries change so a just-logged entry counts.
  const { rows, strongest, insights } = useMemo(() => {
    const now = new Date(Math.max(Date.now(), clock.getTime()));
    return {
      rows: diaryPatterns(entries, window.min, window.max, now),
      strongest: strongestPatterns(entries, window.min, window.max, now),
      insights: likelyDiaryTriggers(entries, now, { coeliacDiagnosed: diagnosed }),
    };
  }, [entries, window.min, window.max, clock, diagnosed]);
  // Emergency guidance does not depend on intolerance tracking (H6); the rest of the rails and
  // the ranked triggers belong to the tracking section.
  const safetyRails = mode.enabled
    ? // Advice for before a diagnosis waits until Health knows whether there is one.
      insights.safetyRails.filter(
        (rail) => rail.kind !== "pre-diagnosis-gluten" || diagnosis !== "loading",
      )
    : insights.safetyRails.filter((rail) => rail.kind === "emergency-anaphylaxis");
  const aboutGluten =
    mode.trigger === "gluten" ||
    entries.some(
      (entry) =>
        entry.kind === "meal" &&
        entry.exposures?.some(
          ({ trigger, exposureLevel }) => trigger === "gluten" && exposureLevel !== "absent",
        ),
    );
  const triggers = mode.enabled ? insights.suspicions : [];
  const ready = state.status !== "loading" && state.status !== "error";
  const rails = safetyRails.map((rail) =>
    rail.kind === "emergency-anaphylaxis" ? (
      <aside key={rail.kind} role="alert" aria-label="Medical emergency guidance">
        <h3>{EMERGENCY_GUIDANCE.title}</h3>
        <p>{EMERGENCY_GUIDANCE.intro}</p>
        <ul>
          {EMERGENCY_GUIDANCE.actions.map((action) => (
            <li key={action}>{action}</li>
          ))}
        </ul>
        <p>{EMERGENCY_GUIDANCE.note}</p>
      </aside>
    ) : (
      <aside key={rail.kind} role="note" aria-label="Safety information">
        <p>{rail.message}</p>
      </aside>
    ),
  );
  return (
    <div className="hlt-page hlt-narrow">
      <Link
        className="hlt-back"
        href={mode.enabled ? "/health/diary?mode=coeliac" : "/health/diary"}
      >
        <span className="suite-rtl-mirror">←</span> Diary
      </Link>
      <header>
        <h1>Patterns</h1>
        <p className="hlt-muted">
          What you logged after your meals. It is not a diagnosis or medical advice.
        </p>
      </header>
      <DiaryReadNote count={failures.length} />
      {!mode.enabled && ready && safetyRails.length > 0 && (
        <section aria-label="Safety information">{rails}</section>
      )}
      {mode.enabled && ready && (
        <section aria-label="Likely triggers">
          <h2>Likely triggers</h2>
          {rails}
          {aboutGluten && <CoeliacDiagnosis onAdd={() => setAdding(true)} />}
          <aside role="note" aria-label="Not medical advice">
            <p>
              This is information, not medical advice — decision support, not diagnosis. Always
              discuss anything here with your clinician.
            </p>
          </aside>
          <p>
            Ranked patterns from your logged exposures and symptoms. Counts include suspected
            exposures; they do not establish a cause. Emergency symptoms are excluded.
          </p>
          {triggers.length ? (
            <ol>
              {triggers.map((score) => (
                <li key={score.trigger}>
                  <h3>{score.trigger.replaceAll("-", " ")}</h3>
                  <p>
                    Symptoms followed {score.followedCount} of {score.exposureCount} exposures
                    within {score.lagWindowMin}–{score.lagWindowMax} hours. Evidence:{" "}
                    {score.attributedSymptomCount} symptom entries. Confidence: {score.confidence}.
                  </p>
                  <p>
                    {score.disclaimer}
                    {score.confounded
                      ? ` Shared with other triggers: ${score.confounders.join(", ")}.`
                      : ""}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p>No logged trigger exposures to compare yet.</p>
          )}
        </section>
      )}
      {state.status === "loading" ? (
        <LoadingSkeleton label="Loading diary patterns" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry }}>
          <p>Couldn't load diary patterns.</p>
        </ErrorState>
      ) : !rows.length ? (
        <EmptyState
          title="No patterns yet"
          body="Log meals and symptoms for a few days. A meal is counted once a full day has passed."
          primaryAction={
            <Button asChild>
              <Link href="/health/diary">Open your diary</Link>
            </Button>
          }
        />
      ) : (
        <>
          <section className="hlt-panel" aria-labelledby="hlt-strongest">
            <h2 id="hlt-strongest">What stands out</h2>
            {strongest.length ? (
              <ul className="hlt-strongest">
                {strongest.map((row) => (
                  <li key={`${row.symptomType} ${row.foods.join()}`}>
                    <strong>
                      {capital(words(row.symptomType))} more often after {list(row.foods)}
                    </strong>
                    <span className="hlt-muted">{patternText(row, window.max)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                Nothing stands out so far. A food needs at least four meals with it, and four
                without, before it is compared.
              </p>
            )}
            <p className="hlt-muted hlt-small">
              Foods eaten together, time of day and chance can all look like a pattern, so these
              counts do not show that a food caused a symptom.
            </p>
          </section>
          <details className="hlt-all-patterns" open={!!error || undefined}>
            <summary>Show all counts</summary>
            <form
              className="hlt-diary-window"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  if (!minimum.trim() || !maximum.trim()) throw new Error("missing");
                  diaryPatterns([], Number(minimum), Number(maximum), clock);
                  setWindow({ min: Number(minimum), max: Number(maximum) });
                  setError("");
                } catch {
                  setError("Enter a window from 0 to 168 hours, with the end after the start.");
                }
              }}
            >
              <div>
                <label htmlFor="hlt-pattern-min">From, hours after a meal</label>
                <Input
                  id="hlt-pattern-min"
                  type="number"
                  min={0}
                  max={168}
                  value={minimum}
                  onChange={(event) => setMinimum(event.target.value)}
                  aria-invalid={!!error}
                  aria-describedby={error ? "hlt-pattern-error" : undefined}
                />
              </div>
              <div>
                <label htmlFor="hlt-pattern-max">To, hours after a meal</label>
                <Input
                  id="hlt-pattern-max"
                  type="number"
                  min={0}
                  max={168}
                  value={maximum}
                  onChange={(event) => setMaximum(event.target.value)}
                  aria-invalid={!!error}
                  aria-describedby={error ? "hlt-pattern-error" : undefined}
                />
              </div>
              <Button type="submit" variant="outline">
                Update
              </Button>
            </form>
            {error && (
              <p role="alert" id="hlt-pattern-error">
                {error}
              </p>
            )}
            <p className="hlt-muted" role="status">
              Each meal counts once per food or tag, after its full {window.max} hours have passed.
              Entries you didn't log can change these counts.
            </p>

            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable table needs a keyboard scroll target on narrow screens. */}
            <section className="hlt-table-scroll" aria-label="Diary pattern counts" tabIndex={0}>
              <table className="hlt-table hlt-pattern-table">
                <caption>
                  Symptoms logged {window.min} to {window.max} hours after a meal
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Symptom</th>
                    <th scope="col">Food or tag</th>
                    <th scope="col">Meals followed by it</th>
                    <th scope="col">Meals not followed by it</th>
                    <th scope="col">Symptom entries</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.symptomType}:${row.kind}:${row.food}`}>
                      <th scope="row">{row.symptomType.replaceAll("-", " ")}</th>
                      <td>
                        {row.food} <span className="hlt-muted">({row.kind})</span>
                      </td>
                      <td>{row.followed}</td>
                      <td>{row.without}</td>
                      <td>{row.symptoms}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </details>
        </>
      )}
      {adding && <CoeliacForm onClose={() => setAdding(false)} />}
    </div>
  );
}
