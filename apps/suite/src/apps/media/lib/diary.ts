// AUTHORED-BY Claude Opus 5.6
import { type MediaRecord, mediaImportKey } from "@jeswr/solid-media-log";
import { localMediaDate, type MediaFilters, SHELF_KINDS, shelfKind, sortMedia } from "./view";

export interface DiaryMonth {
  /** "2026-12". */
  month: string;
  records: MediaRecord[];
}
export interface Diary {
  /** The year shown; the latest that has something in it, unless another was asked for. */
  year: number;
  /** Every year with something in it, latest first. */
  years: number[];
  months: DiaryMonth[];
  total: number;
  /** Finished, but nobody knows when. */
  undated: number;
  /** Whether something had been finished before the time that this record is of. */
  again: (record: MediaRecord) => boolean;
}
export type DiaryKind = MediaFilters["kind"];
export function readKind(value: string | null): DiaryKind {
  return SHELF_KINDS.find((kind) => kind === value) ?? "all";
}
/** The address of a page that shows one year, and one kind if asked. */
export function yearHref(
  page: "year" | "diary",
  { year, kind = "all", month }: { year?: number; kind?: DiaryKind; month?: string },
): string {
  const params = new URLSearchParams();
  if (year) params.set("year", String(year));
  if (kind !== "all") params.set("kind", kind);
  if (month) params.set("month", month);
  const search = params.toString();
  return `/media/${page}${search ? `?${search}` : ""}`;
}

/** Everything that was finished in a year, latest first, month by month. */
export function mediaDiary(
  records: readonly MediaRecord[],
  kind: DiaryKind,
  asked: string | null,
  today = localMediaDate(),
): Diary {
  const finished = sortMedia(records, "recent").filter(({ data }) => data.status === "finished");
  const shown = finished.filter(({ data }) => kind === "all" || shelfKind(data.kind) === kind);
  const dated = shown.filter(({ data }) => data.finished);
  const dayOf = ({ data }: MediaRecord) => data.finished as string;
  const yearOf = (record: MediaRecord) => Number(dayOf(record).slice(0, 4));
  const years = [...new Set(dated.map(yearOf))];
  const year = /^\d{4}$/.test(asked ?? "")
    ? Number(asked)
    : (years[0] ?? Number(today.slice(0, 4)));
  const months = new Map<string, MediaRecord[]>();
  for (const record of dated.filter((item) => yearOf(item) === year)) {
    const month = dayOf(record).slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), record]);
  }
  /** The day each work was first finished, as far as is known; none when that has no date. */
  const first = new Map<string, string>();
  // They come latest first, and those without a date last of all.
  for (const { data } of [...dated, ...finished.filter(({ data: { finished: day } }) => !day)])
    first.set(mediaImportKey(data), data.finished ?? "");
  return {
    year,
    years,
    months: [...months].map(([month, items]) => ({ month, records: items })),
    total: [...months.values()].reduce((sum, items) => sum + items.length, 0),
    undated: shown.length - dated.length,
    again: ({ data }) =>
      !!data.repeatCount || (first.get(mediaImportKey(data)) as string) < (data.finished as string),
  };
}
