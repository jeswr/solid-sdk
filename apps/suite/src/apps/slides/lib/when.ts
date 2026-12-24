// AUTHORED-BY Claude Opus 5.6
import { formatDay } from "@/lib/dates";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"} ago`;
/** When something changed, as people say it: "5 minutes ago", "yesterday", "3 Mar 2025". */
export function whenChanged(at: Date, now: number): string {
  const ago = now - at.getTime();
  if (ago < MINUTE) return "just now";
  if (ago < HOUR) return count(Math.floor(ago / MINUTE), "minute");
  const today = new Date(now);
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((day(today).getTime() - day(at).getTime()) / (24 * HOUR));
  if (days <= 0) return count(Math.floor(ago / HOUR), "hour");
  if (days === 1) return "yesterday";
  if (days < 7) return count(days, "day");
  const pad = (value: number) => String(value).padStart(2, "0");
  return formatDay(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`);
}
