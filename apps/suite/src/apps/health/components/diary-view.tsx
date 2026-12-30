// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RotateCw,
  Thermometer,
  Utensils,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { type DiaryDraft, type DiaryEntry, diaryLabel } from "../lib/data/diary";
import { commonMeals, repeatMeal } from "../lib/data/diary-insights";
import { scheduledDoses } from "../lib/data/doses";
import { diaryDay, diaryWeek, shift } from "../lib/diary-time";
import { capital, dayLabel, durationText, shortDay, spanLabel, timeLabel } from "../lib/format";
import { useAskedEntry, useDiary } from "../state/diary-context";
import { useDiaryMode } from "../state/diary-mode-context";
import { useHealth, useRecords } from "../state/health-context";
import { DiaryModeSettings } from "./diary-mode-settings";
import { DiaryReadNote } from "./diary-read-note";
import { DiarySheet } from "./diary-sheet";

type Meal = Extract<DiaryEntry, { kind: "meal" }>;
const NO_ENTRIES: readonly DiaryEntry[] = [];
const COMMON_DAYS = 28;

/** Meals eaten often, each a tap away from being logged again now. */
function CommonMeals({ onRepeat }: { onRepeat(meal: Meal): void }) {
  const { clock } = useHealth();
  const day = diaryDay(clock);
  const range = useMemo(() => {
    const today = new Date(`${day}T12:00:00`);
    return { start: shift(today, 1 - COMMON_DAYS), end: shift(today, 1) };
  }, [day]);
  const { state } = useDiary(range);
  const entries = state.status === "ready" ? state.data : NO_ENTRIES;
  const meals = useMemo(() => commonMeals(entries), [entries]);
  if (!meals.length) return null;
  return (
    <section className="hlt-again" aria-labelledby="hlt-again">
      <h2 id="hlt-again">Log again</h2>
      <div>
        {meals.map((meal) => (
          <Button
            key={meal.url}
            size="sm"
            variant="outline"
            aria-label={`Log ${diaryLabel(meal)} again now`}
            onClick={() => onRepeat(meal)}
          >
            <RotateCw size={14} aria-hidden="true" />
            <span>{diaryLabel(meal)}</span>
          </Button>
        ))}
      </div>
    </section>
  );
}
function DiaryRow({
  entry,
  disabled,
  onOpen,
}: {
  entry: DiaryEntry;
  disabled: boolean;
  onOpen(): void;
}) {
  const Icon = entry.kind === "meal" ? Utensils : Thermometer;
  const label = diaryLabel(entry);
  const details =
    entry.kind === "meal"
      ? [entry.tags.join(", ")]
      : [
          entry.severity === null ? "Severity not recorded" : `Severity ${entry.severity}/10`,
          entry.durationMinutes === null ? "" : durationText(entry.durationMinutes * 60),
        ];
  return (
    <article
      className="hlt-diary-entry"
      id={`diary-${encodeRef(entry.url)}`}
      tabIndex={-1}
      data-kind={entry.kind}
    >
      <time dateTime={entry.at.toISOString()}>{timeLabel(entry.at)}</time>
      <span className="hlt-diary-icon">
        <Icon size={16} aria-hidden="true" />
        <span className="sr-only">{entry.kind === "meal" ? "Meal" : "Symptom"}</span>
      </span>
      <div>
        {/* Named for the entry; the button inside says what pressing it does. */}
        <h3 aria-label={capital(label)}>
          {entry.readOnly ? (
            capital(label)
          ) : (
            <button
              type="button"
              className="hlt-plain-button hlt-stretched"
              disabled={disabled}
              aria-label={`Edit ${label}`}
              onClick={onOpen}
            >
              {capital(label)}
            </button>
          )}
        </h3>
        <p className="hlt-muted hlt-small">{details.filter(Boolean).join(" · ")}</p>
        {entry.note && <p className="hlt-diary-note hlt-small">{entry.note}</p>}
        {entry.readOnly && (
          <p className="hlt-muted hlt-small">
            Logged in the Coeliac app. Who can see it is set there, not checked here.
          </p>
        )}
      </div>
    </article>
  );
}
/** A calendar of prescribed times, separate from diary observations and actual dose logs. */
function DiaryMedicines({ start, end }: { start: Date; end: Date }) {
  const records = useRecords("medications");
  const { clock } = useHealth();
  if (records.status !== "ready") return null;
  const slots = records.data
    .flatMap((record) => scheduledDoses(record, [], start, end, clock))
    .sort((a, b) => +a.scheduledAt - +b.scheduledAt);
  if (!slots.length) return null;
  return (
    <details className="hlt-panel">
      <summary>Medicine schedule this week</summary>
      <p>
        Planned times. <Link href="/health/medications">See the doses you logged</Link>
      </p>
      <ul aria-label="Medicine schedule">
        {slots.map(({ record, scheduledAt }) => (
          <li key={`${record.iri} ${+scheduledAt}`}>
            {dayLabel(scheduledAt, clock)}, {timeLabel(scheduledAt)} · {record.name}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function DiaryView() {
  const { clock } = useHealth();
  const query = useSearchParams();
  const asked = query.get("open");
  const { answer, retry: lookAgain } = useAskedEntry(asked);
  const found = answer?.status === "ready" ? answer.data : null;
  const router = useRouter();
  // An entry that was asked for is shown in its own week.
  const queryDate = found ? diaryDay(found.at) : query.get("date");
  const queryMode = query.get("mode");
  const mode = useDiaryMode();
  const modeUnavailable = mode.loading;
  const { forVisit } = mode;
  useEffect(() => {
    if (queryMode === "coeliac") forVisit();
  }, [queryMode, forVisit]);
  const [navigation, setNavigation] = useState({ date: queryDate, offset: 0 });
  const offset = navigation.date === queryDate ? navigation.offset : 0;
  const setOffset = (change: number) => setNavigation({ date: queryDate, offset: offset + change });
  useEffect(() => {
    setNavigation({ date: queryDate, offset: 0 });
  }, [queryDate]);
  const [filters, setFilters] = useState<string[]>([]);
  const [form, setForm] = useState<{ kind: DiaryDraft["kind"]; entry?: DiaryEntry } | null>(null);
  const [failure, setFailure] = useState("");
  const range = diaryWeek(clock, queryDate, offset);
  const { start, end } = range;
  const last = new Date(end.getTime() - 1);
  const { state, busy, save, remove, failures, retry } = useDiary(range);
  const entries = state.status === "ready" || state.status === "empty" ? state.data : [];
  const tags = [
    ...new Set(entries.flatMap((entry) => (entry.kind === "meal" ? entry.tags : []))),
  ].sort();
  const selectedKinds = filters.filter((value) => value === "meal" || value === "symptom");
  const selectedTags = filters
    .filter((value) => value.startsWith("tag:"))
    .map((value) => value.slice(4));
  const visible = entries.filter(
    (entry) =>
      entry.at >= start &&
      entry.at < end &&
      (!selectedKinds.length || selectedKinds.includes(entry.kind)) &&
      (!selectedTags.length ||
        (entry.kind === "meal" && selectedTags.some((tag) => entry.tags.includes(tag)))),
  );
  const days = [...new Set(visible.map((entry) => diaryDay(entry.at)))];
  const anchorEntries = visible.map((entry) => entry.url).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry focus only when the loaded entry set or navigation changes
  useEffect(() => {
    const focusAnchor = () => {
      if (state.status !== "ready") return;
      const id = window.location.hash.slice(1);
      if (!id.startsWith("diary-")) return;
      const target = document.getElementById(id);
      if (!target) return;
      target.scrollIntoView?.({ block: "center" });
      target.focus({ preventScroll: true });
    };
    focusAnchor();
    window.addEventListener("hashchange", focusAnchor);
    return () => window.removeEventListener("hashchange", focusAnchor);
  }, [state.status, queryDate, anchorEntries]);
  const shownFor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: an address opens its entry once, when its week is there
  useEffect(() => {
    if (!asked) shownFor.current = null;
    if (!asked || !found || modeUnavailable || shownFor.current === asked) return;
    if (state.status !== "ready") return;
    shownFor.current = asked;
    const row = document.getElementById(`diary-${encodeRef(found.url)}`);
    row?.scrollIntoView?.({ block: "center" });
    // Where focus goes back to when the entry is closed.
    (row?.querySelector("button") ?? row)?.focus({ preventScroll: true });
    if (!found.readOnly)
      setForm({ kind: found.kind, entry: entries.find(({ url }) => url === found.url) ?? found });
  }, [asked, found, modeUnavailable, state.status]);
  const closeForm = () => {
    setForm(null);
    // The address then says which week it is, and going back to it doesn't open the entry again.
    if (asked)
      router.replace(`/health/diary${queryDate ? `?date=${queryDate}` : ""}`, { scroll: false });
  };
  const repeat = (meal: Meal) => {
    closeForm();
    setFailure("");
    void save(
      repeatMeal(meal, new Date(Math.floor(Date.now() / 60000) * 60000)),
      crypto.randomUUID(),
    ).catch(() =>
      setFailure(`Couldn't log ${diaryLabel(meal)}. Check your connection and try again.`),
    );
  };
  const drop = (entry: DiaryEntry) => {
    closeForm();
    setFailure("");
    void remove(entry).catch(() =>
      setFailure(
        "Couldn't delete this entry. It may have changed elsewhere; review the refreshed diary and try again.",
      ),
    );
  };
  const options = [
    { id: "meal", label: "Meals" },
    { id: "symptom", label: "Symptoms" },
    ...tags.map((tag) => ({ id: `tag:${tag}`, label: tag })),
  ];
  const latestWeek = diaryDay(last) >= diaryDay(clock);
  // Someone with intolerance tracking on for this visit, or a problem to fix, sees it first.
  const settingsFirst = mode.visitOnly || !!mode.error || mode.readError;
  const editing = form?.entry;
  return (
    <div className="hlt-page hlt-narrow">
      <header className="hlt-page-header">
        <h1>Diary</h1>
        <div className="hlt-diary-actions">
          <Button
            className="hlt-main-action"
            disabled={modeUnavailable}
            onClick={() => setForm({ kind: "meal" })}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Log meal</span>
          </Button>
          <Button
            disabled={modeUnavailable}
            variant="outline"
            onClick={() => setForm({ kind: "symptom" })}
          >
            <Plus size={16} aria-hidden="true" />
            Log symptom
          </Button>
        </div>
      </header>
      {settingsFirst && <DiaryModeSettings />}
      <CommonMeals onRepeat={repeat} />
      <div className="hlt-week">
        <section className="hlt-week-nav" aria-label="Diary date range">
          <Button variant="ghost" size="sm" aria-label="Previous week" onClick={() => setOffset(1)}>
            <ChevronLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
          </Button>
          <p role="status">{spanLabel(start, last, clock)}</p>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Next week"
            disabled={latestWeek}
            onClick={() => setOffset(-1)}
          >
            <ChevronRight className="suite-rtl-mirror" size={20} aria-hidden="true" />
          </Button>
        </section>
        <Link
          href={mode.enabled ? "/health/diary/patterns?mode=coeliac" : "/health/diary/patterns"}
        >
          Patterns
        </Link>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {answer?.status === "empty" && (
        <p role="status" className="hlt-info-note">
          That entry is no longer in your diary.
        </p>
      )}
      {answer?.status === "error" && (
        <div role="alert">
          <p>Couldn't open that entry. Check your connection and try again.</p>
          <Button size="sm" variant="outline" onClick={lookAgain}>
            Try again
          </Button>
        </div>
      )}
      <DiaryMedicines start={start} end={end} />
      <DiaryReadNote count={failures.length} />
      {state.status === "loading" || answer?.status === "loading" ? (
        <LoadingSkeleton preset="list" label="Loading diary" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry }}>
          <p>Couldn't load your diary.</p>
        </ErrorState>
      ) : (
        <>
          {(entries.length > 0 || filters.length > 0) && (
            <fieldset className="hlt-filters" aria-label="Filter diary entries">
              {options.map(({ id, label }) => {
                const on = filters.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setFilters(on ? filters.filter((value) => value !== id) : [...filters, id])
                    }
                  >
                    {on && <Check size={14} aria-hidden="true" />}
                    {label}
                  </button>
                );
              })}
              {filters.length > 0 && (
                <button type="button" className="hlt-filters-clear" onClick={() => setFilters([])}>
                  Clear
                </button>
              )}
            </fieldset>
          )}
          {!visible.length ? (
            filters.length ? (
              <p className="hlt-muted">Nothing this week matches these filters.</p>
            ) : (
              <EmptyState
                title="Nothing logged this week"
                body="Note what you eat and how you feel, and patterns can start to show."
                primaryAction={
                  <Button disabled={modeUnavailable} onClick={() => setForm({ kind: "meal" })}>
                    Log meal
                  </Button>
                }
              />
            )
          ) : (
            days.map((day) => {
              const date = new Date(`${day}T12:00:00`);
              const near = dayLabel(date, clock);
              return (
                <section key={day} className="hlt-diary-day" aria-labelledby={`hlt-day-${day}`}>
                  <h2 id={`hlt-day-${day}`}>
                    {near}
                    {near !== shortDay(date, clock) && (
                      <span className="hlt-muted"> {shortDay(date, clock)}</span>
                    )}
                  </h2>
                  <ol className="hlt-diary-timeline">
                    {visible
                      .filter((entry) => diaryDay(entry.at) === day)
                      .map((entry) => (
                        <li key={entry.url}>
                          <DiaryRow
                            entry={entry}
                            disabled={modeUnavailable || busy.includes(entry.url)}
                            onOpen={() => setForm({ kind: entry.kind, entry })}
                          />
                        </li>
                      ))}
                  </ol>
                </section>
              );
            })
          )}
        </>
      )}
      {!settingsFirst && <DiaryModeSettings />}
      {form && !modeUnavailable && (
        <DiarySheet
          key={mode.trigger}
          {...form}
          onClose={closeForm}
          {...(editing ? { onDelete: () => drop(editing) } : {})}
          {...(editing?.kind === "meal" ? { onRepeat: () => repeat(editing) } : {})}
        />
      )}
    </div>
  );
}
