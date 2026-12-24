// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { convertUnit, type Measure, resolveUnit } from "../units";
import type { MetricKind } from "./metrics.js";

/** QUDT units that Health can turn into its own, by the UCUM code that means the same. */
const CODES = new Map<string, string>(
  (
    [
      ["KiloGM", "kg"],
      ["GM", "g"],
      ["LB", "[lb_av]"],
      ["LB_M", "[lb_av]"],
      ["OZ", "[oz_av]"],
      ["OZ_M", "[oz_av]"],
      ["Stone_UK", "[stone_av]"],
      ["MilliM_HG", "mm[Hg]"],
      ["KiloPA", "kPa"],
      ["MilliSEC", "ms"],
      ["SEC", "s"],
      ["MIN", "min"],
      ["HR", "h"],
      ["DAY", "d"],
      ["BEAT-PER-MIN", "/min"],
      ["PER-MIN", "/min"],
      ["NUM", "1"],
      ["UNITLESS", "1"],
      ["MilliMOL-PER-L", "mmol/L"],
      ["MilliGM-PER-DeciL", "mg/dL"],
      ["DEG_C", "Cel"],
      ["DEG_F", "[degF]"],
      ["K", "K"],
      ["PERCENT", "%"],
      ["CentiM", "cm"],
      ["M", "m"],
      ["IN", "[in_i]"],
      ["FT", "[ft_i]"],
    ] as readonly (readonly [string, string])[]
  ).map(([name, code]) => [`${NS.UNIT}${name}`, code] as const),
);
/** Heart rate, steps and oxygen have one unit each, so nothing is converted. */
export const MEASURES: Partial<Record<MetricKind, Measure>> = {
  weight: "mass",
  sleep: "duration",
  systolic: "blood-pressure",
  diastolic: "blood-pressure",
  glucose: "blood-glucose",
  temperature: "temperature",
  height: "length",
};
/** UCUM allows a remark in braces, as in "{beats}/min", and "1/min" for "/min". */
const plain = (code: string) => code.replace(/\{[^{}]*\}/g, "").replace(/^1(?=\/)/, "") || "1";

/**
 * A stored value in the unit Health keeps for this metric. Undefined when its unit isn't one that
 * can be converted exactly, or when its two names for the unit don't mean the same.
 */
export function inOwnUnit(
  kind: MetricKind,
  own: string,
  value: number,
  unit: string | undefined,
  unitCode: string | undefined,
): number | undefined {
  const named = CODES.get(unit ?? "");
  if (named === undefined || unitCode === undefined) return undefined;
  const code = plain(unitCode);
  if (code === own && named === own) return value;
  const measure = MEASURES[kind];
  if (!measure) return undefined;
  try {
    return resolveUnit(code) === named ? convertUnit(value, named, own, measure) : undefined;
  } catch {
    // A unit Health doesn't know, or one of something else.
    return undefined;
  }
}
