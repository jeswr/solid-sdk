// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { SaxesParser } from "saxes";
import { convertUnit, type HealthUnit, type Measure } from "../units";
import { type AppleAttributes, type AppleWorkout, appleWorkout } from "./apple-workouts.js";
import type { Measurement, MetricKind } from "./metrics.js";
import { METRICS, validateMeasurement } from "./metrics.js";

const TYPES = new Map<string, MetricKind>([
  ["HKQuantityTypeIdentifierHeartRate", "heartRate"],
  ["HKQuantityTypeIdentifierStepCount", "steps"],
  ["HKQuantityTypeIdentifierBodyMass", "weight"],
  ["HKQuantityTypeIdentifierBloodPressureSystolic", "systolic"],
  ["HKQuantityTypeIdentifierBloodPressureDiastolic", "diastolic"],
  ["HKCategoryTypeIdentifierSleepAnalysis", "sleep"],
  ["HKQuantityTypeIdentifierBloodGlucose", "glucose"],
  ["HKQuantityTypeIdentifierBodyTemperature", "temperature"],
  ["HKQuantityTypeIdentifierOxygenSaturation", "oxygen"],
  ["HKQuantityTypeIdentifierHeight", "height"],
]);
/** Apple writes a unit as the person had it set when the file was made. */
const UNITS: Partial<Record<MetricKind, readonly [Measure, Readonly<Record<string, HealthUnit>>]>> =
  {
    weight: ["mass", { kg: "kg", g: "g", lb: "lb", oz: "oz", st: "[stone_av]" }],
    glucose: ["blood-glucose", { "mg/dL": "mg/dL", "mmol/L": "mmol/L" }],
    temperature: ["temperature", { degC: "Cel", degF: "[degF]", K: "K" }],
    height: ["length", { cm: "cm", m: "m", mm: "mm", ft: "ft", in: "in" }],
  };
/** Twelve figures, so that 0.57 is 57% and not 56.99999999999999. */
const tidy = (value: number) => Number(value.toPrecision(12));
function converted(kind: MetricKind, value: number, unit: string): number | undefined {
  // Apple counts oxygen from 0 to 1 and calls that a percentage.
  if (kind === "oxygen") return unit === "%" ? tidy(value * 100) : undefined;
  const [measure, codes] = UNITS[kind] ?? [];
  // The molar mass of glucose is part of the name: mmol<180.1558800000541>/L.
  const name = unit.replace(/<[\d.]+>/, "");
  if (!measure || !codes || !Object.hasOwn(codes, name)) return undefined;
  return tidy(convertUnit(value, codes[name] as string, METRICS[kind].unitCode, measure));
}
/** Port of PM's timestamp normalization, anchored to reject trailing garbage. */
export function parseAppleDate(raw: string): Date {
  const normalized = raw
    .trim()
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/, "$1T$2$3:$4");
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) throw new TypeError("Invalid Apple Health date");
  return date;
}
/** Whether the unit of this kind, and so the number beside it, is as the person has it set. */
export const inChosenUnit = (kind: MetricKind): boolean => UNITS[kind] !== undefined;
/**
 * What makes one reading of an export different from another: all that the export says of it, in
 * the same words whenever it was exported. The phone writes every time in the zone it is in on the
 * day of the export, and puts an address in its own memory into `device`. A weight and the like is
 * written in the unit set at the time, so its value is no part of this: two that differ in nothing
 * else have one identity, and whoever saves them has to tell them apart.
 */
export function appleIdentity(attributes: Readonly<Record<string, string>>): string {
  const kind = TYPES.get(attributes.type as string);
  const measured = kind !== undefined && inChosenUnit(kind) ? ["value", "unit"] : [];
  const lasting = Object.entries(attributes)
    .filter(([name]) => !measured.includes(name))
    .map(([name, value]): [string, string] => {
      if (name === "device") return [name, value.replace(/^<<HKDevice: 0x[\da-f]+>, /i, "<")];
      if (!name.endsWith("Date")) return [name, value];
      try {
        return [name, parseAppleDate(value).toISOString()];
      } catch {
        return [name, value];
      }
    });
  return JSON.stringify(lasting.sort(([a], [b]) => a.localeCompare(b)));
}
/**
 * The identity Health used at first: the words of the export as they are, escaped. Readings saved
 * then still have the address made from it. It must not change.
 */
export const firstAppleIdentity = (attributes: Readonly<Record<string, string>>): string =>
  encodeURIComponent(
    JSON.stringify(Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b))),
  );
