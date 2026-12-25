// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  MAX_CSV_COLUMNS,
  MAX_CSV_HEADER_CHARS,
  parseCsvRows,
} from "@jeswr/pod-connectors/core/csv";
import { goodreadsStatus } from "./goodreads.js";
import {
  isMediaDate,
  type MediaEntry,
  type MediaKind,
  type MediaStatus,
  mediaUrl,
  validateEntry,
} from "./model.js";

export interface ImportIssue {
  row: number;
  message: string;
}
export interface MediaImport {
  entries: MediaEntry[];
  issues: ImportIssue[];
  /** Entries read from this package's own export: each is a log of its own, never a guess. */
  own?: ReadonlySet<MediaEntry>;
}
export const MAX_IMPORT_CHARS = 4 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
/** A viewing history has a row for every episode ever watched. */
const MAX_HISTORY_ROWS = 50_000;

function normalized(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-GB");
}

/** Use Goodreads book IDs when available. Letterboxd diary URLs identify individual logs. */
export function mediaImportKey(entry: MediaEntry): string {
  const id =
    entry.kind === "book" &&
    /^https?:\/\/(?:www\.)?goodreads\.com\/book\/show\/([0-9]+)(?=[./?&#-]|$)/i.exec(
      entry.origin ?? "",
    )?.[1];
  if (id) return JSON.stringify(["goodreads", id.replace(/^0+(?=\d)/, "")]);
  return JSON.stringify([
    entry.kind,
    normalized(entry.title),
    entry.year ?? "",
    entry.kind === "book" ? normalized(entry.creator ?? "") : "",
  ]);
}

/** The same dated occurrence shares a claim across independent imports. */
export function mediaImportOccurrence(entry: MediaEntry): string {
  return JSON.stringify([mediaImportKey(entry), entry.status === "finished", entry.finished ?? ""]);
}
/**
 * A series that Netflix's history last mentions a while before its end. That it was finished is a
 * guess: the file doesn't say, so it never changes an item that is waiting or under way.
 */
export const isGuessedEnding = ({ source, kind, status }: MediaEntry): boolean =>
  source === "Netflix" && kind === "tv" && status === "finished";
/** Everything an entry holds, for telling whether two are the same in every field. */
function mediaContents(entry: MediaEntry): string {
  return JSON.stringify(
    Object.values(COLUMNS).map((key) => {
      // When it was put on a shelf says nothing about the log itself.
      if (key === "added") return null;
      const value = entry[key];
      return typeof value === "string" ? value.trim() || null : (value ?? null);
    }),
  );
}
/**
 * `own` marks an entry of this package's own export. Only an entry with the same contents is a
 * duplicate of it, so a reread or an undated log beside a dated one is kept.
 */
export interface MediaImportIndex {
  has(entry: MediaEntry, own?: boolean): boolean;
  /** An undated want/in-progress item that this completion should update, if not a duplicate. */
  completionTarget(entry: MediaEntry, own?: boolean): MediaEntry | undefined;
  add(entry: MediaEntry, own?: boolean): void;
}
/** Build identity keys once: large CSVs and complete libraries need linear indexing. */
export function mediaImportIndex(entries: Iterable<MediaEntry> = []): MediaImportIndex {
  const dates = new Map<string, Set<string>>();
  const abandoned = new Set<string>();
  const unfinished = new Map<string, MediaEntry>();
  const contents = new Set<string>();
  let building = true;
  const index: MediaImportIndex = {
    has(entry, own = false) {
      if (own) return contents.has(mediaContents(entry));
      const key = mediaImportKey(entry);
      const known = dates.get(key);
      if (entry.status !== "finished") return !!known || unfinished.has(key) || abandoned.has(key);
      if (isGuessedEnding(entry) && unfinished.has(key)) return true;
      return !!known && (!entry.finished || known.has("") || known.has(entry.finished));
    },
    completionTarget(entry, own = false) {
      return !own && entry.status === "finished" && !index.has(entry)
        ? unfinished.get(mediaImportKey(entry))
        : undefined;
    },
    add(entry, own = false) {
      contents.add(mediaContents(entry));
      const key = mediaImportKey(entry);
      if (entry.status === "abandoned") {
        abandoned.add(key);
        return;
      }
      if (!entry.finished && (entry.status === "want" || entry.status === "in-progress")) {
        if (!unfinished.has(key)) unfinished.set(key, entry);
        return;
      }
      // Existing history may coexist with a new watchlist/reread cycle. Only newly
      // accepted completions consume its pending target, once, during this import.
      if (!building && !own && entry.status === "finished") unfinished.delete(key);
      let known = dates.get(key);
      if (!known) {
        known = new Set();
        dates.set(key, known);
      }
      known.add(entry.finished ?? "");
    },
  };
  for (const entry of entries) index.add(entry);
  building = false;
  return index;
}
/** Dated rewatches remain distinct; undated watched/ratings rows match any dated log. */
export function mediaImportDuplicate(entry: MediaEntry, existing: readonly MediaEntry[]): boolean {
  return mediaImportIndex(existing).has(entry);
}
/**
 * The entries of this package's own export that look like earlier versions of logs on the shelf: the
 * same work and finish date, or the same work where either is undated, with other details changed
 * since. Each log on the shelf stands for one entry at most, so a reread is not taken for one.
 */
export function mediaImportRevisions(
  entries: Iterable<MediaEntry>,
  shelf: Iterable<MediaEntry>,
): Set<MediaEntry> {
  const incoming = [...entries];
  const contents = new Set(incoming.map(mediaContents));
  const shelved = new Set<string>();
  /** Logs that no entry equals in every field, by work. */
  const changed = new Map<string, MediaEntry[]>();
  for (const log of shelf) {
    const held = mediaContents(log);
    shelved.add(held);
    if (contents.has(held)) continue;
    const key = mediaImportKey(log);
    changed.set(key, [...(changed.get(key) ?? []), log]);
  }
  const waiting = incoming.filter((entry) => !shelved.has(mediaContents(entry)));
  const revisions = new Set<MediaEntry>();
  const match = (same: (entry: MediaEntry, log: MediaEntry) => boolean) => {
    for (const entry of waiting) {
      if (revisions.has(entry)) continue;
      const logs = changed.get(mediaImportKey(entry)) ?? [];
      const at = logs.findIndex((log) => same(entry, log));
      if (at < 0) continue;
      logs.splice(at, 1);
      revisions.add(entry);
    }
  };
  match((entry, log) => entry.finished === log.finished);
  match((entry, log) => !entry.finished || !log.finished);
  return revisions;
}
/** Decode legacy exports without silently replacing invalid UTF-8 characters. */
export function decodeMediaCsv(bytes: Uint8Array): { text: string; legacyEncoding: boolean } {
  if (bytes.byteLength > MAX_IMPORT_CHARS) throw new TypeError("Choose a CSV smaller than 4 MiB");
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), legacyEncoding: false };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), legacyEncoding: true };
  }
}

