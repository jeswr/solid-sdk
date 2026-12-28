// AUTHORED-BY Claude Opus 5.6

import { type JourneyData, localDay, type VisitData } from "@jeswr/solid-places";
import { dateLocale } from "@/lib/dates";

// Dates, times and numbers follow the reader's own settings. Tests name a locale.
export const plural = (count: number, one: string, many = `${one}s`, locale = dateLocale()) =>
  `${count.toLocaleString(locale)} ${count === 1 ? one : many}`;
export const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
export const time = (at: Date, locale = dateLocale()) =>
  at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
/** "Fri 8 Jan": some locales put a comma before a number, where a line of text needs none. */
const plain = (text: string) => text.replace(/^(\p{L}+), (?=\d)/u, "$1 ");

/** Noon, so that no clock change moves the date. */
export const dayDate = (day: string) => new Date(`${day}T12:00:00`);
export function addDays(day: string, count: number): string {
  const at = dayDate(day);
  at.setDate(at.getDate() + count);
  return localDay(at);
}
/** "28 Nov", with the year when it is not this one. */
export function shortDate(at: Date, now = new Date(), locale = dateLocale()): string {
  return at.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
/** "Today", "Yesterday" or "Tuesday 22 December". */
export function dayTitle(day: string, now = new Date(), locale = dateLocale()): string {
  const today = localDay(now);
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return plain(
    dayDate(day).toLocaleDateString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    }),
  );
}
/** A day in full, for a control that says nothing else about it. */
export const fullDate = (at: Date, locale = dateLocale()) =>
  at.toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
export const monthName = (at: Date, year: boolean, locale = dateLocale()) =>
  at.toLocaleDateString(locale, { month: "long", ...(year ? { year: "numeric" } : {}) });
/** "45 min", "8 h 30 min" or "2 days 3 h". */
export function duration(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} days ${hours % 24} h` : `${days} days`;
}
export function distance(metres: number, locale = dateLocale()): string {
  if (metres < 995) return `${Math.round(metres / 10) * 10} m`;
  const kilometres = metres / 1000;
  return `${kilometres.toLocaleString(locale, {
    maximumFractionDigits: kilometres < 100 ? 1 : 0,
  })} km`;
}
const TRAVELLED: Record<JourneyData["activityType"], string> = {
  walking: "Walked",
  cycling: "Cycled",
  running: "Ran",
  driving: "Drove",
  train: "Train,",
  bus: "Bus,",
  flight: "Flew",
  ferry: "Ferry,",
  other: "Travelled",
};
/** "Cycled 1.5 km" */
export const journeyTitle = (
  { activityType, distance: metres }: Pick<JourneyData, "activityType" | "distance">,
  locale = dateLocale(),
) => `${TRAVELLED[activityType]} ${distance(metres, locale)}`;
/** Only a guess worth doubting is worth mentioning. */
export function doubt({ confidence }: VisitData): string | undefined {
  return confidence !== undefined && confidence < 0.5
    ? `Uncertain: ${Math.round(confidence * 100)}% likely to be this place`
    : undefined;
}
/** The value for a time field. */
export const clock = (at: Date) =>
  `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
/** A day and a time field as an instant, or undefined while either is incomplete. */
export function instantAt(day: string, at: string): Date | undefined {
  if (!/^\d{2}:\d{2}$/.test(at)) return undefined;
  const value = new Date(`${day}T${at}:00`);
  return Number.isNaN(value.getTime()) ? undefined : value;
}
/** A name in a message, which a very long one would fill. */
export const brief = (name: string) =>
  name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name;
