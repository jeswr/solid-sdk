// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  type MediaEntry,
  type MediaKind,
  type MediaRecord,
  type MediaStatus,
  mediaImportKey,
  STATUSES,
} from "@jeswr/solid-media-log";

/** What the shelves are divided into; single episodes stand with their series. */
export type ShelfKind = Exclude<MediaKind, "episode">;
export const SHELF_KINDS: readonly ShelfKind[] = ["film", "tv", "book", "game"];
export const shelfKind = (kind: MediaKind): ShelfKind => (kind === "episode" ? "tv" : kind);

/** One of them. */
export const KIND_LABELS: Record<MediaKind, string> = {
  film: "Film",
  tv: "TV series",
  episode: "TV episode",
  book: "Book",
  game: "Game",
};
/** A shelf of them. */
export const SHELF_LABELS: Record<ShelfKind, string> = {
  film: "Films",
  tv: "TV",
  book: "Books",
  game: "Games",
};
export const STATUS_LABELS: Record<MediaStatus, string> = {
  want: "Want to try",
  "in-progress": "In progress",
  finished: "Finished",
  abandoned: "Gave up",
};
/** The same four states, in the words people use for each kind. */
export function statusLabel(status: MediaStatus, kind: MediaKind): string {
  if (status === "finished" || status === "abandoned") return STATUS_LABELS[status];
  const words = {
    film: ["Want to watch", "Watching"],
    tv: ["Want to watch", "Watching"],
    book: ["Want to read", "Reading"],
    game: ["Want to play", "Playing"],
  }[shelfKind(kind)] as [string, string];
  return words[status === "want" ? 0 : 1];
}
/** "Watch again", for logging another time through. */
export function againLabel(kind: MediaKind): string {
  return { film: "Watch again", tv: "Watch again", book: "Read again", game: "Play again" }[
    shelfKind(kind)
  ];
}
export function creatorLabel(kind: MediaKind): string {
  return { film: "Director", tv: "Creator", book: "Author", game: "Studio" }[shelfKind(kind)];
}
/** "2 books", "1 film", "3 series". */
export function countLabel(kind: ShelfKind, count: number): string {
  const [one, many] = {
    film: ["film", "films"],
    tv: ["series", "series"],
    book: ["book", "books"],
    game: ["game", "games"],
  }[kind] as [string, string];
  return `${count} ${count === 1 ? one : many}`;
}
/** The service an item came from; nothing for what was typed in here. */
export function sourceName({ source }: MediaEntry): string | undefined {
  return source === "Manual" || source === "Demo" ? undefined : source;
}
/** Where someone is in an item, when that was recorded. */
export function progressLabel({ progress, progressUnit }: MediaEntry): string | undefined {
  if (progress === undefined) return undefined;
  return progressUnit === "page"
    ? `Page ${progress}`
    : progressUnit === "episode"
      ? `Episode ${progress}`
      : `Progress ${progress}`;
}
/** Books are counted in pages and series in episodes; films and games are not counted. */
export function progressUnitFor(kind: MediaKind): MediaEntry["progressUnit"] {
  return kind === "book" ? "page" : shelfKind(kind) === "tv" ? "episode" : undefined;
}
/** How far one tap moves it on. */
export const progressStep = (kind: MediaKind) => (kind === "book" ? 10 : 1);

export type MediaSort = "recent" | "title" | "rating" | "year";
export const SORT_LABELS: Record<MediaSort, string> = {
  recent: "Recent",
  title: "Title",
  rating: "Rating",
  year: "Year",
};
export interface MediaFilters {
  kind: "all" | ShelfKind;
  status: "all" | MediaStatus;
  query: string;
  sort: MediaSort;
  list: boolean;
}
/** The shelf someone is looking at, kept in the address so that Back and links work. */
export function readFilters(params: Pick<URLSearchParams, "get">): MediaFilters {
  const oneOf = <T extends string>(name: string, values: readonly T[], fallback: T): T => {
    const value = params.get(name) as T | null;
    return value !== null && values.includes(value) ? value : fallback;
  };
  return {
    kind: oneOf<MediaFilters["kind"]>("kind", SHELF_KINDS, "all"),
    status: oneOf<MediaFilters["status"]>("status", STATUSES, "all"),
    query: params.get("q")?.trim() ?? "",
    sort: oneOf("sort", Object.keys(SORT_LABELS) as MediaSort[], "recent"),
    list: params.get("view") === "list",
  };
}
export function shelfHref(filters: Partial<MediaFilters>): string {
  const params = new URLSearchParams();
  if (filters.kind && filters.kind !== "all") params.set("kind", filters.kind);
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  if (filters.query) params.set("q", filters.query);
  if (filters.sort && filters.sort !== "recent") params.set("sort", filters.sort);
  if (filters.list) params.set("view", "list");
  const search = params.toString();
  return search ? `/media?${search}` : "/media";
}

