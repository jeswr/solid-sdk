// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type GpxTrackPoint,
  type HealthDocument,
  haversineMetres,
  parseGpxSegments,
  routeDistanceMetres,
} from "../model";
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