/** Leave out only entries that are the same in every field. */
function distinct(entries: readonly MediaEntry[]): Map<MediaEntry, MediaEntry> {
  const known = mediaImportIndex();
  const kept = new Map<MediaEntry, MediaEntry>();
  for (const entry of entries) {
    if (known.has(entry, true)) continue;
    known.add(entry, true);
    kept.set(entry, entry);
  }
  return kept;
}
/**
 * Rows that say most about a work go first: dated, then reviewed or rated, then the rest. Giving up
 * is a log of its own that a later finish does not replace, so it goes before all of them.
 */
function detail({ status, finished, rating, review }: MediaEntry): number {
  if (status === "finished")
    return finished ? 4 : review !== undefined || rating !== undefined ? 3 : 2;
  return status === "abandoned" ? 5 : status === "want" ? 0 : 1;
}
/**
 * Keep one entry for each logged time through a work, whatever order the rows came in. A rating or
 * review that only a duplicate has goes to the log of the same date, or else to the latest one.
 * Returns what became of each entry; nothing for a duplicate.
 */
function mergeDuplicates(
  entries: readonly MediaEntry[],
  known = mediaImportIndex(),
): Map<MediaEntry, MediaEntry> {
  const kept = new Map<MediaEntry, MediaEntry>();
  const logs = new Map<string, MediaEntry[]>();
  for (const entry of [...entries].sort((a, b) => detail(b) - detail(a))) {
    const key = mediaImportKey(entry);
    const same = logs.get(key) ?? [];
    if (!known.has(entry)) {
      const merged = { ...entry };
      known.add(merged);
      kept.set(entry, merged);
      if (entry.status === "finished") logs.set(key, [...same, merged]);
      continue;
    }
    if (entry.status !== "finished") continue;
    const target =
      same.find(({ finished }) => entry.finished && finished === entry.finished) ??
      [...same].sort((a, b) => (b.finished ?? "").localeCompare(a.finished ?? ""))[0];
    if (!target) continue;
    target.rating ??= entry.rating;
    target.review ??= entry.review;
    Object.assign(target, missingDetails(target, entry));
    target.added ??= entry.added;
  }
  return kept;
}

