// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseCsvPlaces, parseGeoJsonPlaces, parseXmlPlaces } from "./saved-places.js";
import {
  haversine,
  IMPORT_LIMITS,
  type ImportedJourney,
  type ImportedPlace,
  type ImportedVisit,
  instant,
  key,
  mode,
  numeric,
  type Obj,
  obj,
  type TimelineImport,
  text,
} from "./values.js";

export {
  coordinates,
  haversine,
  IMPORT_LIMITS,
  type ImportedJourney,
  type ImportedPlace,
  type ImportedVisit,
  type TimelineImport,
  type UnplacedPlace,
} from "./values.js";

export const CATEGORIES = [
  "home",
  "work",
  "food",
  "shop",
  "travel",
  "outdoors",
  "culture",
  "health",
  "other",
] as const;
export const ACTIVITY_TYPES = [
  "walking",
  "cycling",
  "running",
  "driving",
  "train",
  "bus",
  "flight",
  "ferry",
  "other",
] as const;
function location(value: unknown): [number, number] | undefined {
  const point = obj(value);
  const raw = typeof value === "string" ? value : (point.latLng ?? point.point);
  let lat: number | undefined;
  let lon: number | undefined;
  if (typeof raw === "string" && raw.length <= 128) {
    const match = /^(?:geo:)?\s*([+-]?\d+(?:\.\d+)?)°?\s*,\s*([+-]?\d+(?:\.\d+)?)°?\s*$/.exec(raw);
    if (match) {
      lat = Number(match[1]);
      lon = Number(match[2]);
    }
  } else {
    lat = numeric(point.latitudeE7 ?? point.latE7);
    lon = numeric(point.longitudeE7 ?? point.lngE7);
    if (lat !== undefined) lat /= 1e7;
    if (lon !== undefined) lon /= 1e7;
  }
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return undefined;
  return [lat, lon];
}
function timestamp(value: unknown): Date | undefined {
  const ms = numeric(value);
  if (ms === undefined) return undefined;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) &&
    date.getUTCFullYear() >= 1 &&
    date.getUTCFullYear() <= 9999
    ? date
    : undefined;
}
function times(value: Obj): { startTime: Date; endTime: Date } | undefined {
  const duration = obj(value.duration);
  const startTime =
    instant(value.startTime ?? duration.startTimestamp) ?? timestamp(duration.startTimestampMs);
  const endTime =
    instant(value.endTime ?? duration.endTimestamp) ?? timestamp(duration.endTimestampMs);
  return startTime && endTime && startTime <= endTime ? { startTime, endTime } : undefined;
}
function bounded(source: string): string {
  if (
    typeof source !== "string" ||
    source.length > IMPORT_LIMITS.bytes ||
    new TextEncoder().encode(source).length > IMPORT_LIMITS.bytes
  )
    throw new RangeError("Timeline file is too large (maximum 32 MiB)");
  return source;
}
function json(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    throw new TypeError("This file is not valid JSON");
  }
}
/**
 * Read any file Places accepts: a Google Timeline export, saved places as GeoJSON or KML, GPX
 * waypoints and tracks, or a list of saved places as CSV. The content decides the format; the
 * file name is only the name of a CSV list.
 */
