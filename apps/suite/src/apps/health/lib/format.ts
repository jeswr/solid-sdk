// AUTHORED-BY Claude Opus 5.6
import { readNumber } from "@/lib/amounts";
import { dateLocale } from "@/lib/dates";
import { isUntimed, valueIn } from "./data/metrics";
import { splitOf, unitOf, units } from "./display-units";
import { METRICS, type Measurement, type MetricKind } from "./model";

const HOUR = 3600;
const number = (value: number, digits: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: digits });
const sameYear = (a: Date, b: Date) => a.getFullYear() === b.getFullYear();
/** Whole local calendar days from `at` to `now`, whatever the clock changes in between. */
export function daysAgo(at: Date, now: Date): number {
  const day = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  return day(now) - day(at);
}
/** "Tue 22 Dec", with the year only when it isn't this one. */
export function shortDay(at: Date, now: Date): string {
  return at.toLocaleDateString(dateLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear(at, now) ? {} : { year: "numeric" }),
  });
}
/** "Today", "Yesterday" or a short date. */
export function dayLabel(at: Date, now: Date): string {
  const days = daysAgo(at, now);
  return days === 0
    ? "Today"
    : days === 1
      ? "Yesterday"
      : days === -1
        ? "Tomorrow"
        : shortDay(at, now);
}
export function timeLabel(at: Date): string {
  return at.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });
}
/** A clock time kept as text (HH:MM), written the reader's way. */
export function clockLabel(time: string): string {
  const at = new Date(`2001-01-01T${time}:00`);
  return Number.isFinite(at.getTime()) ? timeLabel(at) : time;
}
/** "bloating" as it starts a line. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export function momentLabel(at: Date, now: Date): string {
  return `${dayLabel(at, now)}, ${timeLabel(at)}`;
}
/** When a reading was taken: its day, and its time when somebody recorded one. */
export const whenLabel = (entry: Measurement, now: Date): string =>
  isUntimed(entry) ? dayLabel(entry.at, now) : momentLabel(entry.at, now);
