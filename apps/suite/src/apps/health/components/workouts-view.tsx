// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { decodeRef, encodeRef } from "@/lib/refs";
import {
  metresOf,
  paceOf,
  paceText,
  secondsOf,
  splits,
  type WeekTotal,
  weeklyTotals,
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
import { durationText, momentLabel, spanLabel } from "../lib/format";
import type { WorkoutSummary } from "../lib/model";
import { useHealth, useHealthResource } from "../state/health-context";
import { useSvgWidth } from "./charts";

const noWorkouts = (items: WorkoutSummary[]) => items.length === 0;
const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const kilometres = (metres: number) => `${number(metres / 1000)} km`;
const workoutName = (item: WorkoutSummary) => item.name ?? item.activity ?? "Workout";
function distance(item: WorkoutSummary) {
  const metres = metresOf(item);
  return metres === null ? (item.distance ?? "Not recorded") : kilometres(metres);
}
function duration(item: WorkoutSummary) {
  const seconds = secondsOf(item);
  return seconds === null ? "Not recorded" : durationText(seconds);
}
function pace(item: WorkoutSummary) {
  const value = paceOf(metresOf(item), secondsOf(item));
  return value === null ? null : paceText(value);
}
function WeeklyDistance({ weeks, now }: { weeks: WeekTotal[]; now: Date }) {
  const latest = weeks.at(-1) as WeekTotal;
  const top = Math.max(...weeks.map(({ metres }) => metres)) || 1;
  const span = (week: string) => {
    const start = new Date(`${week}T12:00:00`);
    return spanLabel(start, shift(start, 6), now);
  };
  return (
    <section className="hlt-panel hlt-weekly" aria-labelledby="hlt-weekly">
      <div>
        <h2 id="hlt-weekly">This week</h2>
        <p className="hlt-big-number">{kilometres(latest.metres)}</p>
        <p className="hlt-muted">
          {latest.count
            ? `${latest.count} ${latest.count === 1 ? "workout" : "workouts"}, ${durationText(latest.seconds)}`
            : "No workouts yet"}
        </p>
      </div>
      <div
        className="hlt-bars"
        role="img"
        aria-label={`Distance each week: ${weeks.map(({ week, metres }) => `${span(week)} ${kilometres(metres)}`).join(", ")}.`}
      >
        <div className="hlt-bars-plot">
          {weeks.map(({ week, metres }, index) => (
            <span key={week} className="hlt-bars-column">
              {metres > 0 && (
                <span
                  className="hlt-bar"
                  data-partial={index === weeks.length - 1 || undefined}
                  style={{ height: `${Math.max(2, (metres / top) * 82)}%` }}
                />
              )}
              <span className="hlt-pressure-value" style={{ bottom: `${(metres / top) * 82}%` }}>
                {metres > 0 ? number(metres / 1000) : ""}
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
export function WorkoutsView() {
  const { store, session, invalidate, clock } = useHealth();
  const loader = useCallback(() => listWorkouts(store, session.fetch), [store, session]);
  const state = useHealthResource(loader, noWorkouts);
  return (
    <div className="hlt-page hlt-narrow">
      <header className="hlt-page-header">
        <h1>Workouts</h1>
        <Button variant="outline" asChild>
          <Link href="/health/import">
            <Upload size={16} aria-hidden="true" />
            Import GPX
          </Link>
        </Button>
      </header>
      {state.status === "loading" ? (
        <LoadingSkeleton label="Loading workouts" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : state.status === "empty" ? (
        <EmptyState
          title="No workouts yet"
          body="Import a GPX file from a watch or running app to see its route, pace and climb."
          primaryAction={
            <Button asChild>
              <Link href="/health/import">Import GPX</Link>
            </Button>
          }
        />
      ) : (
        <>
          <WeeklyDistance weeks={weeklyTotals(state.data, clock)} now={clock} />
          <ul className="hlt-workouts" aria-label="Workouts">
            {state.data.map((item) => (
              <li key={item.iri} className="hlt-workout">
                <span className="hlt-workout-route">
                  {item.segments && <RouteDrawing segments={item.segments} thumbnail />}
                </span>
                <div>
                  <h2>
                    <Link className="hlt-stretched" href={`/health/w/${encodeRef(item.iri)}`}>
                      {workoutName(item)}
                    </Link>
                  </h2>
                  <p className="hlt-muted hlt-small">
                    {[
                      item.start ? momentLabel(item.start, clock) : "",
                      item.name && item.activity ? item.activity : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="hlt-workout-figures">
                    <strong>{distance(item)}</strong>
                    <span>{duration(item)}</span>
                    {pace(item) && <span>{pace(item)}</span>}
                    {item.elevationGain !== null && (
                      <span>{Math.round(item.elevationGain)} m climb</span>
                    )}
                  </p>
                  {item.routeError && (
                    <p className="hlt-muted hlt-small">The route couldn't be loaded.</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
function Splits({ segments }: { segments: Parameters<typeof splits>[0] }) {
  const rows = splits(segments);
  if (!rows) return null;
  const paces = rows.map(({ metres, seconds }) => seconds / (metres / 1000));
  const slowest = Math.max(...paces);
  return (
    <section className="hlt-panel" aria-labelledby="hlt-splits">
      <h2 id="hlt-splits">Pace by kilometre</h2>
      <table className="hlt-splits">
        <thead>
          <tr>
            <th scope="col">Km</th>
            <th scope="col">Pace</th>
            <th scope="col">Climb</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={String(index)}>
              <th scope="row">{row.metres === 1000 ? index + 1 : number(row.metres / 1000)}</th>
              <td>
                <span
                  className="hlt-split-bar"
                  // The quicker the kilometre, the shorter its bar.
                  style={{ width: `${((paces[index] as number) / slowest) * 100}%` }}
                >
                  {paceText(paces[index] as number)}
                </span>
              </td>
              <td>{Math.round(row.climb)} m</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
const notEmpty = () => false;
/** Deletes at once and goes back to the list, with an Undo there. */
function DeleteWorkout({ workout }: { workout: WorkoutSummary }) {
  const { store, session, mutate } = useHealth();
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const bringBack = async (id: string, xml: string) => {
    try {
      await mutate(() => restoreWorkout(store, id, xml), `“${workoutName(workout)}” is back`);
    } catch {
      toast.message("The workout isn't back yet", {
        // This holds the only copy of the route.
        duration: Number.POSITIVE_INFINITY,
        action: { label: "Try again", onClick: () => void bringBack(id, xml) },
      });
    }
  };
  const remove = async () => {
    setDeleting(true);
    // The list first: this page has nothing to show once the workout is gone. If it can't be
    // deleted, Health's own message says so and the list still has it.
    // It takes this page's place, so that Back doesn't open a workout that isn't there.
    router.replace("/health/workouts");
    const gone = await mutate(() =>
      deleteWorkout(store, workout, session.fetch).catch((error: unknown) => {
        // Health's own message would say that everything is as it was.
        if (error instanceof RouteRemovedError) return error;
        throw error;
      }),
    ).catch(() => null);
    if (!gone) return;
    if (gone instanceof RouteRemovedError) {
      toast.error(gone.message, {
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: "Put the route back",
          onClick: () => void bringBack(gone.id, gone.xml),
        },
      });
      return;
    }
    const { id, xml } = gone;
    toast.success(`Deleted “${workoutName(workout)}”`, {
      duration: 8000,
      ...(xml === null
        ? {}
        : { action: { label: "Undo", onClick: () => void bringBack(id, xml) } }),
    });
  };
  return (
    <Button variant="outline" disabled={deleting} onClick={() => void remove()}>
      <Trash2 size={16} aria-hidden="true" />
      {deleting ? "Deleting…" : "Delete"}
    </Button>
  );
}
export function WorkoutView({ reference }: { reference: string }) {
  const { store, session, invalidate, clock } = useHealth();
  const [table, setTable] = useState(false);
  const loader = useCallback(async () => {
    const iri = decodeRef(reference);
    const workout = (await store.loadWorkouts()).find((item) => item.iri === iri);
    if (!workout) return null;
    return loadWorkout(store, workout, session.fetch);
  }, [reference, store, session]);
  const state = useHealthResource(loader, notEmpty);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  const climb = loaded?.route?.profile.some((point) => point.elevation !== null)
    ? `${Math.round(loaded.route.elevationGain)} m`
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
                  loaded.workout.source ? `from ${loaded.workout.source}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {importedId(store, loaded.workout) && <DeleteWorkout workout={loaded.workout} />}
          </header>
          <dl className="hlt-stats hlt-workout-stats">
            {[
              ["Distance", distance(loaded.workout)],
              ["Time", duration(loaded.workout)],
              ["Average pace", pace(loaded.workout) ?? "Not recorded"],
              ["Climb", climb],
            ].map(([name, value]) => (
              <div className="hlt-stat" key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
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
                          <th scope="col">Distance (km)</th>
                          <th scope="col">Elevation (m)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loaded.route.profile.map((point, index) => (
                          <tr key={String(index)}>
                            <td>
                              {(point.distance / 1000).toLocaleString(undefined, {
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td>
                              {point.elevation === null ? "Not recorded" : number(point.elevation)}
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
          ) : (
            <EmptyState
              title="No route attached"
              body="This workout has a summary without a recorded route."
              primaryAction={
                <Button asChild>
                  <Link href="/health/import">Import a GPX route</Link>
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
          : `Workout route with ${count} points in ${segments.length} segments. North is up.`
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
      lowest = Math.min(lowest, point.elevation);
      highest = Math.max(highest, point.elevation);
    }
  if (lowest === Infinity) return <p className="hlt-muted">No elevation data recorded.</p>;
  const min = Math.floor(lowest),
    max = Math.ceil(highest);
  const distance = profile.at(-1)?.distance || 1;
  const coords = profile
    .filter((point) => point.elevation !== null)
    .map(
      (point) =>
        `${60 + (point.distance / distance) * (width - 100)},${195 - (((point.elevation as number) - min) / (max - min || 1)) * 160}`,
    )
    .join(" ");
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${width} 240`}
      className="hlt-chart"
      role="img"
      aria-label={`Elevation profile. Minimum ${min} m, maximum ${max} m.`}
    >
      <text x="12" y="20">
        m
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
        0 km
      </text>
      <text x={width - 40} y="225" textAnchor="end">
        {kilometres(distance)}
      </text>
    </svg>
  );
}
