// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
import { orderedEvents } from "./activity";
import type { ChangeEvent, DayGroup } from "./types";
import { ActivityError, isText, requireValid, validateTime } from "./validation";

/** Newest local day first, newest event first within each day (stream order for ties). */
export function groupActivityByDay(
  events: readonly ChangeEvent[],
  timeZone: string,
): DayGroup<ChangeEvent>[] {
  requireValid(isText(timeZone) && timeZone.trim() === timeZone, "invalid-time-zone");
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      calendar: "gregory",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw new ActivityError("invalid-time-zone");
  }
  const groups = new Map<string, ChangeEvent[]>();
  for (const event of orderedEvents(events).sort((a, b) => b.at - a.at)) {
    const parts = Object.fromEntries(
      formatter.formatToParts(event.at).map(({ type, value }) => [type, value]),
    );
    const year = parts.year as string;
    requireValid(year.length <= 4, "invalid-time");
    const date = `${year.padStart(4, "0")}-${parts.month}-${parts.day}`;
    const items = groups.get(date);
    if (items) items.push(event);
    else groups.set(date, [event]);
  }
  return [...groups]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, items]) => ({ date, items }));
}

/** Recent's section headers (04-drive §2.3), newest first. */
export const RECENT_DAY_LABELS = ["Today", "Yesterday", "Earlier this week", "Earlier"] as const;
export type RecentDayLabel = (typeof RECENT_DAY_LABELS)[number];

export interface RecentDaySection<T> {
  readonly label: RecentDayLabel;
  readonly items: readonly T[];
}

// Grouping only reads an event's time. A placeholder address keeps a listing whose
// addresses are not in canonical form from failing the activity stream's validation.
const PLACEHOLDER = "https://recent.invalid/";
const LAST_TIME = 253402300799999;

function marker(id: string, at: number): ChangeEvent {
  return {
    id,
    fileId: id,
    url: PLACEHOLDER,
    kind: "resource",
    actor: PLACEHOLDER,
    type: "updated",
    at,
  };
}

/** The calendar day `delta` days from a `YYYY-MM-DD` day. */
function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10);
}

/**
 * Split a listing into Today / Yesterday / Earlier this week / Earlier by each item's local
 * calendar day in `timeZone`. Weeks start on Monday. Items keep their given order within a
 * section, empty sections are left out, and an item with no usable time is "Earlier".
 */
export function groupRecentByDay<T extends { readonly modified?: Date | undefined }>(
  items: readonly T[],
  now: Date,
  timeZone: string,
): RecentDaySection<T>[] {
  const nowAt = now.getTime();
  validateTime(nowAt);
  const events = [marker("now", nowAt)];
  items.forEach((item, index) => {
    const at = item.modified?.getTime();
    if (at !== undefined && Number.isSafeInteger(at) && at >= 0 && at <= LAST_TIME)
      events.push(marker(String(index), at));
  });
  const days = groupActivityByDay(events, timeZone);
  const today = (
    days.find((day) => day.items.some((event) => event.id === "now")) as DayGroup<ChangeEvent>
  ).date;
  const yesterday = shiftDay(today, -1);
  // 0 is Sunday; Monday starts the week.
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = shiftDay(today, -((weekday + 6) % 7));
  const labels = new Map<string, RecentDayLabel>();
  for (const day of days) {
    // A clock ahead of this device still reads as today.
    const label: RecentDayLabel =
      day.date >= today
        ? "Today"
        : day.date === yesterday
          ? "Yesterday"
          : day.date >= weekStart
            ? "Earlier this week"
            : "Earlier";
    for (const event of day.items) labels.set(event.id, label);
  }
  const sections = new Map<RecentDayLabel, T[]>(RECENT_DAY_LABELS.map((label) => [label, []]));
  items.forEach((item, index) => {
    (sections.get(labels.get(String(index)) ?? "Earlier") as T[]).push(item);
  });
  return RECENT_DAY_LABELS.map((label) => ({ label, items: sections.get(label) as T[] })).filter(
    (section) => section.items.length > 0,
  );
}
