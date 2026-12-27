// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import {
  Activity,
  ChevronRight,
  Dumbbell,
  Scale,
  Target,
  Thermometer,
  Utensils,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { dateLocale } from "@/lib/dates";
import {
  buildDashboard,
  cardsToShow,
  type DashboardCard,
  dashboardRange,
} from "../lib/data/dashboard";
import type { DiaryDraft } from "../lib/data/diary";
import type { Goals, StoredGoals } from "../lib/data/goals";
import { highlights } from "../lib/data/highlights";
import { loadSummaryReadings } from "../lib/data/opening";
import { weeklyTotals } from "../lib/data/workout-stats";
import { diaryDay } from "../lib/diary-time";
import {
  changeText,
  dayLabel,
  durationText,
  readingText,
  unitText,
  valueText,
  whenLabel,
} from "../lib/format";
import type { WorkoutSummary } from "../lib/model";
import { useDiaryMode } from "../state/diary-mode-context";
import { useGoals } from "../state/goals";
import { useHealth, useHealthResource } from "../state/health-context";
import { DiaryCard } from "./diary-card";
import { DiarySheet } from "./diary-sheet";
import { Progress, WeeklyExercise } from "./goal-progress";
import { GoalsSheet } from "./goals-sheet";
import { useMeasurement } from "./health-app";
import { MedicationToday } from "./medication-today";
import { DayLine, PressureBars, WeekBars } from "./summary-charts";
import { UnitNote } from "./unit-note";
import { UnitsButton } from "./units-button";
import { WorkoutSheet } from "./workout-sheet";

const HOUR = 3600;
const neverEmpty = () => false;
const NO_WORKOUTS: WorkoutSummary[] = [];

export function trendText(change: number | null) {
  if (change === null) return "Not enough readings to compare weeks yet";
  // A percent or two is noise, not news.
  if (Math.abs(change) < 2) return "About the same as the week before";
  return `${Math.abs(change).toFixed(0)}% ${change > 0 ? "higher" : "lower"} than the week before`;
}