/** What another record of the same time through a work says that this one doesn't. */
export function missingDetails(target: MediaEntry, entry: MediaEntry): Partial<MediaEntry> {
  const { privateNote, season, progressTotal, progressUnit } = entry;
  return {
    ...(privateNote && !target.privateNote ? { privateNote } : {}),
    ...(season !== undefined && target.season === undefined ? { season } : {}),
    // A length below the place that was reached is of another edition.
    ...(progressTotal !== undefined &&
    target.progressTotal === undefined &&
    (target.progressUnit === undefined || target.progressUnit === progressUnit) &&
    (target.progress ?? 0) <= progressTotal
      ? { progressTotal, progressUnit }
      : {}),
  };
}
function date(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const parts = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(raw.trim());
  const value = parts
    ? `${parts[1]}-${parts[2]?.padStart(2, "0")}-${parts[3]?.padStart(2, "0")}`
    : "";
  if (!isMediaDate(value)) throw new TypeError("Invalid date");
  return value;
}
/**
 * A day on which another service says it was added, as an instant. Noon in UTC is that same day
 * nearly everywhere. A date that can't be read is left out, as the entry is worth more than it.
 */
function addedOn(raw: string | undefined): string | undefined {
  try {
    const day = date(raw);
    return day && `${day}T12:00:00.000Z`;
  } catch {
    return undefined;
  }
}
function number(raw: string | undefined): number | undefined {
  if (!raw?.trim()) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(raw.trim())) throw new TypeError("Invalid number");
  return Number(raw);
}
/** Frame one logical record at a time so limits apply before token and object allocation. */
function* boundedRows(text: string, most = MAX_IMPORT_ROWS): Generator<string[], void> {
  const source = text.replace(/^\uFEFF/, "");
  let start = 0;
  let quoted = false;
  let columns = 1;
  let rows = 0;
  for (let i = 0; i <= source.length; i++) {
    const char = source[i];
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "," && ++columns > MAX_CSV_COLUMNS)
      throw new TypeError("The CSV contains too many columns");
    if (char !== undefined && (quoted || (char !== "\r" && char !== "\n"))) continue;
    if (rows === 0 && i - start > MAX_CSV_HEADER_CHARS)
      throw new TypeError("The CSV header exceeds the import limit");
    const cells = parseCsvRows(source.slice(start, i))[0];
    if (cells) {
      if (++rows > most + 1)
        throw new TypeError(`Import up to ${most.toLocaleString("en-GB")} rows at a time`);
      yield cells;
    }
    if (char === "\r" && source[i + 1] === "\n") i++;
    start = i + 1;
    columns = 1;
  }
}
function parse(
  text: string,
  required: string[],
  map: (row: Readonly<Record<string, string>>) => MediaEntry,
  own = false,
): MediaImport {
  if (text.length > MAX_IMPORT_CHARS) throw new TypeError("Choose a CSV smaller than 4 MiB");
  const rows = boundedRows(text);
  const headers = (rows.next().value ?? []).map((header) => header.trim());
  if (required.some((key) => !headers.includes(key)))
    throw new TypeError(`This export needs these columns: ${required.join(", ")}`);
  if (new Set(headers).size !== headers.length)
    throw new TypeError("The CSV contains duplicate columns");
  const issues: ImportIssue[] = [];
  const read: { row: number; entry: MediaEntry }[] = [];
  let rowNumber = 1;
  for (const cells of rows) {
    const row = Object.fromEntries(
      cells.slice(0, headers.length).map((cell, i) => [headers[i], cell.trim()]),
    );
    rowNumber++;
    try {
      read.push({ row: rowNumber, entry: validateEntry(map(row)) });
    } catch (error) {
      issues.push({
        row: rowNumber,
        message: error instanceof TypeError ? error.message : "Invalid row",
      });
    }
  }
  const all = read.map(({ entry }) => entry);
  const kept = own ? distinct(all) : mergeDuplicates(all);
  const entries: MediaEntry[] = [];
  for (const { row, entry } of read) {
    const result = kept.get(entry);
    if (result) entries.push(result);
    else issues.push({ row, message: "Duplicate item" });
  }
  issues.sort((a, b) => a.row - b.row);
  return { entries, issues, ...(own ? { own: new Set(entries) } : {}) };
}
/** Accepts Letterboxd diary, watched, ratings, reviews and watchlist CSV exports. */
export function parseLetterboxdCsv(
  text: string,
  shelf: "finished" | "want" = "finished",
): MediaImport {
  return parse(text, ["Name", "Year"], (row) => {
    const finished = date(row["Watched Date"]);
    const review = row.Review || undefined;
    const rating = number(row.Rating);
    const rewatch = row.Rewatch?.toLowerCase();
    if (rewatch && rewatch !== "yes" && rewatch !== "no")
      throw new TypeError("Invalid rewatch value");
    const origin = row["Letterboxd URI"] || undefined;
    if (origin && !mediaUrl(origin)) throw new TypeError("Invalid Letterboxd URL");
    return {
      title: row.Name ?? "",
      kind: "film",
      year: number(row.Year),
      status: finished ? "finished" : shelf,
      finished,
      rating,
      review,
      repeatCount: rewatch === "yes" ? 1 : 0,
      source: "Letterboxd",
      // The diary's date is the day it was logged, the watchlist's the day it was put on it.
      added: addedOn(row.Date),
      origin,
    };
  });
}
/** Pages of the edition someone has; anything but a count is left out. */
const pages = (raw: string | undefined) =>
  /^[1-9]\d{0,5}$/.test(raw?.trim() ?? "") ? Number(raw) : undefined;
