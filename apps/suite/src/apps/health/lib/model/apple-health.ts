// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { SaxesParser } from "saxes";
import { convertUnit, type HealthUnit, type Measure } from "../units";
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
 * Stream extracted export.xml with backpressure between chunks. Only the current
 * chunk's observations are retained; callers choose whether to persist or collect.
 * saxes never resolves external entities. Apple's standard internal DTD is accepted.
 * IDs are provided by the caller; no random clock/global/network dependencies.
 */
export async function* importAppleHealth(
  chunks: AsyncIterable<string>,
  iriFor: (index: number, attributes: Readonly<Record<string, string>>) => string,
): AsyncGenerator<Measurement> {
  const parser = new SaxesParser();
  let index = 0;
  let root: string | undefined;
  let pending: Measurement[] = [];
  parser.on("opentag", (tag) => {
    root ??= tag.name;
    if (root !== "HealthData") throw new TypeError("Expected Apple Health HealthData root");
    if (tag.name === "Record") {
      const attributes = tag.attributes as Record<string, string>;
      const item = record(attributes, iriFor(index, attributes));
      if (item !== undefined) {
        pending.push(item);
        index++;
      }
    }
  });
  for await (const chunk of chunks) {
    parser.write(chunk);
    yield* pending;
    pending = [];
  }
  parser.close();
}
