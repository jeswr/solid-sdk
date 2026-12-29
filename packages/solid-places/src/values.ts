// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
/** Bounded value readers shared by the history and saved-place parsers. */
import type { JourneyData, PlaceData, VisitData } from "./generated/model.js";

export const IMPORT_LIMITS = Object.freeze({
  bytes: 32 * 1024 * 1024,
  records: 50_000,
  points: 200_000,
});
export type ImportedPlace = { id: string; data: PlaceData };
export type ImportedVisit = { id: string; placeId: string; data: Omit<VisitData, "place"> };
export type ImportedJourney = { id: string; data: JourneyData };
export interface TimelineImport {
  places: ImportedPlace[];
  visits: ImportedVisit[];
  journeys: ImportedJourney[];
  /** Unsupported or invalid records. */
  skipped: number;
  /** Raw path-only location traces, ignored by design rather than invalid. */
  traces: number;
  /** Saved places that the file names without saying where they are. */
  unplaced?: UnplacedPlace[];
}
export interface UnplacedPlace {
  name: string;
  notes?: string;
  /** The lists of the person's own that the file has it in. */
  lists?: string[];
  /** The link the file has for it, which tells places of one name apart. Never open it. */
  url?: string;
}
export type Obj = Record<string, unknown>;
export function obj(value: unknown): Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}
export function text(value: unknown, max = 256): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}
export function numeric(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}
export function coordinates(latitude: number, longitude: number): [number, number] {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    throw new TypeError("Invalid coordinates");
  return [latitude, longitude];
}
export function instant(value: unknown): Date | undefined {
  if (typeof value !== "string" || value.length > 64) return undefined;
  // Require an explicit zone; reject Date's rollover of impossible calendar dates.
  const match = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
    value,
  );
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const last = new Date(Date.UTC(Number(match[1]), month, 0)).getUTCDate();
  const date = new Date(value);
  return year >= 1 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= last &&
    Number.isFinite(date.getTime())
    ? date
    : undefined;
}
/** Great-circle metres on a spherical Earth; clamps antipodal floating point rounding. */
export function haversine(a: readonly [number, number], b: readonly [number, number]): number {
  coordinates(...a);
  coordinates(...b);
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
export function mode(value: unknown): JourneyData["activityType"] {
  const name = text(value)?.toLowerCase().replaceAll("_", "");
  const aliases: Record<string, JourneyData["activityType"]> = {
    walk: "walking",
    walking: "walking",
    onfoot: "walking",
    cycling: "cycling",
    bicycling: "cycling",
    running: "running",
  };
  // Google has used both MOVING and IN_* activity names across export generations.
  const known: Record<string, JourneyData["activityType"]> = {
    incar: "driving",
    driving: "driving",
    inpassengervehicle: "driving",
    intrain: "train",
    train: "train",
    insubway: "train",
    inbus: "bus",
    bus: "bus",
    flying: "flight",
    flight: "flight",
    inferry: "ferry",
    ferry: "ferry",
  };
  return (
    (name && Object.hasOwn(aliases, name)
      ? aliases[name]
      : name && Object.hasOwn(known, name)
        ? known[name]
        : undefined) ?? "other"
  );
}
export function key(parts: unknown[]): string {
  return JSON.stringify(parts);
}
