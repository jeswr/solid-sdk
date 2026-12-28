// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { MOST_IN_A_YEAR } from "../lib/data/apple-workouts";
import { MOST_A_DAY, MOST_IN_A_MONTH, MOST_STEPS, type WorkoutProgress } from "../lib/data/import";
import { CATALOGUE } from "../lib/data/metrics";
import type { MetricKind } from "../lib/model";

const many = (count: number) => `${count.toLocaleString()} ${count === 1 ? "reading" : "readings"}`;
type ByKind = Partial<Record<MetricKind, number>>;
/** Such as "502 heart rate and 1 sleep reading", with both halves of a blood pressure under it. */
function kindsText(counts: ByKind) {
  const found = CATALOGUE.flatMap(({ id, label, kinds }) => {
    const count = kinds.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
    const name = id === "steps" ? "step" : label.toLowerCase();
    return count ? [{ count, text: `${count.toLocaleString()} ${name}` }] : [];
  });
  const list = new Intl.ListFormat("en-GB").format(found.map(({ text }) => text));
  return `${list} ${found.at(-1)?.count === 1 ? "reading" : "readings"}`;
}
/** What an import did with the readings it didn't save, for people who import the same file again. */
export function ImportOutcome({
  known,
  leftOut,
  tooMany,
}: {
  known: number;
  leftOut: number;
  tooMany: ByKind;
}) {
  return (
    <>
      {known > 0 && (
        <p>
          {many(known)} {known === 1 ? "was" : "were"} already in Health.
        </p>
      )}
      {leftOut > 0 && (
        <p>
          {many(leftOut)} left out because you had deleted, corrected or moved{" "}
          {leftOut === 1 ? "it" : "them"}.
        </p>
      )}
      {Object.values(tooMany).some(Boolean) && (
        <p>
          {kindsText(tooMany)} not saved. A month in Health holds up to{" "}
          {MOST_IN_A_MONTH.toLocaleString()} readings: up to {MOST_STEPS.toLocaleString()} step
          counts, and each day up to {MOST_A_DAY.heartRate} heart rates, {MOST_A_DAY.glucose} blood
          glucose and {MOST_A_DAY.oxygen} blood oxygen readings.
          {Boolean(tooMany.steps) &&
            " Steps are saved from the start of a month, so its last days may have none."}
        </p>
      )}
    </>
  );
}
const workoutsIn = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "workout" : "workouts"}`;
/** The same for workouts, with how many were saved. */
export function WorkoutOutcome({
  workouts: { read, written, updated, known, leftOut, tooMany, routes },
}: {
  workouts: WorkoutProgress;
}) {
  if (!read) return null;
  return (
    <>
      <p>{workoutsIn(written)} saved.</p>
      {routes.linked > 0 && (
        <p>
          {routes.linked.toLocaleString()} {routes.linked === 1 ? "route" : "routes"} attached.
        </p>
      )}
      {routes.known > 0 && (
        <p>
          {routes.known.toLocaleString()} {routes.known === 1 ? "route" : "routes"} already
          attached.
        </p>
      )}
      {routes.leftOut > 0 && (
        <p>
          {routes.leftOut.toLocaleString()} {routes.leftOut === 1 ? "route" : "routes"} left out.
          Health can attach one readable route per workout.
        </p>
      )}
      {updated > 0 && (
        <p>
          Updated {updated.toLocaleString()} earlier {updated === 1 ? "workout" : "workouts"}.
        </p>
      )}
      {known > 0 && (
        <p>
          {workoutsIn(known)} {known === 1 ? "was" : "were"} already in Health.
        </p>
      )}
      {leftOut > 0 && (
        <p>
          {workoutsIn(leftOut)} left out because you had deleted {leftOut === 1 ? "it" : "them"}.
        </p>
      )}
      {tooMany > 0 && (
        <p>
          {workoutsIn(tooMany)} not saved. A year in Health holds up to{" "}
          {MOST_IN_A_YEAR.toLocaleString()} from Apple Health.
        </p>
      )}
    </>
  );
}
