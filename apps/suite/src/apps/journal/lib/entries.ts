// AUTHORED-BY Claude Opus 5.6

import {
  dayKey,
  type EntryData,
  excerpt,
  MOODS,
  type Mood,
  markdownToPlainText,
} from "@jeswr/solid-journal";
import { searchTerms } from "@/apps/bookmarks/lib/highlight";
import { dateLocale } from "@/lib/dates";

/** The title, or the opening words of an entry without one. */
export function entryHeading(entry: Pick<EntryData, "title" | "text">): string {
  const first = entry.text.split("\n").find((line) => markdownToPlainText(line)) ?? "";
  return entry.title?.trim() || excerpt(first, 60) || "Untitled entry";
}
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
/** "Wednesday 23 December" as the reader writes it, with the year once it is not this one. */
export function dayName(day: string, today: string, locale = dateLocale()): string {
  return noon(day).toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}
/** Today and Yesterday by name; other days have none. */
export function relativeDay(day: string, today: string): string | undefined {
  const days = (noon(today).getTime() - noon(day).getTime()) / 86_400_000;
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : undefined;
}
export function timeOfDay(date: Date, locale = dateLocale()): string {
  return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

export interface EntryFilters {
  search: string;
  mood?: Mood | undefined;
  tag?: string | undefined;
  day?: string | undefined;
}
export function filterEntries<T extends EntryData>(
  entries: readonly T[],
  { search, mood, tag, day }: EntryFilters,
  timeZone: string,
): T[] {
  const terms = searchTerms(search);
  return entries.filter((entry) => {
    if (day && dayKey(entry.created, timeZone) !== day) return false;
    if (mood && entry.mood !== mood) return false;
    if (tag && !entry.tags?.includes(tag)) return false;
    const words = [
      entry.title,
      entry.text,
      entry.mood,
      entry.location,
      entry.weather,
      ...(entry.tags ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase("en-GB");
    return terms.every((term) => words.includes(term));
  });
}
/** How often each value is used, the most used first. */
function counted(values: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en-GB"));
}
export const entryTags = (entries: readonly EntryData[]) =>
  counted(entries.flatMap((entry) => [...new Set(entry.tags ?? [])]));
export const entryPlaces = (entries: readonly EntryData[]) =>
  counted(entries.flatMap((entry) => entry.location || [])).map(([place]) => place);
/** Best first, and only moods that were recorded. */
export function entryMoods(entries: readonly EntryData[]): [Mood, number][] {
  return MOODS.toReversed()
    .map((mood): [Mood, number] => [mood, entries.filter((entry) => entry.mood === mood).length])
    .filter(([, count]) => count > 0);
}

export interface MoodPoint {
  /** Position across the period, 0 at its start and 1 now. */
  at: number;
  /** 1 (awful) to 5 (great). */
  level: number;
  entry: EntryData;
}
/** Entries with a mood in the last `days` days, oldest first, and a weekly average line. */
export function moodHistory(entries: readonly EntryData[], now: Date, days: number) {
  const start = now.getTime() - days * 86_400_000;
  const points = entries
    .flatMap((entry): MoodPoint[] => {
      const at = (entry.created.getTime() - start) / (now.getTime() - start);
      return entry.mood && at >= 0 && at <= 1
        ? [{ at, level: MOODS.indexOf(entry.mood) + 1, entry }]
        : [];
    })
    .sort((a, b) => a.at - b.at);
  const weeks = new Map<number, MoodPoint[]>();
  for (const point of points) {
    // Whole weeks counted back from now, so the newest is never a stub.
    const week = Math.floor(((1 - point.at) * days) / 7);
    weeks.set(week, [...(weeks.get(week) ?? []), point]);
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const averages = [...weeks.values()].map((week) => ({
    at: mean(week.map((point) => point.at)),
    level: mean(week.map((point) => point.level)),
  }));
  return { points, averages };
}
/** The same moods as numbers, a month a row, newest first. */
export function moodMonths(entries: readonly EntryData[], timeZone: string, locale = dateLocale()) {
  const months = new Map<string, Record<Mood, number>>();
  for (const { created, mood } of entries) {
    if (!mood) continue;
    const month = dayKey(created, timeZone).slice(0, 7);
    const row = months.get(month) ?? { awful: 0, bad: 0, okay: 0, good: 0, great: 0 };
    row[mood]++;
    months.set(month, row);
  }
  return [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, counts]) => ({
      month,
      name: noon(`${month}-01`).toLocaleDateString(locale, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }),
      counts,
    }));
}

/** Somewhere to start. Fixed text in the app: nothing about the journal is sent or analysed. */
export const PROMPTS = [
  "What happened today that you'd like to remember?",
  "What made you smile?",
  "Who did you spend time with, and what did you talk about?",
  "What took more effort than you expected?",
  "What are you looking forward to?",
  "Describe where you are right now.",
  "What did you learn today?",
  "What would you tell a friend about this week?",
  "What are you grateful for today?",
  "What's on your mind that you haven't said out loud?",
  "What did you eat, hear or read that was worth noting?",
  "What would you do differently tomorrow?",
] as const;
/** A different prompt each day, and the next one each time another is asked for. */
export function promptFor(day: string, skip: number): string {
  const index = noon(day).getTime() / 86_400_000 - 0.5 + skip;
  return PROMPTS[index % PROMPTS.length] as string;
}
