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

import { addedAt, localDay } from "./added";
import { progressUnitFor, progressWords } from "./progress";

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
/** Seen in one sitting, so another time is logged as finished, not as something in progress. */
export const oneSitting = (kind: MediaKind) => kind === "film" || kind === "episode";
/** "Read again", for logging another time through. */
export function againLabel(kind: MediaKind): string {
  return {
    film: "Watched again",
    episode: "Watched again",
    tv: "Watch again",
    book: "Read again",
    game: "Play again",
  }[kind];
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
/** "Read 3 times". */
export function timesLabel(kind: MediaKind, times: number): string {
  const verb = { film: "Watched", tv: "Watched", book: "Read", game: "Played" }[shelfKind(kind)];
  return `${verb} ${times} times`;
}
/** The service an item came from; nothing for what was typed in here. */
export function sourceName({ source }: MediaEntry): string | undefined {
  return source === "Manual" || source === "Demo" ? undefined : source;
}
export type MediaSort = "recent" | "added" | "title" | "rating" | "year" | "mine";
export const SORT_LABELS: Record<MediaSort, string> = {
  mine: "My order",
  recent: "Recent",
  added: "Date added",
  title: "Title",
  rating: "Rating",
  year: "Year",
};
export const RATING_LABELS = {
  any: "Any rating",
  "5": "5 stars",
  "4": "4 stars and up",
  "3": "3 stars and up",
  none: "Not rated",
} as const;
export type RatingFilter = keyof typeof RATING_LABELS;
export interface MediaFilters {
  kind: "all" | ShelfKind;
  status: "all" | MediaStatus;
  query: string;
  rating: RatingFilter;
  /** The first year of the decade something came out in. */
  decade?: number | undefined;
  /** The year it was finished in. */
  finishedIn?: number | undefined;
  sort: MediaSort;
  list: boolean;
}
/** The shelf someone is looking at, kept in the address so that Back and links work. */
export function readFilters(params: Pick<URLSearchParams, "get">): MediaFilters {
  const oneOf = <T extends string>(name: string, values: readonly T[], fallback: T): T => {
    const value = params.get(name) as T | null;
    return value !== null && values.includes(value) ? value : fallback;
  };
  const year = (name: string) => {
    const value = params.get(name) ?? "";
    return /^\d{4}$/.test(value) ? Number(value) : undefined;
  };
  const decade = year("decade");
  const sort = oneOf("sort", Object.keys(SORT_LABELS) as MediaSort[], "recent");
  return {
    kind: oneOf<MediaFilters["kind"]>("kind", SHELF_KINDS, "all"),
    status: oneOf<MediaFilters["status"]>("status", STATUSES, "all"),
    query: params.get("q")?.trim() ?? "",
    rating: oneOf("rating", Object.keys(RATING_LABELS) as RatingFilter[], "any"),
    decade: decade === undefined ? undefined : decade - (decade % 10),
    finishedIn: year("finished"),
    // Only what someone wants to try has an order of their own.
    sort: sort === "mine" && params.get("status") !== "want" ? "recent" : sort,
    list: params.get("view") === "list",
  };
}
/** How many of the filters that aren't always in view are in use. */
export const extraFilters = ({ rating, decade, finishedIn }: MediaFilters) =>
  [rating !== "any", decade !== undefined, finishedIn !== undefined].filter(Boolean).length;
/** Whether only part of the shelf was asked for. */
export const isNarrowed = (filters: MediaFilters) =>
  !!filters.query || filters.status !== "all" || extraFilters(filters) > 0;
export function shelfHref(filters: Partial<MediaFilters>): string {
  const params = new URLSearchParams();
  if (filters.kind && filters.kind !== "all") params.set("kind", filters.kind);
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  if (filters.query) params.set("q", filters.query);
  if (filters.rating && filters.rating !== "any") params.set("rating", filters.rating);
  if (filters.decade) params.set("decade", String(filters.decade));
  if (filters.finishedIn) params.set("finished", String(filters.finishedIn));
  if (filters.sort && filters.sort !== "recent") params.set("sort", filters.sort);
  if (filters.list) params.set("view", "list");
  const search = params.toString();
  return search ? `/media?${search}` : "/media";
}

/** When something last happened to an item: its own dates first, then when it was added. */
const lastDate = (record: MediaRecord) =>
  record.data.finished ?? record.data.started ?? localDay(addedAt(record));
const byTitle = (a: MediaRecord, b: MediaRecord) =>
  a.data.title.localeCompare(b.data.title, undefined, { sensitivity: "base", numeric: true });
const newest = (a: string, b: string) => (a === b ? 0 : a > b ? -1 : 1);
const ORDER: Record<MediaSort, (a: MediaRecord, b: MediaRecord) => number> = {
  // Of one day, what was added last comes first.
  recent: (a, b) => newest(lastDate(a), lastDate(b)) || newest(addedAt(a), addedAt(b)),
  added: (a, b) => newest(addedAt(a), addedAt(b)),
  // The order itself is kept in a list, which puts it in place of this one.
  mine: (a, b) => newest(addedAt(a), addedAt(b)),
  title: byTitle,
  rating: (a, b) => (b.data.rating ?? 0) - (a.data.rating ?? 0),
  year: (a, b) => (b.data.year ?? 0) - (a.data.year ?? 0),
};
export function sortMedia(records: readonly MediaRecord[], sort: MediaSort): MediaRecord[] {
  return [...records].sort((a, b) => ORDER[sort](a, b) || byTitle(a, b));
}
export const ofKind = (records: readonly MediaRecord[], kind: MediaFilters["kind"]) =>
  records.filter(({ data }) => kind === "all" || shelfKind(data.kind) === kind);

const hasRating = (rating: number | undefined, wanted: RatingFilter) =>
  wanted === "any" || (wanted === "none" ? !rating : (rating ?? 0) >= Number(wanted));
/** Each work once, as it was logged last: a reread doesn't fill the shelf with the same cover. */
export function onePerWork(records: readonly MediaRecord[]): MediaRecord[] {
  const works = new Map<string, MediaRecord>();
  for (const record of records) {
    const key = mediaImportKey(record.data);
    const other = works.get(key);
    if (!other || ORDER.recent(record, other) < 0) works.set(key, record);
  }
  return [...works.values()];
}
/** How often each work was finished, counting what an import knew. */
export function timesFinished(records: readonly MediaRecord[]): (record: MediaRecord) => number {
  const logs = new Map<string, { logged: number; counted: number }>();
  for (const { data } of records) {
    const key = mediaImportKey(data);
    const { logged, counted } = logs.get(key) ?? { logged: 0, counted: 0 };
    const finished = data.status === "finished" ? 1 : 0;
    logs.set(key, {
      logged: logged + finished,
      // An import may only know how often something was finished before.
      counted: Math.max(counted, (data.repeatCount ?? 0) + finished),
    });
  }
  return ({ data }) => {
    const { logged, counted } = logs.get(mediaImportKey(data)) ?? { logged: 0, counted: 0 };
    return Math.max(logged, counted);
  };
}
/** What the filters can be set to, given what is on the shelf; newest first. */
export function filterYears(records: readonly MediaRecord[]) {
  const newestFirst = (years: number[]) => [...new Set(years)].sort((a, b) => b - a);
  return {
    decades: newestFirst(
      records.flatMap(({ data: { year } }) => (year ? [year - (year % 10)] : [])),
    ),
    finishedIn: newestFirst(
      records.flatMap(({ data: { finished } }) => (finished ? [Number(finished.slice(0, 4))] : [])),
    ),
  };
}
export interface ShelfGroup {
  label: string;
  records: MediaRecord[];
}
function groupLabel({ sort }: MediaFilters, record: MediaRecord): string {
  const { title, rating, year } = record.data;
  if (sort === "title") {
    const letter = title.trim().normalize("NFD").charAt(0).toLocaleUpperCase();
    return /\p{L}/u.test(letter) ? letter : "0–9";
  }
  if (sort === "rating")
    return rating ? `${rating} ${rating > 1 ? "stars" : "star"}` : RATING_LABELS.none;
  if (sort === "year") return year ? `${year - (year % 10)}s` : "No year";
  return (sort === "added" ? localDay(addedAt(record)) : lastDate(record)).slice(0, 4) || "No date";
}
/** A long shelf in parts, by what it is sorted by. */
export function groupShelf(found: readonly MediaRecord[], filters: MediaFilters): ShelfGroup[] {
  const groups = new Map<string, MediaRecord[]>();
  for (const record of found) {
    const label = groupLabel(filters, record);
    const group = groups.get(label);
    if (group) group.push(record);
    else groups.set(label, [record]);
  }
  return [...groups].map(([label, records]) => ({ label, records }));
}

/** Without accents and capitals, so that "ines" finds "Inês". */
export const folded = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replaceAll("ß", "ss");
export function filterMedia(records: readonly MediaRecord[], filters: MediaFilters): MediaRecord[] {
  const words = folded(filters.query).split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((word) => folded(text).includes(word));
  const found = ofKind(records, filters.kind).filter(({ data }) => {
    if (filters.status !== "all" && data.status !== filters.status) return false;
    if (!hasRating(data.rating, filters.rating)) return false;
    if (
      filters.decade !== undefined &&
      (!data.year || data.year - (data.year % 10) !== filters.decade)
    )
      return false;
    if (filters.finishedIn !== undefined && !data.finished?.startsWith(`${filters.finishedIn}-`))
      return false;
    const text = [
      data.title,
      data.creator,
      data.year,
      data.review,
      data.privateNote,
      KIND_LABELS[data.kind],
      sourceName(data),
    ].join(" ");
    return has(text);
  });
  const sorted = sortMedia(onePerWork(found), filters.sort);
  if (!words.length || filters.sort !== "recent") return sorted;
  // What is called that comes before what only mentions it in a review.
  const named = ({ data }: MediaRecord) => has(`${data.title} ${data.creator ?? ""}`);
  return [...sorted.filter(named), ...sorted.filter((record) => !named(record))];
}
export interface FrontPage {
  continuing: MediaRecord[];
  finished: MediaRecord[];
}
/** What someone is in the middle of, and what they finished lately. */
export function frontPage(
  records: readonly MediaRecord[],
  kind: MediaFilters["kind"] = "all",
): FrontPage {
  const shelf = sortMedia(ofKind(records, kind), "recent");
  const having = (status: MediaStatus) => shelf.filter(({ data }) => data.status === status);
  return {
    continuing: having("in-progress"),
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
/** What a saved change came to, for people who can't see it. Reviews and notes say so where they are typed. */
export function savedMessage(data: MediaEntry, patch: Partial<MediaEntry>): string | undefined {
  const after = { ...data, ...patch };
  if (patch.progress !== undefined || patch.season !== undefined)
    return `${after.title}: ${progressWords(after)}`;
  if (patch.status && patch.status !== data.status)
    return `${after.title}: ${statusLabel(patch.status, after.kind)}`;
  if ("rating" in patch && Object.keys(patch).length === 1)
    return patch.rating
      ? `${after.title}: ${patch.rating} ${patch.rating === 1 ? "star" : "stars"}`
      : `${after.title}: no rating`;
  return Object.keys(patch).every((key) => key === "review" || key === "privateNote")
    ? undefined
    : `Saved ${after.title}`;
}
/**
 * For telling whether two names are the same, whatever their capitals and accents. Marks are left
 * out only where they are accents: in other scripts they are vowels, or make another consonant.
 */
const nameKey = (name: string) =>
  name
    .trim()
    .normalize("NFKD")
    .replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
    // Stress marks and the points of ё, which is often written е; й is another letter than и.
    .replace(/(\p{Script=Cyrillic})[\u0300\u0301\u0308]+/gu, "$1")
    .toLocaleLowerCase()
    .replaceAll("ß", "ss");
/** People by their names in any order and punctuation: "Austen, Jane", "J.R.R. Tolkien". */
const peopleKey = (names: string) =>
  nameKey(names)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(" ");
/** What is known of a work besides its title, to tell it from others of the same name. */
export type WorkFacts = Pick<MediaEntry, "creator" | "year">;
/**
 * Finds the log that adding a title is about: one still open is carried on, else the latest of it.
 * Another year or creator is another work of the same name, such as a remake.
 */
export function workFinder(records: readonly MediaRecord[]) {
  const works = new Map<string, MediaRecord[]>();
  const keyOf = (title: string, kind: MediaKind) => `${shelfKind(kind)} ${nameKey(title)}`;
  for (const record of records) {
    const key = keyOf(record.data.title, record.data.kind);
    const same = works.get(key);
    if (same) same.push(record);
    else works.set(key, [record]);
  }
  return (title: string, kind: ShelfKind, facts: WorkFacts = {}): MediaRecord | undefined => {
    const { creator, year } = facts;
    const same = (works.get(keyOf(title, kind)) ?? []).filter(
      ({ data }) =>
        !(year && data.year && year !== data.year) &&
        !(creator && data.creator && peopleKey(creator) !== peopleKey(data.creator)),
    );
    const latest = sortMedia(same, "recent");
    return latest.find(({ data }) => isOpen(data)) ?? latest[0];
  };
}
const SUGGESTIONS = 20;
/** Titles on the shelf that hold what is being typed, those that begin with it first. */
export function titleSuggester(records: readonly MediaRecord[], kind: ShelfKind) {
  const titles = [...new Set(ofKind(records, kind).map(({ data }) => data.title))].map((title) => ({
    title,
    key: folded(title),
  }));
  return (typed: string): string[] => {
    const query = folded(typed.trim());
    if (!query) return [];
    const holding = titles.filter(({ key }) => key.includes(query));
    const first = holding.filter(({ key }) => key.startsWith(query));
    const others = holding.filter(({ key }) => !key.startsWith(query));
    return [...first, ...others].slice(0, SUGGESTIONS).map(({ title }) => title);
  };
}
/** Waiting or under way, so that it has not come to an end yet. */
export const isOpen = ({ status }: MediaEntry) => status === "want" || status === "in-progress";
/** What another log of the same work shares with this one. */
export function knownWork(record: MediaRecord) {
  const { title, kind, creator, year, cover, origin, progressTotal } = record.data;
  return {
    title,
    kind,
    creator,
    year,
    cover,
    // A book is as long as it was. A series is begun again from its first season.
    ...(kind === "book" && progressTotal
      ? { progressTotal, progressUnit: progressUnitFor(kind) }
      : {}),
    // The address identifies a book from Goodreads, so without it this would be another work. An
    // entry that belongs to an import keeps its address to itself, which would hide it.
    origin: record.url ? origin : undefined,
  };
}
/** Another time through the same work, dated today. */
export function againEntry(record: MediaRecord, today = localMediaDate()): MediaEntry {
  const { kind } = record.data;
  return {
    ...knownWork(record),
    source: "Manual",
    ...(oneSitting(kind)
      ? { status: "finished", finished: today }
      : { status: "in-progress", started: today }),
  };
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
