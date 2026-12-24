// AUTHORED-BY Claude Opus 5.6
import { readNumber } from "@/lib/amounts";
import { dateLocale } from "@/lib/dates";
import { isUntimed } from "./data/metrics";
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
/** A reading in its stored unit, without the unit's name. Sleep always names its units. */
export function valueText(kind: MetricKind, value: number): string {
  if (kind === "sleep") return durationText(value);
  return number(value, TENTHS.has(kind) ? 1 : 0);
}
const TENTHS: ReadonlySet<MetricKind> = new Set(["weight", "glucose", "temperature", "height"]);
const UNIT_NAMES: Record<MetricKind, string> = {
  steps: "steps",
  heartRate: "bpm",
  sleep: "",
  weight: "kg",
  systolic: "mmHg",
  diastolic: "mmHg",
  glucose: "mmol/L",
  temperature: "°C",
  oxygen: "%",
  height: "cm",
};
export function unitText(kind: MetricKind): string {
  return UNIT_NAMES[kind];
}
/** A reading with its unit: "73.2 kg", "7 h 12 min", "97%". */
export function readingText(kind: MetricKind, value: number): string {
  const unit = unitText(kind);
  return `${valueText(kind, value)}${unit && unit !== "%" ? ` ${unit}` : unit}`;
}
/** Chart values are in display units, where sleep is in hours. */
export function chartValueText(kind: MetricKind, value: number): string {
  return readingText(kind, kind === "sleep" ? value * HOUR : value);
}
export const isTotal = (kind: MetricKind) => METRICS[kind].sum;
