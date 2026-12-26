// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { Dumbbell, Pencil, Plus, Route, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { decodeRef, encodeRef } from "@/lib/refs";
import { appleWorkoutPlace } from "../lib/data/apple-workouts";
import { deleteOwnWorkout, ownWorkoutId, UnansweredDeleteError } from "../lib/data/own-workouts";
import {
  metresOf,
  paceText,
  secondsOf,
  speedOf,
  splits,
  type Twin,
  twins,
  type WeekTotal,
  weeklyTotals,
  workoutKind,
  workoutName,
} from "../lib/data/workout-stats";
import {
  deleteWorkout,
  importedId,
  listWorkouts,
  loadWorkout,
  RouteRemovedError,
  restoreWorkout,
} from "../lib/data/workouts";
import { shift } from "../lib/diary-time";
import {
  climbIn,
  climbText,
  climbUnit,
  distanceIn,
  distanceText,
  distanceUnit,
  durationText,
  metresInUnit,
  momentLabel,
  spanLabel,
} from "../lib/format";
import type { WorkoutSummary } from "../lib/model";
import { useGoals } from "../state/goals";
import { useHealth, useHealthResource } from "../state/health-context";
import { useRouteMap, useShownWorkouts, WORKOUTS_AT_ONCE } from "../state/workout-list";
import { useSvgWidth } from "./charts";
import { WeeklyExercise } from "./goal-progress";
import { UnitsButton } from "./units-button";
import { WorkoutSheet } from "./workout-sheet";