/** When something last happened to an item: its own dates first, then the pod's. */
const lastDate = ({ data, modified }: MediaRecord) =>
  data.finished ?? data.started ?? modified?.slice(0, 10) ?? "";
const byTitle = (a: MediaRecord, b: MediaRecord) =>
  a.data.title.localeCompare(b.data.title, undefined, { sensitivity: "base", numeric: true });
const newest = (a: string, b: string) => (a === b ? 0 : a > b ? -1 : 1);
const ORDER: Record<MediaSort, (a: MediaRecord, b: MediaRecord) => number> = {
  recent: (a, b) => newest(lastDate(a), lastDate(b)),
  title: byTitle,
  rating: (a, b) => (b.data.rating ?? 0) - (a.data.rating ?? 0),
  year: (a, b) => (b.data.year ?? 0) - (a.data.year ?? 0),
};
export function sortMedia(records: readonly MediaRecord[], sort: MediaSort): MediaRecord[] {
  return [...records].sort((a, b) => ORDER[sort](a, b) || byTitle(a, b));
}
const ofKind = (records: readonly MediaRecord[], kind: MediaFilters["kind"]) =>
  records.filter(({ data }) => kind === "all" || shelfKind(data.kind) === kind);

export function filterMedia(records: readonly MediaRecord[], filters: MediaFilters): MediaRecord[] {
  const words = filters.query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = ofKind(records, filters.kind).filter(({ data }) => {
    if (filters.status !== "all" && data.status !== filters.status) return false;
    const text = [
      data.title,
      data.creator,
      data.year,
      data.review,
      KIND_LABELS[data.kind],
      sourceName(data),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
  return sortMedia(found, filters.sort);
}
export interface FrontPage {
  continuing: MediaRecord[];
  next: MediaRecord[];
  finished: MediaRecord[];
}
/** What someone is in the middle of, what is next, and what they finished lately. */
export function frontPage(
  records: readonly MediaRecord[],
  kind: MediaFilters["kind"] = "all",
): FrontPage {
  const shelf = sortMedia(ofKind(records, kind), "recent");
  const having = (status: MediaStatus) => shelf.filter(({ data }) => data.status === status);
  return {
    continuing: having("in-progress"),
    next: having("want"),
    // An undated one may be from any time, so it is not recent.
    finished: having("finished")
      .filter(({ data }) => data.finished)
      .slice(0, 12),
  };
}
/** Every logged time through the same work, newest first, the given one included. */
export function historyOf(records: readonly MediaRecord[], record: MediaRecord): MediaRecord[] {
  const key = mediaImportKey(record.data);
  return sortMedia(
    records.filter(({ data }) => mediaImportKey(data) === key),
    "recent",
  );
}

/** Only fields changed in the editor enter the persistence queue. */
export function entryPatch(before: MediaEntry, after: MediaEntry): Partial<MediaEntry> {
  const patch: Partial<MediaEntry> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<
    keyof MediaEntry
  >) {
    if (before[key] !== after[key]) Object.assign(patch, { [key]: after[key] });
  }
  return patch;
}
/** What changes with a new status: starting and finishing are dated today unless already dated. */
export function statusPatch(
  data: MediaEntry,
  status: MediaStatus,
  today = localMediaDate(),
): Partial<MediaEntry> {
  if (status === "finished") {
    // A start noted ahead of today cannot be followed by finishing today.
    const finished = data.started && data.started > today ? data.started : today;
    return { status, finished: data.finished ?? finished };
  }
  return {
    status,
    finished: undefined,
    ...(status === "in-progress" ? { started: data.started ?? today } : {}),
  };
}

/** The dates an item had while it was finished, and the start that a later status gave it. */
export interface FinishedDates {
  started: string | undefined;
  finished: string | undefined;
  given?: string | undefined;
}
/** Going back to finished brings back its dates, except a start that was changed since. */
export function finishedAgain(
  data: MediaEntry,
  dates: FinishedDates,
  today = localMediaDate(),
): Partial<MediaEntry> {
  const started = data.started === dates.given ? dates.started : data.started;
  if (dates.finished && started && started > dates.finished)
    return statusPatch({ ...data, finished: undefined }, "finished", today);
  return {
    started,
    ...statusPatch({ ...data, started, finished: dates.finished }, "finished", today),
  };
}

/** Use the user's calendar day, including near UTC midnight. */
export function localMediaDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
