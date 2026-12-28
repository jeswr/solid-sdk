// AUTHORED-BY Claude Opus 5.6
/**
 * The units that Health shows readings in. What is stored stays in Health's own units. Like the
 * language of dates, one choice holds for the whole app: `useHealth` renders again when it changes.
 */
import { dateLocale } from "@/lib/dates";
import type { MetricKind } from "./model";
import type { HealthUnit } from "./units";

export const UNIT_OPTIONS = {
  weight: ["kg", "lb", "st"],
  distance: ["km", "mi"],
  temperature: ["Cel", "[degF]"],
  glucose: ["mmol/L", "mg/dL"],
} as const;
export type UnitSetting = keyof typeof UNIT_OPTIONS;
export type Units = { [Setting in UnitSetting]: (typeof UNIT_OPTIONS)[Setting][number] };
export const UNIT_SETTINGS = Object.keys(UNIT_OPTIONS) as UnitSetting[];

const POUNDS_AND_MILES = new Set(["US", "LR"]);
const FAHRENHEIT = new Set(["US", "LR", "BS", "BZ", "KY", "PW"]);
/** Where a glucose meter usually says mg/dL. */
const MILLIGRAMS = new Set(
  "US AR AT BD BE BR CL CO CY DE DZ EC EG ES FR GE GR ID IL IN IR IT JO JP KR LB LU MX PE PL PT SY TH TN TR TW UY VE YE".split(
    " ",
  ),
);
/** The units people use where the reader's language is from; metric when nothing says where. */
export function localeUnits(locale: string | undefined): Units {
  const own = locale === undefined ? undefined : new Intl.Locale(locale);
  // "en" alone is spoken in too many places to be taken for American.
  const region = own?.region ?? (own?.language === "en" ? undefined : own?.maximize().region) ?? "";
  return {
    weight: POUNDS_AND_MILES.has(region) ? "lb" : "kg",
    distance: POUNDS_AND_MILES.has(region) ? "mi" : "km",
    temperature: FAHRENHEIT.has(region) ? "[degF]" : "Cel",
    glucose: MILLIGRAMS.has(region) ? "mg/dL" : "mmol/L",
  };
}

const NONE: Partial<Units> = {};
let chosen: Partial<Units> = NONE;
const listeners = new Set<() => void>();
/** Health's settings call this with what somebody chose; the rest follows the language. */
export function setChosenUnits(next: Partial<Units> = NONE): void {
  if (UNIT_SETTINGS.every((setting) => next[setting] === chosen[setting])) return;
  chosen = next;
  for (const listener of listeners) listener();
}
export const chosenUnits = (): Partial<Units> => chosen;
export function subscribeUnits(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const units = (): Units => ({ ...localeUnits(dateLocale()), ...chosen });

/** Units people give in two parts. The whole amount is counted in the smaller one. */
export const SPLIT = {
  st: { first: "Stones", second: "Pounds", per: 14, unit: "lb", short: ["st", "lb"] },
  ft: { first: "Feet", second: "Inches", per: 12, unit: "in", short: ["ft", "in"] },
} as const;
export const splitOf = (unit: string | null) =>
  unit !== null && Object.hasOwn(SPLIT, unit) ? SPLIT[unit as keyof typeof SPLIT] : null;

/** The unit a measure is shown in. Somebody who thinks in pounds gives a height in feet. */
export function unitOf(kind: MetricKind, from = units()): HealthUnit | keyof typeof SPLIT | null {
  const { weight, temperature, glucose } = from;
  if (kind === "weight") return weight;
  if (kind === "temperature") return temperature;
  if (kind === "glucose") return glucose;
  if (kind === "height") return weight === "kg" ? "cm" : "ft";
  return null;
}