/** Goodreads zero ratings mean unrated. Date Added is never treated as Date Read. */
export function parseGoodreadsCsv(text: string): MediaImport {
  return parse(text, ["Title", "Author", "Exclusive Shelf"], (row) => {
    const status = goodreadsStatus(row["Exclusive Shelf"]);
    const rating = number(row["My Rating"]);
    const count = number(row["Read Count"]);
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0))
      throw new TypeError("Invalid read count");
    const id = row["Book Id"]?.trim();
    if (id && !/^\d+$/.test(id)) throw new TypeError("Invalid Goodreads book ID");
    // A reread can retain an earlier Date Read while the current shelf is in progress.
    // This entry's completion date belongs to its current cycle; keep the repeat count.
    let finished: string | undefined;
    if (status === "finished") {
      try {
        finished = date(row["Date Read"]);
      } catch {
        /* Keep the book when its date is unreadable. */
      }
    }
    return {
      title: row.Title ?? "",
      kind: "book",
      creator: row.Author || undefined,
      year: number(row["Original Publication Year"] || row["Year Published"]),
      status,
      rating: rating === 0 ? undefined : rating,
      finished,
      // Goodreads writes line breaks in reviews as HTML.
      review: row["My Review"]?.replace(/<br\s*\/?>/gi, "\n") || undefined,
      repeatCount: count === undefined ? undefined : Math.max(0, count - 1),
      source: "Goodreads",
      added: addedOn(row["Date Added"]),
      progressTotal: pages(row["Number of Pages"]),
      ...(pages(row["Number of Pages"]) ? { progressUnit: "page" as const } : {}),
      privateNote: row["Private Notes"]?.replace(/<br\s*\/?>/gi, "\n") || undefined,
      origin: id ? `https://www.goodreads.com/book/show/${id}` : undefined,
    };
  });
}