const noWorkouts = (items: WorkoutSummary[]) => items.length === 0;
const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const wholeText = (value: number) => Math.round(value).toLocaleString();
function distance(item: WorkoutSummary) {
  const metres = metresOf(item);
  if (metres === null) return item.distance ?? "Not recorded";
  // What somebody typed is shown as they typed it; a track is only measured so well.
  if (item.gpx) return distanceText(metres);
  return metres < 1000 ? `${number(metres)} m` : distanceText(metres, 2);
}
function duration(item: WorkoutSummary) {
  const seconds = secondsOf(item);
  return seconds === null ? "Not recorded" : durationText(seconds);
}
function WeeklyDistance({ weeks, now }: { weeks: WeekTotal[]; now: Date }) {
  const latest = weeks.at(-1) as WeekTotal;
  // Weeks of yoga and weights have no distance to show, only time.
  const timed = weeks.every(({ metres }) => !metres) && weeks.some(({ seconds }) => seconds > 0);
  const amount = ({ metres, seconds }: WeekTotal) => (timed ? seconds : metres);
  const text = (week: WeekTotal) =>
    timed ? durationText(week.seconds) : distanceText(week.metres);
  const top = Math.max(...weeks.map(amount)) || 1;
  const span = (week: string) => {
    const start = new Date(`${week}T12:00:00`);
    return spanLabel(start, shift(start, 6), now);
  };
  return (
    <section className="hlt-panel hlt-weekly" aria-labelledby="hlt-weekly">
      <div>
        <h2 id="hlt-weekly">This week</h2>
        <p className="hlt-big-number">{text(latest)}</p>
        <p className="hlt-muted">
          {latest.count
            ? `${latest.count} ${latest.count === 1 ? "workout" : "workouts"}${timed ? "" : `, ${durationText(latest.seconds)}`}`
            : "No workouts yet"}
        </p>
        <UnitsButton />
      </div>
      <div
        className="hlt-bars"
        role="img"
        aria-label={`${timed ? "Time" : "Distance"} each week: ${weeks.map((week) => `${span(week.week)} ${text(week)}`).join(", ")}.`}
      >
        <div className="hlt-bars-plot">
          {weeks.map((week, index) => (
            <span key={week.week} className="hlt-bars-column">
              {amount(week) > 0 && (
                <span
                  className="hlt-bar"
                  data-partial={index === weeks.length - 1 || undefined}
                  style={{ height: `${Math.max(2, (amount(week) / top) * 82)}%` }}
                />
              )}
              <span
                className="hlt-pressure-value"
                style={{ bottom: `${(amount(week) / top) * 82}%` }}
              >
                {amount(week) > 0
                  ? timed
                    ? durationText(week.seconds)
                    : number(distanceIn(week.metres))
                  : ""}
              </span>
            </span>
          ))}
        </div>
        <div className="hlt-bars-days">
          {weeks.map(({ week }, index) => (
            <span key={week} data-today={index === weeks.length - 1 || undefined}>
              {index === weeks.length - 1
                ? "Now"
                : new Date(`${week}T12:00:00`).toLocaleDateString(dateLocale(), {
                    day: "numeric",
                    month: "short",
                  })}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
function WorkoutRow({ item, twin }: { item: WorkoutSummary; twin: Twin | undefined }) {
  const { store, clock } = useHealth();
  const row = useRef<HTMLLIElement>(null);
  const map = useRouteMap(item, row);
  const speed = speedOf(item);
  return (
    <li ref={row} className="hlt-workout">
      <span className="hlt-workout-route">
        {map ? (
          <RouteDrawing segments={map.segments} thumbnail />
        ) : map === null ? (
          <span className="hlt-workout-unread">The route couldn't be loaded.</span>
        ) : item.gpx ? (
          <Route size={20} aria-hidden="true" />
        ) : (
          <Dumbbell size={20} aria-hidden="true" />
        )}
      </span>
      <div>
        <h2>
          <Link className="hlt-stretched" href={`/health/w/${encodeRef(item.iri)}`}>
            {workoutName(item)}
          </Link>
        </h2>
        <p className="hlt-muted hlt-small">
          {[item.start ? momentLabel(item.start, clock) : "", item.name ? workoutKind(item) : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="hlt-workout-figures">
          {item.distance === undefined && secondsOf(item) !== null ? (
            <strong>{duration(item)}</strong>
          ) : (
            <>
              <strong>{distance(item)}</strong>
              <span>{duration(item)}</span>
            </>
          )}
          {speed && <span>{speed.text}</span>}
          {/* The climb is in the route, so its place is kept until that arrives. */}
          {item.gpx && (
            <span className="hlt-workout-climb">
              {map && map.climb !== null && `${climbText(map.climb)} climb`}
            </span>
          )}
        </p>
        {twin && <p className="hlt-muted hlt-small">{alsoText(twin.other, store.base)}</p>}
      </div>
    </li>
  );
}
function WorkoutList({ workouts }: { workouts: WorkoutSummary[] }) {
  const [shown, showMore] = useShownWorkouts();
  const together = useMemo(() => twins(workouts), [workouts]);
  const list = useRef<HTMLUListElement>(null);
  const first = useRef<number | null>(null);
  // The button moves down or goes away, so the keyboard carries on from the first new workout.
  useEffect(() => {
    if (first.current === null) return;
    list.current?.children[first.current]?.querySelector("a")?.focus();
    first.current = null;
  });
  const left = workouts.length - shown;
  return (
    <>
      <ul className="hlt-workouts" aria-label="Workouts" ref={list}>
        {workouts.slice(0, shown).map((item) => (
          <WorkoutRow key={item.iri} item={item} twin={together.get(item.iri)} />
        ))}
      </ul>
      {left > 0 && (
        <div className="hlt-workouts-more">
          <Button
            variant="outline"
            onClick={() => {
              first.current = shown;
              showMore();
            }}
          >
            Show {Math.min(left, WORKOUTS_AT_ONCE)} more
          </Button>
          <p className="hlt-muted hlt-small">
            Showing {shown.toLocaleString()} of {workouts.length.toLocaleString()} workouts
          </p>
        </div>
      )}
    </>
  );
}
export function WorkoutsView() {
  const { store, invalidate, clock } = useHealth();
  const { goals } = useGoals();
  const loader = useCallback(() => listWorkouts(store), [store]);
  const state = useHealthResource(loader, noWorkouts);
  const weeks =
    state.status === "ready" || state.status === "empty"
      ? weeklyTotals(state.data, new Date())
      : null;
  const [adding, setAdding] = useState(false);
  return (
    <div className="hlt-page hlt-narrow">
      <header className="hlt-page-header">
        <h1>Workouts</h1>
        <div className="hlt-diary-actions">
          <Button className="hlt-main-action" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden="true" />
            <span>Add workout</span>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/health/import">
              <Upload size={16} aria-hidden="true" />
              Import
            </Link>
          </Button>
        </div>
      </header>
      {adding && <WorkoutSheet onClose={() => setAdding(false)} />}
      {weeks && goals.weeklyExercise && (
        <div className="hlt-panel">
          <WeeklyExercise seconds={weeks.at(-1)?.seconds ?? 0} goal={goals.weeklyExercise} />
        </div>
      )}
      {state.status === "loading" ? (
        <LoadingSkeleton label="Loading workouts" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : state.status === "empty" ? (
        <EmptyState
          title="No workouts yet"
          body="Add one yourself, or import an Apple Health export, or a GPX file from a watch or running app to see its route, pace and climb."
          primaryAction={<Button onClick={() => setAdding(true)}>Add workout</Button>}
          secondaryAction={
            <Button variant="outline" asChild>
              <Link href="/health/import">Import workouts</Link>
            </Button>
          }
        />
      ) : (
        <>
          {weeks && <WeeklyDistance weeks={weeks} now={clock} />}
          <WorkoutList workouts={state.data} />
        </>
      )}
    </div>
  );
}
function Splits({ segments }: { segments: Parameters<typeof splits>[0] }) {
  const length = metresInUnit();
  const miles = distanceUnit() === "mi";
  const rows = splits(segments, length);
  if (!rows) return null;
  const paces = rows.map(({ metres, seconds }) => seconds / (metres / 1000));
  const slowest = Math.max(...paces);
  return (
    <section className="hlt-panel" aria-labelledby="hlt-splits">
      <h2 id="hlt-splits">{miles ? "Pace by mile" : "Pace by kilometre"}</h2>
      <table className="hlt-splits">
        <thead>
          <tr>
            <th scope="col">{miles ? "Mile" : "Km"}</th>
            <th scope="col">Pace</th>
            <th scope="col">Climb</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={String(index)}>
              <th scope="row">{row.metres === length ? index + 1 : number(row.metres / length)}</th>
              <td>
                <span
                  className="hlt-split-bar"
                  // The quicker the kilometre or mile, the shorter its bar.
                  style={{ width: `${((paces[index] as number) / slowest) * 100}%` }}
                >
                  {paceText(paces[index] as number)}
                </span>
              </td>
              <td>{climbText(row.climb)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
const notEmpty = () => false;
/** Where the other record of a workout comes from. */
function alsoText({ iri, gpx, source }: WorkoutSummary, base: string) {
  if (ownWorkoutId({ base }, { iri, gpx, source })) return "Also added by hand at the same time.";
  return gpx || !source
    ? "Also imported from a file at the same time."
    : `Also recorded by ${source} at the same time.`;
}
/** Says that a workout is there twice, and offers to delete the other one. */
function TwinNote({ twin: { other, once } }: { twin: Twin }) {
  const { store, clock } = useHealth();
  const own = ownWorkoutId(store, other) !== undefined;
  return (
    <section className="hlt-panel" aria-labelledby="hlt-twin">
      <h2 id="hlt-twin">{once ? "Recorded twice" : "Another at the same time"}</h2>
      <p>
        {alsoText(other, store.base)}{" "}
        {once
          ? "Your totals count it once."
          : "Your totals count both. If they are the same workout, delete one."}
      </p>
      <p>
        <Link href={`/health/w/${encodeRef(other.iri)}`}>{workoutName(other)}</Link>
        <span className="hlt-muted">
          {" · "}
          {[other.start ? momentLabel(other.start, clock) : "", duration(other)]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </p>
      {(own || importedId(store, other)) && (
        <DeleteWorkout
          workout={other}
          label={own ? "Delete the one added by hand" : "Delete the imported one"}
        />
      )}
    </section>
  );
}
/**
 * Deletes at once with an Undo, and goes back to the list. With a `label` it deletes another
 * workout than the page's own, which stays open.
 */
function DeleteWorkout({
  workout,
  label,
}: {
  workout: WorkoutSummary;
  label?: string | undefined;
}) {
  const { store, session, mutate } = useHealth();
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const own = ownWorkoutId(store, workout) !== undefined;
  const route = workout.gpx || appleWorkoutPlace(store, workout.iri);
  const bringBack = async (restore: () => Promise<void>) => {
    try {
      await mutate(restore, `“${workoutName(workout)}” is back`);
    } catch {
      toast.message("The workout isn't back yet", {
        // This holds the only copy.
        duration: Number.POSITIVE_INFINITY,
        action: { label: "Try again", onClick: () => void bringBack(restore) },
      });
    }
  };
  const remove = async () => {
    setDeleting(true);
    // The list first: this page has nothing to show once the workout is gone. If it can't be
    // deleted, Health's own message says so and the list still has it.
    // It takes this page's place, so that Back doesn't open a workout that isn't there.
    if (!label) router.replace("/health/workouts");
    const gone = await mutate(async () => {
      try {
        if (own) return { restore: await deleteOwnWorkout(store, workout) };
        const { id, xml, index } = await deleteWorkout(store, workout, session.fetch);
        return { restore: xml === null ? null : () => restoreWorkout(store, id, xml, index) };
      } catch (error) {
        // Health's own message would say that everything is as it was.
        if (error instanceof RouteRemovedError || error instanceof UnansweredDeleteError)
          return error;
        throw error;
      }
    }).catch(() => null);
    setDeleting(false);
    if (!gone) return;
    // The button goes with the workout.
    if (label) document.getElementById("main-content")?.focus();
    if (gone instanceof UnansweredDeleteError) {
      toast.error(gone.message, {
        // This holds what may be the only copy.
        duration: Number.POSITIVE_INFINITY,
        action: { label: "Keep it", onClick: () => void bringBack(gone.restore) },
      });
      return;
    }
    if (gone instanceof RouteRemovedError) {
      toast.error(gone.message, {
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: "Put the route back",
          onClick: () => void bringBack(() => restoreWorkout(store, gone.id, gone.xml, gone.index)),
        },
      });
      return;
    }
    const { restore } = gone;
    toast.success(`Deleted “${workoutName(workout)}”`, {
      duration: 8000,
      ...(restore && { action: { label: "Undo", onClick: () => void bringBack(restore) } }),
    });
  };
  return (
    <>
      <Button
        variant="outline"
        disabled={deleting}
        onClick={() => void remove()}
        aria-describedby={
          route ? (label ? "hlt-delete-other-route" : "hlt-delete-route") : undefined
        }
      >
        <Trash2 size={16} aria-hidden="true" />
        {deleting ? "Deleting…" : (label ?? "Delete")}
      </Button>
      {label && route && (
        <p className="hlt-muted hlt-small" id="hlt-delete-other-route">
          Deleting that workout also removes its route file, if any.
        </p>
      )}
    </>
  );
}
export function WorkoutView({ reference }: { reference: string }) {
  const { store, session, invalidate, clock } = useHealth();
  const [table, setTable] = useState(false);
  const [editing, setEditing] = useState(false);
  const loader = useCallback(async () => {
    const iri = decodeRef(reference);
    const all = await store.loadWorkouts();
    const workout = all.find((item) => item.iri === iri);
    if (!workout) return null;
    const detail = await loadWorkout(store, workout, session.fetch);
    return { ...detail, twin: twins(all).get(workout.iri) };
  }, [reference, store, session]);
  const state = useHealthResource(loader, notEmpty);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  const own = loaded !== null && ownWorkoutId(store, loaded.workout) !== undefined;
  const apple = loaded && appleWorkoutPlace(store, loaded.workout.iri);
  // Another app's workouts are its to change.
  const mine = own || (loaded !== null && importedId(store, loaded.workout) !== undefined);
  const speed = loaded && speedOf(loaded.workout);
  const climb = loaded?.route?.profile.some((point) => point.elevation !== null)
    ? climbText(loaded.route.elevationGain)
    : "Not recorded";
  return (
    <div className="hlt-page hlt-narrow">
      <Link href="/health/workouts" className="hlt-back">
        ← Workouts
      </Link>
      {state.status === "loading" ? (
        <>
          <h1>Workout</h1>
          <LoadingSkeleton preset="detail" label="Loading workout" />
        </>
      ) : state.status === "error" ? (
        <>
          <h1>Couldn't open this workout</h1>
          <ErrorState error="unreachable" actions={{ retry: invalidate }} />
        </>
      ) : !loaded ? (
        <>
          <h1>Workout not found</h1>
          <EmptyState
            title="This workout isn't here"
            body="Choose another workout from your list."
            primaryAction={
              <Button asChild>
                <Link href="/health/workouts">Go to workouts</Link>
              </Button>
            }
          />
        </>
      ) : (
        <>
          <header className="hlt-page-header">
            <div>
              <h1>{workoutName(loaded.workout)}</h1>
              <p className="hlt-muted">
                {[
                  loaded.workout.start ? momentLabel(loaded.workout.start, clock) : "",
                  loaded.workout.name ? workoutKind(loaded.workout) : "",
                  own
                    ? "added by hand"
                    : loaded.workout.source
                      ? `from ${loaded.workout.source}`
                      : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="hlt-diary-actions">
              {mine && (
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <Pencil size={16} aria-hidden="true" />
                  Edit
                </Button>
              )}
              {mine && <DeleteWorkout workout={loaded.workout} />}
            </div>
            {mine && editing && (
              <WorkoutSheet editing={loaded.workout} onClose={() => setEditing(false)} />
            )}
          </header>
          {mine && (loaded.workout.gpx || apple) && (
            <p className="hlt-muted hlt-small" id="hlt-delete-route">
              {loaded.workout.gpx
                ? "Deleting this workout also removes its route file."
                : "Deleting this workout also removes any route file left by an interrupted import."}
            </p>
          )}
          <dl className="hlt-stats hlt-workout-stats">
            {[
              ["Distance", distance(loaded.workout)],
              ["Time", duration(loaded.workout)],
              [speed?.label ?? "Average pace", speed?.text ?? "Not recorded"],
              ["Climb", climb],
              // Few files say, so this isn't shown as missing.
              ...(loaded.workout.calories === undefined
                ? []
                : [["Calories", `${wholeText(loaded.workout.calories)} kcal`]]),
            ]
              // Nothing is missing from a workout somebody described themselves.
              .filter(([, value]) => !own || value !== "Not recorded")
              .map(([name, value]) => (
                <div className="hlt-stat" key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
          {loaded.twin && <TwinNote twin={loaded.twin} />}
          {loaded.workout.note && (
            <section className="hlt-panel" aria-labelledby="hlt-note-title">
              <h2 id="hlt-note-title">Note</h2>
              <p className="hlt-workout-note">{loaded.workout.note}</p>
            </section>
          )}
          {loaded.route ? (
            <>
              <section className="hlt-panel" aria-labelledby="hlt-route">
                <h2 id="hlt-route">Route</h2>
                <RouteDrawing segments={loaded.route.segments} />
              </section>
              <Splits segments={loaded.route.segments} />
              <section className="hlt-panel" aria-labelledby="hlt-elevation">
                <div className="hlt-section-heading">
                  <h2 id="hlt-elevation">Elevation</h2>
                  <button
                    type="button"
                    className="hlt-text-button"
                    onClick={() => setTable(!table)}
                  >
                    {table ? "Show as chart" : "Show as table"}
                  </button>
                </div>
                {table ? (
                  <div className="hlt-table-scroll">
                    <table className="hlt-table">
                      <caption>Elevation along the route</caption>
                      <thead>
                        <tr>
                          <th scope="col">Distance ({distanceUnit()})</th>
                          <th scope="col">Elevation ({climbUnit()})</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loaded.route.profile.map((point, index) => (
                          <tr key={String(index)}>
                            <td>
                              {distanceIn(point.distance).toLocaleString(undefined, {
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td>
                              {point.elevation === null
                                ? "Not recorded"
                                : number(climbIn(point.elevation))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <ElevationDrawing profile={loaded.route.profile} />
                )}
              </section>
            </>
          ) : loaded.routeError ? (
            <ErrorState error="unreachable" actions={{ retry: invalidate }}>
              <p>{loaded.routeError}</p>
            </ErrorState>
          ) : own ? null : (
            <EmptyState
              title="No route attached"
              body={
                apple
                  ? "If your Apple Health ZIP has this route, import it again and select “Import the routes”."
                  : "This workout has a summary without a recorded route."
              }
              primaryAction={
                <Button asChild>
                  <Link href="/health/import">
                    {apple ? "Import an Apple Health ZIP" : "Import a GPX route"}
                  </Link>
                </Button>
              }
            />
          )}
        </>
      )}
    </div>
  );
}
type Track = readonly (readonly { lat: number; long: number }[])[];
export function RouteDrawing({ segments, thumbnail }: { segments: Track; thumbnail?: boolean }) {
  let minLat = Infinity,
    maxLat = -Infinity,
    minLong = Infinity,
    maxLong = -Infinity,
    count = 0;
  for (const segment of segments)
    for (const point of segment) {
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
      minLong = Math.min(minLong, point.long);
      maxLong = Math.max(maxLong, point.long);
      count++;
    }
  if (!count) return <p className="hlt-muted">No route points recorded.</p>;
  const longitudeScale = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const width = (maxLong - minLong) * longitudeScale,
    height = maxLat - minLat;
  // Zero spans impose no constraint. Tiny nonzero tracks still fill the available
  // space, centered with padding, without stretching their geographic proportions.
  const fit = Math.min(width > 0 ? 560 / width : Infinity, height > 0 ? 190 / height : Infinity);
  const scale = Number.isFinite(fit) ? fit : 1;
  const project = (point: { lat: number; long: number }) => ({
    x: (640 - width * scale) / 2 + (point.long - minLong) * longitudeScale * scale,
    y: (240 - height * scale) / 2 + (maxLat - point.lat) * scale,
  });
  return (
    <svg
      className={thumbnail ? "hlt-route-thumbnail" : "hlt-route"}
      viewBox="0 0 640 240"
      role={thumbnail ? "presentation" : "img"}
      aria-label={
        thumbnail
          ? undefined
          : `Workout route with ${count} ${count === 1 ? "point" : "points"} in ${segments.length} ${segments.length === 1 ? "segment" : "segments"}. North is up.`
      }
    >
      {!thumbnail && (
        <text x="600" y="25">
          N ↑
        </text>
      )}
      {segments.map((segment, index) => (
        <polyline
          key={String(index)}
          points={segment
            .map((point) => {
              const { x, y } = project(point);
              return `${x},${y}`;
            })
            .join(" ")}
          fill="none"
          stroke="var(--app-health)"
          strokeWidth={thumbnail ? 2 : 3}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {count === 1 && <circle cx="320" cy="120" r="4" fill="var(--app-health)" />}
      {!thumbnail && count > 1 && <Ends segments={segments} project={project} />}
    </svg>
  );
}
/** An open circle where the track starts and a filled one where it ends. */
function Ends({
  segments,
  project,
}: {
  segments: Track;
  project(point: { lat: number; long: number }): { x: number; y: number };
}) {
  const points = segments.flat();
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return null;
  const start = project(first);
  const end = project(last);
  return (
    <g className="hlt-route-ends">
      <circle cx={end.x} cy={end.y} r="5" />
      <circle cx={start.x} cy={start.y} r="8" data-start />
    </g>
  );
}
export function ElevationDrawing({
  profile,
}: {
  profile: { distance: number; elevation: number | null }[];
}) {
  const { ref, width } = useSvgWidth();
  let lowest = Infinity,
    highest = -Infinity;
  for (const point of profile)
    if (point.elevation !== null) {
      lowest = Math.min(lowest, climbIn(point.elevation));
      highest = Math.max(highest, climbIn(point.elevation));
    }
  if (lowest === Infinity) return <p className="hlt-muted">No elevation data recorded.</p>;
  const min = Math.floor(lowest),
    max = Math.ceil(highest);
  const distance = profile.at(-1)?.distance || 1;
  const coords = profile
    .filter((point) => point.elevation !== null)
    .map(
      (point) =>
        `${60 + (point.distance / distance) * (width - 100)},${195 - ((climbIn(point.elevation as number) - min) / (max - min || 1)) * 160}`,
    )
    .join(" ");
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${width} 240`}
      className="hlt-chart"
      role="img"
      aria-label={`Elevation profile. Minimum ${min} ${climbUnit()}, maximum ${max} ${climbUnit()}.`}
    >
      <text x="12" y="20">
        {climbUnit()}
      </text>
      <text x="48" y="40" textAnchor="end">
        {max}
      </text>
      <text x="48" y="200" textAnchor="end">
        {min}
      </text>
      <line x1="60" x2={width - 40} y1="195" y2="195" className="hlt-chart-grid" />
      <polygon points={`60,195 ${coords} ${width - 40},195`} fill="var(--app-health-soft)" />
      <polyline points={coords} fill="none" stroke="var(--app-health)" strokeWidth="1.75" />
      <text x="60" y="225" textAnchor="middle">
        0 {distanceUnit()}
      </text>
      <text x={width - 40} y="225" textAnchor="end">
        {distanceText(distance)}
      </text>
    </svg>
  );
}
