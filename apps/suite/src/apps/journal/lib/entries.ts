// AUTHORED-BY Claude Opus 5.6

import {
  dayKey,
  type EntryData,
  excerpt,
  MOODS,
  type Mood,
  markdownToPlainText,
} from "@jeswr/solid-journal";
import { plain, searchTerms } from "@/apps/bookmarks/lib/highlight";
import { dateLocale } from "@/lib/dates";

/** The title, the opening words of an entry without one, or what an entry without words has. */
export function entryHeading(
  entry: Pick<EntryData, "title" | "text" | "images" | "mood" | "location"> & {
    /** New photos that are not in the pod yet. */
    photos?: number;
  },
): string {
  const photos = (entry.images?.length ?? 0) + (entry.photos ?? 0);
  const rest = photos
    ? photos === 1
      ? "Photo"
      : `${photos} photos`
    : entry.mood
      ? `Feeling ${entry.mood}`
      : entry.location?.trim();
  const first = entry.text.split("\n").find((line) => markdownToPlainText(line)) ?? "";
  return entry.title?.trim() || excerpt(first, 60) || rest || "Untitled entry";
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
/** A day, month ("2024-03") or year ("2024") as the reader writes it. */
export function periodName(period: string, today: string, locale = dateLocale()): string {
  if (period.length > 7) return dayName(period, today, locale);
  return noon(`${period}-01-01`.slice(0, 10)).toLocaleDateString(locale, {
    year: "numeric",
    timeZone: "UTC",
    ...(period.length > 4 ? { month: "long" } : {}),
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
  place?: string | undefined;
  /** A day, or the start of one: "2024-03" is a month and "2024" a year. */
  day?: string | undefined;
}
export function filterEntries<T extends EntryData>(
  entries: readonly T[],
  { search, mood, tag, place, day }: EntryFilters,
  timeZone: string,
): T[] {
  const terms = searchTerms(search);
  return entries.filter((entry) => {
    if (day && !dayKey(entry.created, timeZone).startsWith(day)) return false;
    if (mood && entry.mood !== mood) return false;
    if (tag && !entry.tags?.includes(tag)) return false;
    if (place && entry.location !== place) return false;
    if (!terms.length) return true;
    const words = plain(
      [
        entry.title,
        entry.text,
        entry.mood,
        entry.location,
        entry.weather,
        ...(entry.tags ?? []),
      ].join(" "),
    );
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
  counted(entries.flatMap((entry) => entry.location || []));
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
/** Entries with a mood in the last `days` days, oldest first, and an average line: weekly, or
 * monthly over more than a year. */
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
  // Whole weeks counted back from now, so the newest is never a stub.
  const weeks = Map.groupBy(points, (point) =>
    Math.floor(((1 - point.at) * days) / (days > 366 ? 30 : 7)),
  );
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const averages = [...weeks.values()].map((week) => ({
    at: mean(week.map((point) => point.at)),
    level: mean(week.map((point) => point.level)),
  }));
  return { points, averages };
}
/**
 * What was written in a year: how many entries, in which months, and each day's mood, from 1
 * (awful) to 5 (great), or 0 for a day written without one.
 */
export function yearOf(entries: readonly EntryData[], year: number, timeZone: string) {
  const days = new Map<string, number[]>();
  const months = Array.from({ length: 12 }, () => 0);
  let count = 0;
  for (const { created, mood } of entries) {
    const day = dayKey(created, timeZone);
    if (!day.startsWith(`${year}-`)) continue;
    count++;
    const month = Number(day.slice(5, 7)) - 1;
    months[month] = (months[month] as number) + 1;
    const levels = days.get(day) ?? [];
    if (mood) levels.push(MOODS.indexOf(mood) + 1);
    days.set(day, levels);
  }
  return {
    count,
    months,
    days: new Map(
      [...days].map(([day, levels]) => [
        day,
        levels.length
          ? Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length)
          : 0,
      ]),
    ),
  };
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

export interface JournalPhoto<T> {
  url: string;
  entry: T;
  /** Its place among the entry's own photos, from 1. */
  number: number;
}
/** The newest `limit` photos, by the month their entries are about, and how many there are. */
export function photosByMonth<T extends EntryData>(
  entries: readonly T[],
  timeZone: string,
  limit: number,
): { months: { month: string; name: string; photos: JournalPhoto<T>[] }[]; total: number } {
  const all = entries.flatMap((entry) =>
    (entry.images ?? []).map((url, index) => ({ url, entry, number: index + 1 })),
  );
  const months = Map.groupBy(all.slice(0, limit), ({ entry }) =>
    dayKey(entry.created, timeZone).slice(0, 7),
  );
  return {
    total: all.length,
    months: [...months].map(([month, photos]) => ({ month, name: periodName(month, ""), photos })),
  };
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
  "What's one small thing you'd like to do again?",
  "Which part of today would you skip, and which would you repeat?",
  "What have you been putting off, and why?",
  "Write about a place you keep going back to.",
  "What did someone say recently that stayed with you?",
  "What's different from this time last year?",
  "What are you proud of that nobody noticed?",
  "Describe a meal, a walk or a song from this week.",
  "What do you want more of, and what less?",
  "Write a few lines to yourself a year from now.",
  "What worried you lately that turned out fine?",
  "Who would you like to thank, and what for?",
  "What does a good ordinary day look like for you?",
  "What are you reading, watching or making at the moment?",
  "What did you change your mind about?",
  "What helped you when things were hard?",
] as const;
/** A different prompt each day, and the next one each time another is asked for. */
export function promptFor(day: string, skip: number): string {
  const index = noon(day).getTime() / 86_400_000 - 0.5 + skip;
  return PROMPTS[index % PROMPTS.length] as string;
}