/** StoryGraph rates in quarter stars, which are kept to the nearest half. */
export function parseStoryGraphCsv(text: string): MediaImport {
  return parse(text, ["Title", "Authors", "Read Status"], (row) => {
    const status = goodreadsStatus(row["Read Status"]);
    const rating = number(row["Star Rating"]);
    const count = number(row["Read Count"]);
    let finished: string | undefined;
    let started: string | undefined;
    if (status === "finished") {
      try {
        finished = date(row["Last Date Read"]);
        // "Dates Read" lists each reading as "start-end"; only the last one is this entry's.
        const [first, last] = (row["Dates Read"]?.split(",").at(-1)?.trim() ?? "").split("-");
        if (finished && last && date(last) === finished) started = date(first);
      } catch {
        /* Keep the book when its dates are unreadable. */
      }
    }
    return {
      title: row.Title ?? "",
      kind: "book",
      creator: row.Authors || undefined,
      status,
      started,
      finished,
      rating: rating ? Math.max(0.5, Math.round(rating * 2) / 2) : undefined,
      review: row.Review || undefined,
      repeatCount: count === undefined ? undefined : Math.max(0, count - 1),
      source: "StoryGraph",
      added: addedOn(row["Date Added"]),
    };
  });
}

type DateOrder = "ymd" | "dmy" | "mdy";
/** Netflix writes dates the way the account's language does, and doesn't say which way that is. */
function historyDate(raw: string, order: DateOrder): string | undefined {
  const parts = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})\.?$/.exec(raw.trim());
  if (!parts) return undefined;
  const [, a = "", b = "", c = ""] = parts;
  const [year, month, day] = order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  if (year.length !== 4 && year.length !== 2) return undefined;
  const full = year.length === 2 ? `20${year}` : year;
  const value = `${full}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isMediaDate(value) ? value : undefined;
}
/** The way of reading the dates that most rows allow, and that best keeps them latest first. */
function historyOrder(dates: readonly string[]): DateOrder {
  let best: { order: DateOrder; read: number; sorted: number } | undefined;
  for (const order of ["mdy", "dmy", "ymd"] as const) {
    const days = dates.flatMap((raw) => historyDate(raw, order) ?? []);
    const sorted = days.filter((day, at) => at === 0 || day <= (days[at - 1] as string)).length;
    if (!best || days.length > best.read || (days.length === best.read && sorted > best.sorted))
      best = { order, read: days.length, sorted };
  }
  return best?.order ?? "mdy";
}
/** What begins the part of a title that names a season, in the languages Netflix is used in most. */
const SEASON =
  /^(?:(?:the )?(?:complete )?(?:season|series|part|volume|vol\.?|book|chapter|collection|staffel|teil|saison|partie|temporada|parte|stagione|seizoen|deel|sæson|säsong|sesong|sezon|kausi)\s*[\d.IVX]+|(?:season|series|part|volume|book|chapter) (?:one|two|three|four|five|six|seven|eight|nine|ten)|(?:limited|mini)[- ]?series|miniserie|miniserien)\b/i;
const SERIES_ONLY =
  /^(?:(?:season|series|staffel|saison|temporada|stagione|seizoen)\s|(?:limited|mini)[- ]?series)/i;
interface Viewing {
  row: number;
  /** The film, or the series that an episode is of. */
  title: string;
  /** The season and episode, for an episode. */
  season?: string;
  episode?: string;
  day: string;
}
/** "Series: Season 2: Episode". A film may have a colon in its name too. */
function splitTitle(raw: string): Pick<Viewing, "title" | "season" | "episode"> {
  const parts = raw.split(/:\s+/);
  const at = parts.findIndex((text, index) => index > 0 && SEASON.test(text));
  // "Dune: Part Two" names a film, so such a part needs an episode after it; a season doesn't.
  return at < 1 || (at === parts.length - 1 && !SERIES_ONLY.test(parts[at] as string))
    ? { title: raw }
    : { title: parts.slice(0, at).join(": "), season: parts[at], episode: raw };
}
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
/** How recently a series was watched for it to be taken as still going on. */
export const WATCHING_DAYS = 30;
/** This many titles that begin alike are episodes when they were first seen within these days. */
const EPISODES = 4;
const EPISODES_DAYS = 30;
/** The beginnings that several titles share as episodes of a series do, and not as sequels do. */
function seriesNames(viewings: readonly Viewing[]): Set<string> {
  const begun = new Map<string, Map<string, string>>();
  for (const { title, season, day } of viewings) {
    const name = season ? undefined : beginning(title);
    if (!name) continue;
    const days = begun.get(name) ?? new Map<string, string>();
    const first = days.get(title);
    begun.set(name, days.set(title, first && first < day ? first : day));
  }
  const names = [...begun].filter(([, titles]) => {
    const days = [...titles.values()].sort();
    return days.some((day, at) => {
      const last = days[at + EPISODES - 1];
      return last !== undefined && daysBetween(day, last) <= EPISODES_DAYS;
    });
  });
  return new Set(names.map(([name]) => name));
}
const beginning = (title: string) => /^(.+?):\s+\S/.exec(title)?.[1];
/**
 * Netflix's viewing history: a title and a day for everything that was watched. A film is logged on
 * the day it was seen. A series is one item, however many episodes: under way when one was watched
 * in the last 30 days that the file covers, and otherwise finished on the day of the last of them.
 * That is a guess, as the file doesn't say whether a series was seen to its end, so a host offers to
 * keep them all under way. The progress counts the episodes seen of the last season.
 */
export function parseNetflixCsv(text: string): MediaImport {
  if (text.length > MAX_IMPORT_CHARS) throw new TypeError("Choose a CSV smaller than 4 MiB");
  const rows = boundedRows(text, MAX_HISTORY_ROWS);
  const headers = (rows.next().value ?? []).map((header) => header.trim());
  const titleAt = headers.indexOf("Title");
  const dateAt = headers.indexOf("Date");
  if (titleAt < 0 || dateAt < 0)
    throw new TypeError("This export needs these columns: Title, Date");
  const issues: ImportIssue[] = [];
  const read = [...rows].map((cells, index) => ({
    row: index + 2,
    title: (cells[titleAt] ?? "").trim(),
    date: cells[dateAt] ?? "",
  }));
  const order = historyOrder(read.map(({ date: raw }) => raw));
  const viewings: Viewing[] = [];
  for (const { row, title, date: raw } of read) {
    const day = historyDate(raw, order);
    if (title && day) viewings.push({ row, day, ...splitTitle(title) });
    else issues.push({ row, message: title ? "Invalid date" : "No title" });
  }
  // "Series: Episode", without a season.
  const named = seriesNames(viewings);
  const series = new Map<string, Viewing[]>();
  const films = new Map<string, Viewing[]>();
  for (const viewing of viewings) {
    const name = beginning(viewing.title);
    const episode =
      viewing.season === undefined && name && named.has(name)
        ? { ...viewing, title: name, season: "", episode: viewing.title }
        : viewing;
    const group = episode.episode === undefined ? films : series;
    const known = group.get(episode.title);
    if (known) known.push(episode);
    else group.set(episode.title, [episode]);
  }
  const latest = viewings.reduce((last, { day }) => (day > last ? day : last), "");
  const found: { row: number; entry: MediaEntry }[] = [];
  const add = (row: number, entry: MediaEntry) => {
    try {
      found.push({ row, entry: validateEntry({ ...entry, source: "Netflix" }) });
    } catch (error) {
      issues.push({ row, message: (error as Error).message });
    }
  };
  for (const [title, times] of films) {
    const days = [...times].sort((a, b) => a.day.localeCompare(b.day));
    days.forEach(({ row, day }, at) => {
      const next = days[at + 1];
      // Seen over a few evenings, it was finished on the last of them.
      if (!next || daysBetween(day, next.day) > 7)
        add(row, { title, kind: "film", status: "finished", finished: day });
    });
  }
  for (const [title, episodes] of series) {
    const days = [...episodes].sort((a, b) => a.day.localeCompare(b.day));
    const first = days[0] as Viewing;
    const last = days.at(-1) as Viewing;
    const watching = daysBetween(last.day, latest) <= WATCHING_DAYS;
    const season = /\d+/.exec(last.season ?? "")?.[0];
    add(last.row, {
      title,
      kind: "tv",
      ...(season ? { season: Number(season) } : {}),
      started: first.day,
      progress: new Set(
        days.flatMap(({ season, episode }) => (season === last.season ? [episode] : [])),
      ).size,
      progressUnit: "episode",
      ...(watching ? { status: "in-progress" } : { status: "finished", finished: last.day }),
    });
  }
  return {
    entries: found.sort((a, b) => a.row - b.row).map(({ entry }) => entry),
    issues: issues.sort((a, b) => a.row - b.row),
  };
}

/** Columns of this package's own export, in order. */
const COLUMNS = {
  Title: "title",
  Kind: "kind",
  Status: "status",
  Year: "year",
  Creator: "creator",
  Started: "started",
  Finished: "finished",
  Rating: "rating",
  Repeats: "repeatCount",
  Progress: "progress",
  "Progress unit": "progressUnit",
  Review: "review",
  Cover: "cover",
  Source: "source",
  Address: "origin",
  Season: "season",
  "Progress total": "progressTotal",
  "Private note": "privateNote",
  Added: "added",
} as const satisfies Record<string, keyof MediaEntry>;

/** Spreadsheets run cells that start like a formula, so those get a leading apostrophe. */
function cell(value: string | number | undefined): string {
  const text = value === undefined ? "" : String(value);
  const inert = /^[=+\-@\t\r']/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(inert) ? `"${inert.replaceAll('"', '""')}"` : inert;
}
/** Everything an entry holds, in a file that `parseMediaCsv` reads back unchanged. */
export function serializeMediaCsv(entries: Iterable<MediaEntry>): string {
  const lines = [Object.keys(COLUMNS).join(",")];
  for (const entry of entries)
    lines.push(
      Object.values(COLUMNS)
        .map((key) => cell(entry[key]))
        .join(","),
    );
  return `${lines.join("\r\n")}\r\n`;
}
function parseOwnCsv(text: string): MediaImport {
  const map = (row: Readonly<Record<string, string>>): MediaEntry => {
    const read = (key: keyof typeof COLUMNS) => row[key]?.replace(/^'/, "") || undefined;
    return {
      title: read("Title") ?? "",
      kind: read("Kind") as MediaKind,
      status: read("Status") as MediaStatus,
      year: number(read("Year")),
      creator: read("Creator"),
      started: date(read("Started")),
      finished: date(read("Finished")),
      rating: number(read("Rating")),
      repeatCount: number(read("Repeats")),
      progress: number(read("Progress")),
      progressUnit: read("Progress unit") as MediaEntry["progressUnit"],
      review: read("Review"),
      cover: read("Cover"),
      source: read("Source"),
      origin: read("Address"),
      season: number(read("Season")),
      progressTotal: number(read("Progress total")),
      privateNote: read("Private note"),
      added: read("Added"),
    };
  };
  return parse(text, ["Title", "Kind", "Status"], map, true);
}

/** The file is a CSV, but not one of the exports that can be read here. */
export class UnknownMediaExportError extends TypeError {
  constructor() {
    super(
      "This doesn't look like a Letterboxd, Goodreads, StoryGraph or Netflix export. Choose the file they gave you.",
    );
  }
}
export type MediaCsvFormat = "letterboxd" | "goodreads" | "storygraph" | "netflix" | "suite";
/** Recognise an export by its column names. Letterboxd's watchlist is only told by its file name. */
export function parseMediaCsv(
  text: string,
  fileName = "",
): MediaImport & { format: MediaCsvFormat } {
  const [header = ""] = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1);
  const columns = new Set(header.split(",").map((name) => name.trim().replace(/^"(.*)"$/, "$1")));
  if (columns.has("Exclusive Shelf")) return { format: "goodreads", ...parseGoodreadsCsv(text) };
  if (columns.has("Read Status")) return { format: "storygraph", ...parseStoryGraphCsv(text) };
  if (columns.has("Kind") && columns.has("Status"))
    return { format: "suite", ...parseOwnCsv(text) };
  if (columns.has("Name") && columns.has("Year"))
    return {
      format: "letterboxd",
      ...parseLetterboxdCsv(text, /watchlist/i.test(fileName) ? "want" : "finished"),
    };
  if (columns.size === 2 && columns.has("Title") && columns.has("Date"))
    return { format: "netflix", ...parseNetflixCsv(text) };
  throw new UnknownMediaExportError();
}
/**
 * Join several files of one export. The same work in a file with less to say (Letterboxd's
 * watched.csv) is the duplicate, and a rating or review that only it has is kept. Entries of this
 * package's own export stay as they are.
 */
export function joinMediaImports(imports: readonly MediaImport[]): MediaImport {
  const own = [...distinct(imports.flatMap((file) => [...(file.own ?? [])])).keys()];
  const known = mediaImportIndex(own);
  const others = imports.flatMap((file) => file.entries.filter((entry) => !file.own?.has(entry)));
  return {
    entries: [...own, ...mergeDuplicates(others, known).values()],
    issues: imports.flatMap((file) => file.issues),
    own: new Set(own),
  };
}