function record(attributes: Record<string, string>, iri: string): Measurement | undefined {
  const kind = TYPES.get(attributes.type ?? "");
  if (kind === undefined) return undefined;
  const at = parseAppleDate(attributes.startDate ?? "");
  let value: number;
  if (kind === "sleep") {
    // Ignore in-bed/awake summaries to avoid double-counting asleep stages.
    if (
      !/^HKCategoryValueSleepAnalysisAsleep(?:Unspecified|Core|Deep|REM)?$/.test(
        attributes.value ?? "",
      )
    )
      return undefined;
    value = (parseAppleDate(attributes.endDate ?? "").getTime() - at.getTime()) / 1000;
  } else {
    if (!attributes.value?.trim()) throw new TypeError("Missing Apple Health value");
    value = Number(attributes.value);
    const unit = attributes.unit;
    const own = converted(kind, value, unit ?? "");
    if (own !== undefined) value = own;
    else if (
      !(
        (kind === "heartRate" && unit === "count/min") ||
        (kind === "steps" && unit === "count") ||
        ((kind === "systolic" || kind === "diastolic") && unit === "mmHg")
      )
    ) {
      throw new TypeError("Unsupported Apple Health unit");
    }
  }
  const result: Measurement = {
    iri,
    kind,
    at,
    value,
    source: attributes.sourceName?.trim() || "Apple Health",
  };
  validateMeasurement(result);
  return result;
}
/**
 * Readings and workouts are directly inside the root element. Apple repeats the two halves of a
 * blood pressure inside a `Correlation`.
 */
const ITEM_DEPTH = 2;
/**
 * Stream extracted export.xml with backpressure between chunks. Only the current
 * chunk's observations are retained; callers choose whether to persist or collect.
 * saxes never resolves external entities. Apple's standard internal DTD is accepted.
 * IDs are provided by the caller; no random clock/global/network dependencies.
 * `onWorkout` is told of each workout, or undefined for one that can't be read: one bad workout is
 * no reason to refuse years of readings.
 */
export async function* importAppleHealth(
  chunks: AsyncIterable<string>,
  iriFor: (index: number, attributes: Readonly<Record<string, string>>) => string,
  onWorkout?: (workout: AppleWorkout | undefined) => void,
): AsyncGenerator<Measurement> {
  const parser = new SaxesParser();
  let index = 0;
  let root: string | undefined;
  let pending: Measurement[] = [];
  let depth = 0;
  let workout:
    | {
        attributes: AppleAttributes;
        statistics: AppleAttributes[];
        routes: string[];
        inRoute: boolean;
      }
    | undefined;
  parser.on("opentag", (tag) => {
    depth++;
    root ??= tag.name;
    if (root !== "HealthData") throw new TypeError("Expected Apple Health HealthData root");
    if (depth === ITEM_DEPTH && tag.name === "Record") {
      const attributes = tag.attributes as Record<string, string>;
      const item = record(attributes, iriFor(index, attributes));
      if (item !== undefined) {
        pending.push(item);
        index++;
      }
    } else if (onWorkout && depth === ITEM_DEPTH && tag.name === "Workout") {
      workout = {
        attributes: tag.attributes as Record<string, string>,
        statistics: [],
        routes: [],
        inRoute: false,
      };
    } else if (workout && depth === ITEM_DEPTH + 1) {
      workout.inRoute = tag.name === "WorkoutRoute";
      // Deeper ones are of a part of the workout, which the whole counts already.
      if (tag.name === "WorkoutStatistics")
        workout.statistics.push(tag.attributes as Record<string, string>);
    } else if (workout?.inRoute && depth === ITEM_DEPTH + 2 && tag.name === "FileReference") {
      const path = (tag.attributes as Record<string, string>).path ?? "";
      workout.routes.push(path.startsWith("workout-routes/") ? `/${path}` : path);
    }
  });
  parser.on("closetag", () => {
    if (depth-- !== ITEM_DEPTH || !workout) return;
    const { attributes, statistics, routes } = workout;
    workout = undefined;
    let read: AppleWorkout | undefined;
    try {
      read = appleWorkout(attributes, statistics, routes);
    } catch {
      // Reported as one that can't be read.
    }
    onWorkout?.(read);
  });
  for await (const chunk of chunks) {
    parser.write(chunk);
    yield* pending;
    pending = [];
  }
  parser.close();
}
