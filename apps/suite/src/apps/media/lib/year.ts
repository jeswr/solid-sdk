// AUTHORED-BY Claude Opus 5.6

import { type MediaRecord, mediaStats } from "@jeswr/solid-media-log";
import { dateLocale } from "@/lib/dates";
import { localMediaDate, SHELF_KINDS, type ShelfKind, shelfKind, sortMedia } from "./view";

/** "Jan", from a month's index. */
export const monthName = (month: number) =>
  new Date(Date.UTC(2026, month, 1)).toLocaleDateString(dateLocale(), {
    month: "short",
    timeZone: "UTC",
  });
const yearOf = ({ data }: MediaRecord) =>
  data.status === "finished" && data.finished ? Number(data.finished.slice(0, 4)) : undefined;

/** This year, and the others that have something finished in them, latest first. */
export function yearsToShow(records: readonly MediaRecord[], today = localMediaDate()): number[] {
  const years = records.map(yearOf).filter((year) => year !== undefined);
  return [...new Set([Number(today.slice(0, 4)), ...years])].sort((a, b) => b - a);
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
  const finished = sortMedia(records, "recent")
    .filter((record) => yearOf(record) === year)
    .reverse();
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
