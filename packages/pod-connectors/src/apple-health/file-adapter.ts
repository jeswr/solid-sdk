// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2 (workout attribute filter)
/**
 * Apple Health → Health (Tier-C file import).
 *
 * Apple Health exports a `export.zip` whose payload is a large `export.xml`.
 * We deliberately **do not bundle a ZIP library**: that would mean shipping and
 * vetting an unzip dependency to stream a possibly-huge archive in the browser.
 * Instead we accept the already-extracted **`export.xml`** with clear UI
 * guidance ("unzip the export and choose apple_health_export/export.xml"). This
 * is the honest, genuinely-working path — the user does one unzip step the OS
 * already makes trivial.
 *
 * The file is flat attribute-only XML, parsed with the dependency-free
 * `mini-xml` reader. We import `<Workout …>` elements as `schema:ExerciseAction`
 * (the same class Strava's live adapter writes), mapping Apple's
 * `HKWorkoutActivityType…` to a readable exercise type. Per-sample `<Record>`
 * vitals are intentionally *not* imported row-by-row (a year of heart-rate
 * samples is hundreds of thousands of rows); workouts are the high-value,
 * bounded signal.
 */
import { DataFactory, Store } from "n3";
import type { FileImportAdapter, FileImportContext, ImportFile } from "../core/file-import.js";
import { fileText, xmlTags } from "../core/file-stream.js";
import { parseAttrs } from "../core/mini-xml.js";
import { recordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { CLASSES, ExerciseAction } from "../core/vocab.js";
import { vocabMap } from "./vocab-map.js";

const ID = "apple-health";

const metadata: IntegrationMetadata = {
  id: ID,
  name: "Apple Health",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["health"],
  whatYouGet: "Your workouts, saved as exercise records in Health.",
  requirements: [],
};

/** The `<Workout>` attributes that are read; a tag's other attributes are never kept. */
const WORKOUT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "workoutActivityType",
  "startDate",
  "duration",
  "durationUnit",
  "totalDistance",
  "totalDistanceUnit",
]);

/**
 * Years of measurements make export.xml far larger than the shared 64 MiB limit. It is
 * scanned as a stream that keeps only `<Workout>` attributes (each tag and the number of
 * workouts are capped), so this bounds time, not memory.
 */
export const MAX_APPLE_HEALTH_BYTES = 2 * 1024 * 1024 * 1024;

export const appleHealthFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata,
  streaming: true,
  paged: true,
  accept: ".xml,text/xml,application/xml",
  fileHint:
    "Apple Health → profile → Export All Health Data. Unzip the export.zip and select apple_health_export/export.xml (we read your workouts).",

  async importFile(file: ImportFile, ctx: FileImportContext): Promise<void> {
    if (file.size > MAX_APPLE_HEALTH_BYTES)
      throw new Error("That Apple Health export is larger than the 2 GB import limit.");
    ctx.progress({ label: "Reading your workouts…", done: 0, total: 1 });

    const doc = ctx.resolve("health/workouts.ttl");
    const store = new Store();
    let count = 0;
    for await (const token of xmlTags(
      fileText(file, MAX_APPLE_HEALTH_BYTES),
      ctx.skip,
      "Workout",
    )) {
      if (count >= ctx.maxRows) break;
      if (!/^<Workout(?:\s|\/?>)/.test(token)) continue;
      const w = parseAttrs(token.slice(8, -1), WORKOUT_ATTRIBUTES);
      const type = humanWorkoutType(w.workoutActivityType ?? "");
      const start = parseAppleDate(w.startDate);
      const key = `${w.startDate ?? ""}|${w.workoutActivityType ?? ""}|${w.duration ?? ""}`;
      const frag = recordFragment(type, key);
      const ex = new ExerciseAction(`${doc}#workout-${frag}`, store, DataFactory).mark();
      ex.name = type;
      ex.exerciseType = type;
      if (start) ex.startTime = start;
      if (w.duration) {
        const minutes = Number.parseFloat(w.duration);
        if (Number.isFinite(minutes)) ex.duration = isoMinutes(minutes, w.durationUnit);
      }
      if (w.totalDistance && w.totalDistanceUnit) {
        ex.distance = `${w.totalDistance} ${w.totalDistanceUnit}`;
      }
      count++;
    }

    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    if (count === 0) return; // runner reports "nothing importable"
    await ctx.write({
      slug: "health/workouts.ttl",
      category: "health",
      forClass: CLASSES.ExerciseAction,
      dataset: store,
      // Another file (an earlier period, another profile) adds to what is stored.
      writeMode: "merge",
    });
  },
};

/** `HKWorkoutActivityTypeRunning` → `Running`; unknown → trimmed input. */
export function humanWorkoutType(hk: string): string {
  const stripped = hk.replace(/^HKWorkoutActivityType/, "").trim();
  if (!stripped) return "Workout";
  // CamelCase → spaced words.
  return stripped.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/** Apple's `YYYY-MM-DD HH:MM:SS ±HHMM` workout timestamps → Date. */
export function parseAppleDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const m = raw
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*([+-]\d{2})(\d{2})?/);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, tzh, tzm] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${tzh}:${tzm ?? "00"}`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Apple workout duration is usually in minutes; honour `durationUnit`. */
function isoMinutes(value: number, unit: string | undefined): string {
  const seconds = unit === "s" || unit === "sec" ? value : value * 60;
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return `PT${h > 0 ? `${h}H` : ""}${m > 0 ? `${m}M` : ""}${sec > 0 || (h === 0 && m === 0) ? `${sec}S` : ""}`;
}
