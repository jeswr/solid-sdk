// AUTHORED-BY Claude Fable 5.2
/**
 * Synthetic Takeout `Records.json` content. Every coordinate is invented (open sea near
 * 1°N 2°E and the antimeridian); none comes from a real export.
 */

export interface SyntheticPoint {
  /** Degrees. */
  lat: number;
  lng: number;
  /** ISO 8601 time. */
  at: string;
  accuracy?: number;
}

const BASE_LAT = 1;
const BASE_LNG = 2;
/** About 111 m per 0.001° of latitude. */
export const place = (index: number) => ({ lat: BASE_LAT + index * 0.01, lng: BASE_LNG });

/** One record in the current export shape (`timestamp`). */
export function record(point: SyntheticPoint): Record<string, unknown> {
  return {
    latitudeE7: Math.round(point.lat * 1e7),
    longitudeE7: Math.round(point.lng * 1e7),
    accuracy: point.accuracy ?? 20,
    source: "WIFI",
    deviceTag: 1234567890,
    timestamp: point.at,
  };
}

/** One record in the older export shape (`timestampMs`, activity list). */
export function legacyRecord(point: SyntheticPoint): Record<string, unknown> {
  return {
    timestampMs: String(Date.parse(point.at)),
    latitudeE7: Math.round(point.lat * 1e7),
    longitudeE7: Math.round(point.lng * 1e7),
    accuracy: point.accuracy ?? 20,
    activity: [{ timestampMs: "1", activity: [{ type: "STILL", confidence: 100 }] }],
  };
}

/** Points every `stepMinutes` at one place, from `from` for `minutes`. */
export function dwell(
  at: { lat: number; lng: number },
  from: string,
  minutes: number,
  stepMinutes = 5,
): SyntheticPoint[] {
  const start = Date.parse(from);
  const points: SyntheticPoint[] = [];
  for (let minute = 0; minute <= minutes; minute += stepMinutes)
    points.push({
      // A few metres of jitter, as a stationary phone reports.
      lat: at.lat + ((minute / stepMinutes) % 3) * 0.00002,
      lng: at.lng,
      at: new Date(start + minute * 60_000).toISOString(),
    });
  return points;
}

export const recordsJson = (records: readonly unknown[]) => JSON.stringify({ locations: records });

/**
 * A day with two stays and a journey between them:
 * 09:00–10:00 at place 0, moving points until 10:30, 10:40–11:30 at place 5.
 */
export const SYNTHETIC_DAY: SyntheticPoint[] = [
  ...dwell(place(0), "2026-06-12T09:00:00Z", 60),
  { lat: 1.012, lng: 2, at: "2026-06-12T10:10:00Z" },
  { lat: 1.024, lng: 2, at: "2026-06-12T10:20:00Z" },
  { lat: 1.036, lng: 2, at: "2026-06-12T10:30:00Z" },
  ...dwell(place(5), "2026-06-12T10:40:00Z", 50),
];
export const SYNTHETIC_RECORDS = recordsJson(SYNTHETIC_DAY.map(record));
