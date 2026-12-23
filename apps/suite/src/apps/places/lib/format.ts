// AUTHORED-BY Claude Opus 5.6
import { type JourneyData, localDay, type VisitData } from "@jeswr/solid-places";

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;
export const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
export const time = (at: Date) =>
  at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Noon, so that no clock change moves the date. */
export const dayDate = (day: string) => new Date(`${day}T12:00:00`);
export function addDays(day: string, count: number): string {
  const at = dayDate(day);
  at.setDate(at.getDate() + count);
  return localDay(at);
}
/** "28 Nov", with the year when it is not this one. */
export function shortDate(at: Date, now = new Date()): string {
  return at.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
/** "Today", "Yesterday" or "Tuesday 22 December". */
export function dayTitle(day: string, now = new Date()): string {
  const today = localDay(now);
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayDate(day)
    .toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    })
    .replace(",", "");
}
/** "45 min", "8 h 30 min" or "2 days 3 h". */
export function duration(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} days ${hours % 24} h` : `${days} days`;
}
export function distance(metres: number): string {
  if (metres < 995) return `${Math.round(metres / 10) * 10} m`;
  const kilometres = metres / 1000;
  return `${kilometres.toLocaleString("en-GB", {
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
export const journeyTitle = ({ activityType, distance: metres }: JourneyData) =>
  `${TRAVELLED[activityType]} ${distance(metres)}`;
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
