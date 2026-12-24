// AUTHORED-BY Claude Opus 5.6
// The small maps in the list of workouts. Each needs a whole route file, so they are read only
// when somebody is about to see them, a few at a time, and only the small map is kept.
import type { WorkoutSummary } from "../model";
import type { HealthStore } from "./metrics";
import { loadWorkout, type previewGpx } from "./workouts";

/** What a row of the list shows of a route. */
export interface RouteMap {
  readonly segments: readonly (readonly { lat: number; long: number }[])[];
  /** Metres; null when the file has no elevation. */
  readonly climb: number | null;
}
/** More than a map this small can show. An hour's run can have thousands. */
const MOST_POINTS = 200;
const AT_ONCE = 3;

export function routeMap({
  segments,
  points,
  profile,
  elevationGain,
}: ReturnType<typeof previewGpx>): RouteMap {
  const every = Math.ceil(points.length / MOST_POINTS);
  return {
    segments: segments.map((segment) =>
      segment
        // The last one as well, so that a loop still closes.
        .filter((_, index) => index % every === 0 || index === segment.length - 1)
        .map(({ lat, long }) => ({ lat, long })),
    ),
    climb: profile.some(({ elevation }) => elevation !== null) ? elevationGain : null,
  };
}
/** Hears the map, or null when the route couldn't be read. */
type Listener = (map: RouteMap | null) => void;
export interface RouteMaps {
  /** The map of a route that was read before. */
  known(gpx: string): RouteMap | undefined;
  /** Asks for a map. What it returns says that nobody waits for it any more. */
  ask(workout: WorkoutSummary & { gpx: string }, listener: Listener): () => void;
}
/** Health never changes a route it has saved, so one that was read is not read again. */
export function createRouteMaps(store: HealthStore, fetch: typeof globalThis.fetch): RouteMaps {
  const maps = new Map<string, RouteMap>();
  const jobs = new Map<
    string,
    { workout: WorkoutSummary; listeners: Set<Listener>; started: boolean }
  >();
  let running = 0;
  function next() {
    for (const [gpx, job] of jobs) {
      if (running >= AT_ONCE) return;
      if (job.started) continue;
      job.started = true;
      running += 1;
      void loadWorkout(store, job.workout, fetch).then(({ route }) => {
        const map = route && routeMap(route);
        // One that failed is not kept, so that it is tried again when it is next asked for.
        if (map) maps.set(gpx, map);
        jobs.delete(gpx);
        running -= 1;
        for (const listener of job.listeners) listener(map);
        next();
      });
    }
  }
  return {
    known: (gpx) => maps.get(gpx),
    ask(workout, listener) {
      const { gpx } = workout;
      const job = jobs.get(gpx) ?? { workout, listeners: new Set(), started: false };
      jobs.set(gpx, job);
      job.listeners.add(listener);
      next();
      return () => {
        job.listeners.delete(listener);
        // Scrolled past before its turn came: what is on screen now goes first.
        if (!job.started && !job.listeners.size) jobs.delete(gpx);
      };
    },
  };
}