/** A calendar date kept as text (YYYY-MM-DD): "14 May 2019". */
export function dateText(date: string): string {
  const at = new Date(`${date}T12:00:00`);
  return Number.isFinite(at.getTime())
    ? at.toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" })
    : date;
}
/** "17 – 23 Dec", "28 Dec – 3 Jan". Both ends are included. */
export function spanLabel(first: Date, last: Date, now: Date): string {
  const end = last.toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
    ...(sameYear(last, now) ? {} : { year: "numeric" }),
  });
  const start = first.toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
  return `${start} – ${end}`;
}
/** "Dec 2024 – Dec 2025", for a period of about a year. */
export function monthsLabel(first: Date, last: Date): string {
  const month = (at: Date) =>
    at.toLocaleDateString(dateLocale(), { month: "short", year: "numeric" });
  return `${month(first)} – ${month(last)}`;
}
/** Seconds as people say them: "7 h 12 min". */
export function durationText(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
/**
 * A whole number as people type it, with or without the separators their own writing uses:
 * "10,000", "10.000", "10 000" and "1,00,000" are all grouped digits. NaN for anything else.
 */
export function wholeNumber(text: string): number {
  const typed = text.trim();
  const grouped = /^\d{1,3}(?:[,.'’\s]\d{2,3})*[,.'’\s]\d{3}$/.test(typed);
  const digits = grouped ? typed.replace(/\D/g, "") : typed;
  return /^\d+$/.test(digits) ? Number(digits) : Number.NaN;
}
/** A measure that never reaches a thousand: "75.5" or "75,5". NaN for anything else. */
export function measuredNumber(text: string): number {
  const read = readNumber(text, { thousands: false });
  return read.kind === "number" ? Number(read.value) : Number.NaN;
}
/** Whether hours reach a goal in hours. Both were divided from seconds, so compare those. */
export const reachesHours = (hours: number, goal: number) =>
  Math.round(hours * HOUR) >= Math.round(goal * HOUR);
const TENTHS: ReadonlySet<MetricKind> = new Set(["weight", "glucose", "temperature", "height"]);
/** Units whose smallest step anybody writes is one. */
const digitsOf = (kind: MetricKind) => (TENTHS.has(kind) && unitOf(kind) !== "mg/dL" ? 1 : 0);
const rounded = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
/** An amount in the unit it is counted in: pounds for stones, inches for feet. */
const counted = (kind: MetricKind, value: number) => {
  const unit = unitOf(kind);
  return unit === null ? value : valueIn(kind, value, splitOf(unit)?.unit ?? unit);
};
function amountText(kind: MetricKind, amount: number): string {
  const split = splitOf(unitOf(kind));
  if (!split) return number(amount, digitsOf(kind));
  // Rounded before it is split, so that nothing is 5 ft 12 in.
  const whole = rounded(amount, 1);
  const first = Math.floor(whole / split.per);
  return `${number(first, 0)} ${split.short[0]} ${number(whole - first * split.per, 1)} ${split.short[1]}`;
}
/** A stored reading without the unit's name. Sleep, stones and feet always name theirs. */
export function valueText(kind: MetricKind, value: number): string {
  if (kind === "sleep") return durationText(value);
  return amountText(kind, counted(kind, value));
}
const UNIT_NAMES: Record<
  Exclude<MetricKind, "weight" | "glucose" | "temperature" | "height">,
  string
> = {
  steps: "steps",
  heartRate: "bpm",
  sleep: "",
  systolic: "mmHg",
  diastolic: "mmHg",
  oxygen: "%",
};
const SYMBOLS: Readonly<Record<string, string>> = { Cel: "°C", "[degF]": "°F" };
export function unitText(kind: MetricKind): string {
  const unit = unitOf(kind);
  if (unit === null) return UNIT_NAMES[kind as keyof typeof UNIT_NAMES];
  return splitOf(unit) ? "" : (SYMBOLS[unit] ?? unit);
}
const joined = (text: string, unit: string) => `${text}${unit && unit !== "%" ? ` ${unit}` : unit}`;
/** A reading with its unit: "73.2 kg", "7 h 12 min", "97%". */
export function readingText(kind: MetricKind, value: number): string {
  return joined(valueText(kind, value), unitText(kind));
}
/** Chart values are in display units, where sleep is in hours. */
export function chartValueText(kind: MetricKind, value: number): string {
  return readingText(kind, kind === "sleep" ? value * HOUR : value);
}
type Compared = "weight" | "glucose";
function differenceText(kind: Compared, amount: number): string | null {
  const size = rounded(Math.abs(amount), digitsOf(kind));
  if (!size) return null;
  const split = splitOf(unitOf(kind));
  return split && size < split.per
    ? `${number(size, 1)} ${split.short[1]}`
    : joined(amountText(kind, size), unitText(kind));
}
/** How big a difference between stored values is: "1.5 kg", "3.3 lb". Null when none is left to see. */
export const changeText = (kind: Compared, difference: number): string | null =>
  differenceText(kind, counted(kind, difference));
/** The difference between two readings as they are shown, so that the sum on paper is right. */
export function gapText(kind: Compared, from: number, to: number): string | null {
  const shown = (value: number) => rounded(counted(kind, value), digitsOf(kind));
  return differenceText(kind, shown(to) - shown(from));
}
/** What a chart's axis counts in, and how. Stones and feet go in parts there. */
export function chartScale(kind: MetricKind): { unit: string; of(value: number): number } {
  const unit = unitOf(kind);
  return unit === null
    ? { unit: kind === "sleep" ? "h" : unitText(kind), of: (value) => value }
    : {
        unit: unitText(kind) || unit,
        of: (value) => valueIn(kind, value, unit === "st" ? "[stone_av]" : unit),
      };
}

const METRES = { km: 1000, mi: 1609.344 } as const;
const METRES_IN_A_FOOT = 0.3048;
export const distanceUnit = () => units().distance;
/** Metres in the unit that distances are shown in. */
export const distanceIn = (metres: number) => metres / METRES[distanceUnit()];
export const metresInUnit = () => METRES[distanceUnit()];
export const distanceText = (metres: number, digits = 1) =>
  `${number(distanceIn(metres), digits)} ${distanceUnit()}`;
/** Climbs go in feet with miles. */
export const climbUnit = () => (distanceUnit() === "mi" ? "ft" : "m");
export const climbIn = (metres: number) =>
  climbUnit() === "ft" ? metres / METRES_IN_A_FOOT : metres;
export const climbText = (metres: number) => `${Math.round(climbIn(metres))} ${climbUnit()}`;
export const isTotal = (kind: MetricKind) => METRICS[kind].sum;