function StepsToday({ card, goal }: { card: DashboardCard; goal: number | undefined }) {
  const add = useMeasurement();
  const steps = card.today;
  return (
    <div className="hlt-today-tile">
      <h3>
        <Link href="/health/m/steps">Steps today</Link>
      </h3>
      {steps === null ? (
        <>
          <p>Nothing recorded yet</p>
          <Button size="sm" variant="outline" onClick={() => add("steps")}>
            Add steps
          </Button>
        </>
      ) : (
        <>
          <p className="hlt-big-number">{valueText("steps", steps)}</p>
          {goal && <Progress value={steps} goal={goal} label="Steps goal" />}
          <p className="hlt-muted hlt-small">
            {goal
              ? steps >= goal
                ? `Goal of ${valueText("steps", goal)} reached`
                : `${valueText("steps", goal - steps)} to go to ${valueText("steps", goal)}`
              : card.average !== null
                ? `${valueText("steps", card.average)} a day this past week`
                : "No goal set"}
          </p>
        </>
      )}
    </div>
  );
}
function SleepToday({ card, goal }: { card: DashboardCard; goal: number | undefined }) {
  const add = useMeasurement();
  // Hours were divided from whole seconds, and don't multiply back to exactly the same number.
  const seconds = card.today === null ? null : Math.round(card.today * HOUR);
  return (
    <div className="hlt-today-tile">
      <h3>
        <Link href="/health/m/sleep">Sleep last night</Link>
      </h3>
      {seconds === null ? (
        <>
          <p>Nothing recorded yet</p>
          <Button size="sm" variant="outline" onClick={() => add("sleep")}>
            Add sleep
          </Button>
        </>
      ) : (
        <>
          <p className="hlt-big-number">{durationText(seconds)}</p>
          {goal && <Progress value={seconds} goal={goal} label="Sleep goal" />}
          <p className="hlt-muted hlt-small">
            {goal
              ? seconds >= goal
                ? `Goal of ${durationText(goal)} reached`
                : `${durationText(goal - seconds)} under your ${durationText(goal)} goal`
              : card.average !== null
                ? `${durationText(card.average * HOUR)} a night this past week`
                : "No goal set"}
          </p>
        </>
      )}
    </div>
  );
}
function QuickLog() {
  const add = useMeasurement();
  const mode = useDiaryMode();
  const [entry, setEntry] = useState<DiaryDraft["kind"] | null>(null);
  const [workout, setWorkout] = useState(false);
  return (
    <section className="hlt-quick" aria-label="Log something">
      <Button variant="outline" onClick={() => add("weight")}>
        <Scale size={18} aria-hidden="true" />
        Weight
      </Button>
      <Button variant="outline" onClick={() => add("blood-pressure")}>
        <Activity size={18} aria-hidden="true" />
        Blood pressure
      </Button>
      <Button variant="outline" disabled={mode.loading} onClick={() => setEntry("meal")}>
        <Utensils size={18} aria-hidden="true" />
        Meal
      </Button>
      <Button variant="outline" disabled={mode.loading} onClick={() => setEntry("symptom")}>
        <Thermometer size={18} aria-hidden="true" />
        Symptom
      </Button>
      <Button variant="outline" onClick={() => setWorkout(true)}>
        <Dumbbell size={18} aria-hidden="true" />
        Workout
      </Button>
      {workout && <WorkoutSheet onClose={() => setWorkout(false)} />}
      {entry && <DiarySheet key={entry} kind={entry} onClose={() => setEntry(null)} />}
    </section>
  );
}
function Reading({ card }: { card: DashboardCard }) {
  const { latest, id } = card;
  if (!latest) return null;
  if (id === "blood-pressure") {
    const reading = card.pressure.at(-1);
    return (
      <>
        {valueText("systolic", latest.value)} /{" "}
        {reading?.diastolic == null ? "—" : valueText("diastolic", reading.diastolic)}{" "}
        <span>mmHg</span>
      </>
    );
  }
  if ((id === "steps" || id === "sleep") && card.average !== null)
    return (
      <>
        {id === "sleep" ? durationText(card.average * HOUR) : valueText("steps", card.average)}{" "}
        <span>{id === "sleep" ? "a night" : "a day"}</span>
      </>
    );
  return (
    <>
      {valueText(card.kinds[0], latest.value)} <span>{unitText(card.kinds[0])}</span>
    </>
  );
}
function caption(card: DashboardCard, now: Date) {
  if (!card.latest) return "";
  if (card.id === "steps" && card.average !== null) return "Average of the last 7 full days";
  if (card.id === "sleep" && card.average !== null) return "Average of the last 7 nights";
  return whenLabel(card.latest, now);
}
function Chart({ card, goals, now }: { card: DashboardCard; goals: Goals; now: Date }) {
  const kind = card.kinds[0];
  if (card.id === "steps" || card.id === "sleep")
    return (
      <WeekBars
        days={card.week}
        kind={kind}
        now={now}
        partial={card.id === "steps"}
        goal={
          card.id === "steps"
            ? goals.steps
            : goals.sleep === undefined
              ? undefined
              : goals.sleep / HOUR
        }
      />
    );
  if (card.id === "blood-pressure") return <PressureBars readings={card.pressure} now={now} />;
  return <DayLine days={card.id === "heartRate" ? card.week : card.month} kind={kind} now={now} />;
}
/** A percentage says nothing sensible about a temperature, or about a percentage. */
const NO_TREND: ReadonlySet<DashboardCard["id"]> = new Set([
  "blood-pressure",
  "temperature",
  "oxygen",
  "height",
]);
function trend(card: DashboardCard) {
  if (NO_TREND.has(card.id)) return null;
  if (card.id === "weight" || card.id === "glucose") {
    const { average, previousAverage } = card;
    if (average === null || previousAverage === null) return null;
    const difference = changeText(card.id, average - previousAverage);
    return difference
      ? `${difference} ${average > previousAverage ? "higher" : "lower"} than the week before`
      : "Same as the week before";
  }
  return trendText(card.change);
}
function TrendCard({ card, goals, now }: { card: DashboardCard; goals: Goals; now: Date }) {
  const add = useMeasurement();
  const text = trend(card);
  return (
    <article className="hlt-metric-card" data-testid={`health-card-${card.id}`}>
      <Link className="hlt-card-link" href={`/health/m/${card.id}`}>
        <h3>{card.label}</h3>
        <ChevronRight className="suite-rtl-mirror" size={18} aria-hidden="true" />
      </Link>
      {card.latest ? (
        <>
          <p className="hlt-big-number">
            <Reading card={card} />
          </p>
          <p className="hlt-muted hlt-small">{caption(card, now)}</p>
          {card.id === "weight" && goals.weight && (
            <p className="hlt-small">Target weight {readingText("weight", goals.weight)}</p>
          )}
          <Chart card={card} goals={goals} now={now} />
          {text && <p className="hlt-trend-copy">{text}</p>}
        </>
      ) : (
        <div className="hlt-card-empty">
          <p className="hlt-muted">No readings in the last two months.</p>
          <Button size="sm" variant="outline" onClick={() => add(card.id)}>
            Add {card.label.toLowerCase()}
          </Button>
        </div>
      )}
    </article>
  );
}
export function Dashboard() {
  const { store, invalidate, pending, clock, acknowledge, opening } = useHealth();
  const { goals, stored, load: loadGoals, save: saveGoals } = useGoals();
  const [editingGoals, setEditingGoals] = useState<StoredGoals | null>(null);
  const asked = useSearchParams().get("open") === "goals";
  const router = useRouter();
  useEffect(() => {
    if (!asked || !stored || editingGoals) return;
    setEditingGoals(stored);
    router.replace("/health", { scroll: false });
  }, [asked, stored, editingGoals, router]);
  const day = diaryDay(clock);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new day needs a new window
  const loader = useCallback(
    () => opening.take("readings", () => loadSummaryReadings(store)),
    [store, day, opening],
  );
  const state = useHealthResource(loader, neverEmpty);
  const loadWorkouts = useCallback(
    () => opening.take("workouts", () => store.loadWorkouts()),
    [store, opening],
  );
  const workoutState = useHealthResource(loadWorkouts, neverEmpty);
  const read = state.status === "ready" || state.status === "empty" ? state.data : null;
  const loaded = read?.entries ?? null;
  const workouts =
    workoutState.status === "ready" || workoutState.status === "empty"
      ? workoutState.data
      : NO_WORKOUTS;
  useEffect(() => {
    if (loaded) acknowledge(loaded, true);
  }, [loaded, acknowledge]);
  // The minute clock can trail a reading saved a moment ago.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new reading is judged against the time it arrived
  const now = useMemo(() => new Date(), [clock, loaded, pending, workouts]);
  const cards = useMemo(() => {
    if (!loaded) return null;
    const { start } = dashboardRange(now);
    const entries = new Map(loaded.map((entry) => [entry.iri, entry]));
    for (const entry of pending)
      if (entry.at >= start && entry.at <= now) entries.set(entry.iri, entry);
    return buildDashboard([...entries.values()], now);
  }, [loaded, pending, now]);
  const facts = cards ? highlights(cards, goals, workouts, now) : [];
  const card = (id: DashboardCard["id"]) => cards?.find((entry) => entry.id === id);
  const steps = card("steps");
  const sleep = card("sleep");
  return (
    <div className="hlt-page hlt-summary">
      <header>
        <p className="hlt-muted">
          {now.toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" })}
        </p>
        <h1>Summary</h1>
      </header>
      <div className="hlt-today">
        <MedicationToday />
        <section className="hlt-panel" aria-label={dayLabel(now, now)}>
          <div className="hlt-section-heading">
            <h2>Activity and sleep</h2>
            <button
              type="button"
              className="hlt-text-button"
              disabled={!stored}
              onClick={() => setEditingGoals(stored)}
            >
              <Target size={16} aria-hidden="true" />
              {Object.keys(goals).length ? "Goals" : "Set goals"}
            </button>
          </div>
          {state.status === "loading" ? (
            <LoadingSkeleton count={1} label="Loading today" />
          ) : steps && sleep ? (
            <div className="hlt-today-tiles">
              <StepsToday card={steps} goal={goals.steps} />
              <SleepToday card={sleep} goal={goals.sleep} />
            </div>
          ) : (
            <p className="hlt-muted">Couldn't load today's readings.</p>
          )}
          {workoutState.status === "ready" || workoutState.status === "empty" ? (
            <WeeklyExercise
              seconds={weeklyTotals(workouts, now, 1)[0]?.seconds ?? 0}
              goal={goals.weeklyExercise}
              summary
            />
          ) : (
            goals.weeklyExercise &&
            workoutState.status === "error" && (
              <p className="hlt-muted">Couldn't load this week's workouts.</p>
            )
          )}
        </section>
      </div>
      <QuickLog />
      {facts.length > 0 && (
        <section aria-labelledby="hlt-highlights">
          <h2 id="hlt-highlights">Highlights</h2>
          <ul className="hlt-highlights">
            {facts.map((fact) => (
              <li key={fact.id}>
                <Link href={fact.href}>
                  <strong>{fact.text}</strong>
                  <span className="hlt-muted">{fact.detail}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="hlt-trends">
        <div className="hlt-section-heading">
          <h2 id="hlt-trends">Trends</h2>
          <UnitsButton />
        </div>
        {state.status === "loading" ? (
          <LoadingSkeleton preset="grid" label="Loading metrics" />
        ) : !cards ? (
          <ErrorState error="unreachable" actions={{ retry: invalidate }} />
        ) : cards.every(({ latest }) => !latest) ? (
          <EmptyState
            title="No readings in the last two months"
            body="Log a reading above, or bring in what you have from Apple Health or a spreadsheet."
            primaryAction={
              <Button asChild>
                <Link href="/health/import">Import readings</Link>
              </Button>
            }
          />
        ) : (
          <div className="hlt-metric-grid">
            {cardsToShow(cards).map((entry) => (
              <TrendCard key={entry.id} card={entry} goals={goals} now={now} />
            ))}
          </div>
        )}
        <UnitNote count={read?.leftOut ?? 0} />
      </section>
      <DiaryCard />
      {editingGoals && (
        <GoalsSheet
          stored={editingGoals}
          load={loadGoals}
          save={saveGoals}
          onClose={() => setEditingGoals(null)}
        />
      )}
    </div>
  );
}
