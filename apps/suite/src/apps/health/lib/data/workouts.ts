// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  emptyHealthDocument,
  type GpxTrackPoint,
  type HealthDocument,
  HealthIoError,
  haversineMetres,
  parseGpxSegments,
  routeDistanceMetres,
  type WorkoutSummary,
} from "../model";
import { appleWorkoutPlace, deleteAppleWorkout, restoreAppleWorkout } from "./apple-workouts";
import { type HealthStore, readShard } from "./metrics";

export class PartialGpxImportError extends Error {
  constructor(readonly cause: unknown) {
    super(
      "The route was saved, but its workout entry still needs to be saved. Retry to finish this workout.",
    );
  }
}

/** Every workout, the newest first, without reading a single route. */
export async function listWorkouts(store: HealthStore): Promise<WorkoutSummary[]> {
  return (await store.loadWorkouts()).sort(
    (a, b) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0),
  );
}
export function previewGpx(xml: string) {
  const segments = parseGpxSegments(xml);
  const points = segments.flat();
  if (!points.length) throw new TypeError("This GPX file has no track points");
  let elevationGain = 0;
  const profile: { distance: number; elevation: number | null }[] = [];
  let distance = 0;
  for (const segment of segments) {
    let previous: GpxTrackPoint | undefined;
    for (const point of segment) {
      if (previous) {
        distance += haversineMetres(previous.lat, previous.long, point.lat, point.long);
        if (previous.elevation !== undefined && point.elevation !== undefined)
          elevationGain += Math.max(0, point.elevation - previous.elevation);
      }
      profile.push({ distance, elevation: point.elevation ?? null });
      previous = point;
    }
  }
  return { segments, points, distance: routeDistanceMetres(segments), elevationGain, profile };
}
/** Whether a workout with this ID was saved, by an earlier import of the same file for instance. */
export async function hasWorkout(store: HealthStore, id: string): Promise<boolean> {
  return (await readShard(store, `workouts/${id}/index.ttl`)) !== null;
}
export async function importGpx(store: HealthStore, id: string, xml: string) {
  previewGpx(xml);
  let routeSaved = false;
  try {
    return await store.importGpx(id, xml, () => {
      routeSaved = true;
    });
  } catch (cause) {
    if (routeSaved) throw new PartialGpxImportError(cause);
    throw cause;
  }
}
/** A workout's route went but its entry didn't, and the route couldn't be put back. */
export class RouteRemovedError extends Error {
  constructor(
    readonly id: string,
    readonly xml: string,
    /** Its entry, for the case that this went as well. */
    readonly index: HealthDocument,
    readonly cause: unknown,
  ) {
    super(
      "Couldn't delete the workout. Its entry is still listed, but its route may have been deleted.",
    );
  }
}
/**
 * Brings a workout back: all of it, or only the route when its entry is there. Its entry comes
 * back as `index` has it, since a name, kind or note given to it here is not in the file.
 */
export async function restoreWorkout(
  store: HealthStore,
  id: string,
  xml: string,
  index: HealthDocument,
) {
  if (appleWorkoutPlace(store, `${store.base}workouts/${id}`))
    return restoreAppleWorkout(store, id, index);
  let routeSaved = false;
  try {
    await store.importGpx(
      id,
      xml,
      () => {
        routeSaved = true;
      },
      index,
    );
  } catch (cause) {
    // An entry that is there and was changed since stays as it is.
    if (!(routeSaved && cause instanceof HealthIoError && cause.status === 412)) throw cause;
  }
}
/**
 * The ID of a workout Health imported itself, from a GPX file or an Apple Health export; undefined
 * for one that another app keeps.
 */
export function importedId(
  store: Pick<HealthStore, "base">,
  { iri, gpx }: Pick<WorkoutSummary, "iri" | "gpx">,
): string | undefined {
  const apple = appleWorkoutPlace(store, iri);
  if (apple) return apple;
  const folder = `${store.base}workouts/`;
  const id = iri.startsWith(folder) ? iri.slice(folder.length).split("/")[0] : undefined;
  return id &&
    iri === `${folder}${id}/index.ttl#it` &&
    gpx === `${folder}${id}/route.gpx` &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)
    ? id
    : undefined;
}
/**
 * Deletes a workout that was imported from a GPX file, with the route it holds. Returns the file
 * and the entry, which `restoreWorkout` brings the workout back from. The route goes first: when
 * the rest fails, the workout is still listed, its route is put back, and it can be deleted again.
 *
 * One from Apple Health has no route, so its `xml` is empty; null when there is nothing to undo.
 */
export async function deleteWorkout(
  store: HealthStore,
  workout: WorkoutSummary,
  fetch: typeof globalThis.fetch,
): Promise<{ id: string; xml: string | null; index: HealthDocument }> {
  const id = importedId(store, workout);
  if (!id) throw new TypeError("This workout can't be deleted here");
  if (appleWorkoutPlace(store, workout.iri)) {
    const taken = await deleteAppleWorkout(store, id, workout);
    return { id, xml: taken && "", index: taken ?? emptyHealthDocument() };
  }
  const path = `workouts/${id}/`;
  const index = await store.read(`${path}index.ttl`);
  const route = await fetch(`${store.base}${path}route.gpx`, { redirect: "error" });
  if (!route.ok && route.status !== 404) throw new Error("Couldn't read the workout's route");
  const xml = route.ok ? await route.text() : null;
  const version = route.headers.get("etag");
  const undo = async (cause: unknown): Promise<never> => {
    if (xml !== null)
      await restoreWorkout(store, id, xml, index.document).catch(() => {
        throw new RouteRemovedError(id, xml, index.document, cause);
      });
    throw cause;
  };
  if (index.etag === null || (route.ok && version === null))
    throw new TypeError("This workout can't be deleted safely without a version");
  try {
    if (xml !== null) await store.remove(`${path}route.gpx`, version as string);
  } catch (cause) {
    // Refused, so it is still there. After a lost answer or a server error it may have gone.
    if (cause instanceof HealthIoError && cause.status < 500) throw cause;
    return undo(cause);
  }
  try {
    await store.remove(`${path}index.ttl`, index.etag);
  } catch (cause) {
    return undo(cause);
  }
  return { id, xml, index: index.document };
}
export async function loadWorkout(
  store: HealthStore,
  workout: WorkoutSummary,
  fetch: typeof globalThis.fetch,
) {
  if (!workout.gpx) return { workout, route: null, routeError: null };
  try {
    const url = new URL(workout.gpx);
    const base = new URL(store.base);
    if (
      url.origin !== base.origin ||
      !url.pathname.startsWith(`${base.pathname}workouts/`) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      /%2f|%5c/i.test(url.pathname)
    )
      throw new TypeError("Route is outside your Health storage");
    const response = await fetch(url.href, { redirect: "error" });
    if (!response.ok) throw new Error("Couldn't load the workout route");
    return { workout, route: previewGpx(await response.text()), routeError: null };
  } catch {
    return {
      workout,
      route: null,
      routeError: "Couldn't load the workout route. Your workout summary is still available.",
    };
  }
}
