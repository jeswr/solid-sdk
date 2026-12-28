// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6

import { type MediaRecord, mediaStats } from "@jeswr/solid-media-log";
import { dateLocale } from "@/lib/dates";
import type { Goals } from "./pod-files";
import { localMediaDate, SHELF_KINDS, type ShelfKind, shelfKind, sortMedia } from "./view";

/** "Jan", from a month's index. */
export const monthName = (month: number) =>
  new Date(Date.UTC(2026, month, 1)).toLocaleDateString(dateLocale(), {
    month: "short",
    timeZone: "UTC",
  });
const yearOf = ({ data }: MediaRecord) =>
  data.status === "finished" && data.finished ? Number(data.finished.slice(0, 4)) : undefined;

/** A year with a goal stays available, even if its last entry was moved to another year. */
export function yearsToShow(
  records: readonly MediaRecord[],
  today = localMediaDate(),
  goals: Goals = {},
): number[] {
  const years = records.map(yearOf).filter((year) => year !== undefined);
  const planned = Object.keys(goals).map((key) => Number(key.slice(0, 4)));
  return [...new Set([Number(today.slice(0, 4)), ...years, ...planned])].sort((a, b) => b - a);
}
export interface YearReview {
  year: number;
  total: number;
  kinds: { kind: ShelfKind; count: number }[];
  /** What was finished in each month, in the order it was finished. */
  months: MediaRecord[][];
  /** How many were given each rating, half a star to five. */
  ratings: { rating: number; count: number }[];
  average: number | null;
  /** The highest rated; the latest of those that tie. */
  favourite: MediaRecord | undefined;
}
export function yearReview(records: readonly MediaRecord[], year: number): YearReview {
  // Oldest first, so that months read left to right and top to bottom.
  const finished = sortMedia(
    records.filter((record) => yearOf(record) === year),
    "recent",
  ).reverse();
  const stats = mediaStats(
    finished.map(({ data }) => data),
    year,
  );
  const months: MediaRecord[][] = Array.from({ length: 12 }, () => []);
  for (const record of finished)
    months[Number(record.data.finished?.slice(5, 7)) - 1]?.push(record);
  return {
    year,
    total: finished.length,
    kinds: SHELF_KINDS.map((kind) => ({
      kind,
      count: finished.filter(({ data }) => shelfKind(data.kind) === kind).length,
    })).filter(({ count }) => count > 0),
    months,
    ratings: Array.from({ length: 10 }, (_, index) => {
      const rating = (index + 1) / 2;
      return { rating, count: finished.filter(({ data }) => data.rating === rating).length };
    }),
    average: stats.average,
    favourite: finished.reduce<MediaRecord | undefined>(
      (best, record) =>
        record.data.rating !== undefined && record.data.rating >= (best?.data.rating ?? 0)
          ? record
          : best,
      undefined,
    ),
  };
}

/** Compare calendar dates, not elapsed hours. Feb 29 ends at Feb 28 in a shorter year. */
export function compareYears(
  records: readonly MediaRecord[],
  year: number,
  other: number,
  today: string,
  sameDates: boolean,
) {
  const current = Number(today.slice(0, 4));
  const ongoing = year === current || other === current;
  function period(value: number) {
    const through =
      value === current || (ongoing && sameDates)
        ? `${value}-${today.slice(5) === "02-29" && new Date(Date.UTC(value, 2, 0)).getUTCDate() === 28 ? "02-28" : today.slice(5)}`
        : undefined;
    const included = through
      ? records.filter(({ data }) => data.finished && data.finished <= through)
      : records;
    return { ...yearReview(included, value), through };
  }
  const left = period(year);
  const right = period(other);
  const change = left.total - right.total;
  return { ongoing, left, right, change };
}

export interface Pace {
  /** Share of the goal reached, from 0 to 1. */
  share: number;
  message: string;
}
/** How a year is going against its goal: compared with the day of the year while it lasts. */
export function goalPace(finished: number, goal: number, year: number, today: string): Pace {
  const share = Math.min(1, finished / goal);
  if (finished >= goal)
    return {
      share,
      message: finished === goal ? "Goal reached" : `Goal beaten by ${finished - goal}`,
    };
  const left = goal - finished;
  if (Number(today.slice(0, 4)) !== year) return { share, message: `${left} short of the goal` };
  const start = Date.UTC(year, 0, 1);
  const elapsed = (Date.parse(today) - start) / (Date.UTC(year + 1, 0, 1) - start);
  const ahead = finished - Math.round(goal * elapsed);
  return {
    share,
    message: `${left} to go, ${ahead === 0 ? "on track" : `${Math.abs(ahead)} ${ahead > 0 ? "ahead of" : "behind"} schedule`}`,
  };
}