export function parsePlacesFile(source: string, filename = ""): TimelineImport {
  const start = bounded(source).slice(0, 1024).trimStart();
  if (start.startsWith("<")) return parseXmlPlaces(source);
  if (!/^[[{]/.test(start) && /\.csv$/i.test(filename)) return parseCsvPlaces(source, filename);
  const value = json(source);
  return obj(value).type === "FeatureCollection"
    ? parseGeoJsonPlaces(obj(value))
    : readTimeline(value);
}
/**
 * Pure, bounded JSON importer. No fetching, geocoding or pod access. IDs are stable
 * canonical keys, hashed by the repository at persistence time. Unsupported rows
 * are counted; over-budget or unrecognised documents reject before returning data.
 */
export function parseGoogleTimeline(source: string): TimelineImport {
  return readTimeline(json(bounded(source)));
}
function readTimeline(value: unknown): TimelineImport {
  // An iPhone exports the segments as a bare array.
  const root = obj(value);
  const raw =
    Array.isArray(value) && value.length ? value : (root.semanticSegments ?? root.timelineObjects);
  if (!Array.isArray(raw))
    throw new TypeError("Choose a Google Timeline or Semantic Location History JSON file");
  if (raw.length > IMPORT_LIMITS.records)
    throw new RangeError("Timeline has too many records (maximum 50,000)");
  const places = new Map<string, ImportedPlace>();
  const visits = new Map<string, ImportedVisit>();
  const journeys = new Map<string, ImportedJourney>();
  let skipped = 0;
  let traces = 0;
  let pointBudget = 0;
  const addJourney = (record: Obj, activity: Obj, span: { startTime: Date; endTime: Date }) => {
    const path = Array.isArray(record.timelinePath) ? record.timelinePath : [];
    pointBudget += path.length;
    if (pointBudget > IMPORT_LIMITS.points)
      throw new RangeError("Timeline has too many path points");
    let first: [number, number] | undefined;
    let last: [number, number] | undefined;
    let pathDistance = 0;
    for (const item of path) {
      const next = location(item);
      if (!next) continue;
      first ??= next;
      if (last) pathDistance += haversine(last, next);
      last = next;
    }
    const start = location(activity.start ?? activity.startLocation) ?? first;
    const end = location(activity.end ?? activity.endLocation) ?? last;
    if (!start || !end) return false;
    const activityType = mode(
      obj(activity.topCandidate).type ?? activity.activityType ?? activity.type,
    );
    const metres = numeric(activity.distanceMeters ?? activity.distance);
    const distance =
      metres !== undefined && metres >= 0 && metres <= 100_000_000
        ? metres
        : pathDistance || haversine(start, end);
    const id = key([
      "journey",
      span.startTime.toISOString(),
      span.endTime.toISOString(),
      ...start,
      ...end,
      activityType,
    ]);
    journeys.set(id, {
      id,
      data: {
        ...span,
        startLatitude: start[0],
        startLongitude: start[1],
        endLatitude: end[0],
        endLongitude: end[1],
        activityType,
        distance,
        source: "google-timeline",
      },
    });
    return true;
  };
  for (const entry of raw) {
    const segment = obj(entry);
    const oldVisit = obj(segment.placeVisit);
    const visit = obj(segment.visit);
    const activity = obj(segment.activity ?? segment.activitySegment);
    const record = segment.placeVisit ? oldVisit : segment.activitySegment ? activity : segment;
    const span = times(record);
    if (!span) {
      skipped++;
      continue;
    }
    if (segment.visit || segment.placeVisit) {
      const candidate = obj(visit.topCandidate);
      const place = obj(oldVisit.location);
      const coords = location(candidate.placeLocation ?? place);
      if (!coords) {
        skipped++;
        continue;
      }
      // Never truncate identity fields: distinct long IDs/names must not collapse.
      if (
        [
          candidate.placeId ?? candidate.placeID ?? place.placeId,
          candidate.placeName ?? place.name,
        ].some((value) => typeof value === "string" && value.length > 256)
      ) {
        skipped++;
        continue;
      }
      const semanticType = text(candidate.semanticType)?.toUpperCase().replace("INFERRED_", "");
      const category =
        semanticType === "HOME" ? "home" : semanticType === "WORK" ? "work" : "other";
      const name =
        text(candidate.placeName ?? place.name) ??
        (segment.visit
          ? category === "home"
            ? "Home"
            : category === "work"
              ? "Work"
              : `Place near ${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}`
          : "Unnamed place");
      const externalId = text(candidate.placeId ?? candidate.placeID ?? place.placeId);
      const id = externalId
        ? key(["google", externalId])
        : key(["coordinates", coords[0].toFixed(5), coords[1].toFixed(5), name.toLowerCase()]);
      if (!places.has(id))
        places.set(id, {
          id,
          data: {
            name,
            latitude: coords[0],
            longitude: coords[1],
            category,
            saved: false,
            ...(externalId ? { externalId } : {}),
            ...(text(place.address, 1000) ? { address: text(place.address, 1000) } : {}),
            created: span.startTime,
            modified: span.startTime,
          },
        });
      const rawConfidence = numeric(
        segment.placeVisit
          ? oldVisit.visitConfidence
          : (candidate.probability ?? visit.probability),
      );
      const confidence =
        rawConfidence === undefined
          ? undefined
          : segment.placeVisit
            ? rawConfidence / 100
            : rawConfidence;
      const visitId = key(["visit", id, span.startTime.toISOString(), span.endTime.toISOString()]);
      visits.set(visitId, {
        id: visitId,
        placeId: id,
        data: {
          ...span,
          source: "google-timeline",
          ...(confidence !== undefined && confidence >= 0 && confidence <= 1 ? { confidence } : {}),
        },
      });
    } else if (segment.activity || segment.activitySegment) {
      if (!addJourney(segment, activity, span)) skipped++;
    } else if (Array.isArray(segment.timelinePath)) traces++;
    else skipped++;
  }
  return {
    places: [...places.values()],
    visits: [...visits.values()],
    journeys: [...journeys.values()],
    skipped,
    traces,
  };
}
