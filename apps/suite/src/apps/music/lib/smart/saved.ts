// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Smart playlists as people make them: a few plain conditions, saved with a name. Dates are
 * relative ("in the last 30 days"), so they are worked out again each time the list is shown.
 */
import { createPodScopedFetch, readBoundedText } from "@jeswr/guarded-fetch";
import type { Library, MusicTrack } from "../data/library";
import { musicRoot, requireEtag, sortTracks } from "../data/library";
import { ShownError } from "../errors";
import { MusicWriteError, type Playback, putConfirmed } from "../model";
import { evaluateSmartPlaylist } from "./evaluate";
import type { SmartPlaylistRule, SmartPlaylistSort } from "./types";

export const SMART_FIELDS = {
  artist: { label: "Artist", kind: "text" },
  album: { label: "Album", kind: "text" },
  genre: { label: "Genre", kind: "text" },
  year: { label: "Year", kind: "number" },
  plays: { label: "Plays", kind: "number" },
  played: { label: "Last played", kind: "days" },
  liked: { label: "Liked", kind: "none" },
} as const;
export type SmartField = keyof typeof SMART_FIELDS;
export const SMART_TESTS = {
  text: { contains: "contains", is: "is", not: "is not" },
  number: { is: "is", more: "is more than", less: "is less than" },
  days: { within: "in the last", before: "not in the last" },
  none: { yes: "yes", no: "no" },
} as const;
export interface SmartCondition {
  readonly field: SmartField;
  readonly test: string;
  readonly value: string;
}
export const SMART_ORDERS = {
  title: "Title",
  artist: "Artist",
  year: "Newest release",
  plays: "Most played",
  played: "Recently played",
} as const;
export interface SavedSmartPlaylist {
  readonly id: string;
  readonly name: string;
  readonly match: "all" | "any";
  readonly conditions: readonly SmartCondition[];
  readonly order: keyof typeof SMART_ORDERS;
  /** At most this many songs; none means all of them. */
  readonly limit?: number;
}
export interface SmartSnapshot {
  readonly playlists: readonly SavedSmartPlaylist[];
  readonly etag: string | null;
  /** The file as it was read, so that a save keeps what this version of Music doesn't know. */
  readonly source?: SmartFile;
}
interface SmartFile {
  readonly version?: unknown;
  readonly playlists: readonly unknown[];
}

const VERSION = 1;
const DAY_MS = 86_400_000;
const MAX_BYTES = 256 * 1024;
const fold = (text: string) =>
  text
    .toWellFormed()
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .toLocaleLowerCase("en");

/** Whether a condition can be used as it stands, or still needs a value. */
export function conditionComplete({ field, test, value }: SmartCondition): boolean {
  const kind = SMART_FIELDS[field]?.kind;
  if (!kind || !Object.hasOwn(SMART_TESTS[kind], test)) return false;
  if (kind === "none") return true;
  if (kind === "text") return fold(value).length > 0;
  return /^\d{1,4}$/u.test(value) && (field === "plays" || Number(value) > 0);
}
function toRule({ field, test, value }: SmartCondition, now: number): SmartPlaylistRule {
  if (field === "artist" || field === "album" || field === "genre")
    return {
      field,
      operator: test === "is" ? "eq" : test === "not" ? "ne" : "contains",
      value: fold(value),
    };
  if (field === "liked")
    return { field: "rating", operator: test === "no" ? "lt" : "gte", value: 5 };
  if (field === "played")
    return {
      field: "lastPlayedAt",
      operator: test === "within" ? "gte" : "lt",
      value: Math.max(1, now - Number(value) * DAY_MS),
    };
  return {
    field: field === "plays" ? "playCount" : "year",
    operator: test === "more" ? "gt" : test === "less" ? "lt" : "eq",
    value: Number(value),
  };
}
const ORDERS: Record<keyof typeof SMART_ORDERS, SmartPlaylistSort> = {
  title: { field: "title", direction: "asc" },
  artist: { field: "artist", direction: "asc" },
  year: { field: "year", direction: "desc" },
  plays: { field: "playCount", direction: "desc" },
  played: { field: "lastPlayedAt", direction: "desc" },
};

/** The songs that fit now, from the library and the listening history that is loaded. */
export function smartTracks(
  library: Library,
  history: readonly Playback[],
  { match, conditions, order, limit }: Omit<SavedSmartPlaylist, "id" | "name">,
  now = Date.now(),
): MusicTrack[] {
  const plays = new Map<string, { count: number; last: number }>();
  for (const { trackIri, startTime } of history) {
    const seen = plays.get(trackIri) ?? { count: 0, last: 0 };
    seen.count++;
    seen.last = Math.max(seen.last, startTime.getTime());
    plays.set(trackIri, seen);
  }
  const years = new Map(library.albums.map((album) => [album.id, album.year]));
  const byId = new Map(library.tracks.map((track) => [track.id, track]));
  const facts = library.tracks.map((track) => {
    const year = years.get(track.albumId);
    const heard = plays.get(track.id);
    return {
      id: track.id,
      albumId: track.albumId,
      title: fold(track.title),
      artist: fold(track.artist),
      albumTitle: fold(track.albumTitle),
      ...(track.genre && fold(track.genre) ? { genre: fold(track.genre) } : {}),
      ...(year === undefined ? {} : { year }),
      playCount: heard?.count ?? 0,
      // Long ago rather than unknown: a song never played was not played lately either.
      lastPlayedAt: heard?.last ?? 0,
      rating: track.loved ? 5 : 0,
    };
  });
  return evaluateSmartPlaylist(facts, {
    version: 1,
    mode: match,
    rules: conditions.filter(conditionComplete).map((condition) => toRule(condition, now)),
    sort: ORDERS[order],
    ...(limit === undefined ? {} : { limit }),
  }).map(({ id }) => byId.get(id) as MusicTrack);
}

/** Lists that need no making. They are not saved, so they cannot be edited or deleted. */
export const BUILT_IN = [
  {
    key: "most-played",
    name: "Most played",
    description: "What you have played most in the past year",
  },
  {
    key: "recently-added",
    name: "Recently added",
    description: "The newest songs in your library",
  },
] as const;
export type BuiltIn = (typeof BUILT_IN)[number];
export function builtInTracks(
  key: BuiltIn["key"],
  library: Library,
  history: readonly Playback[],
): MusicTrack[] {
  if (key === "recently-added") return sortTracks(library.tracks, "added").slice(0, 50);
  return smartTracks(library, history, {
    match: "all",
    conditions: [{ field: "plays", test: "more", value: "0" }],
    order: "plays",
    limit: 50,
  });
}

const smartUrl = (storage: string) => new URL("smart-playlists.json", musicRoot(storage)).href;
/** An address of its own, so a smart playlist opens like any other. */
export const smartId = (storage: string, key: string) =>
  `${smartUrl(storage)}#${encodeURIComponent(key)}`;

function parseFile(input: unknown): SmartFile {
  if (!Array.isArray((input as Partial<SmartFile> | null)?.playlists))
    throw new Error("Unreadable smart playlists");
  return input as SmartFile;
}
/** An entry this version understands, or undefined. */
export function parseEntry(entry: unknown): SavedSmartPlaylist | undefined {
  const { id, name, match, conditions, order, limit } =
    (entry as Partial<SavedSmartPlaylist> | null) ?? {};
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    !name.trim() ||
    (match !== "all" && match !== "any") ||
    !Array.isArray(conditions) ||
    !conditions.every((condition) => conditionComplete(condition)) ||
    typeof order !== "string" ||
    !Object.hasOwn(SMART_ORDERS, order) ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
  )
    return undefined;
  return { id, name, match, conditions, order, ...(limit === undefined ? {} : { limit }) };
}
/** The entries to save: known ones as they are now, the others exactly as they were. */
function mergeEntries(
  former: readonly unknown[],
  playlists: readonly SavedSmartPlaylist[],
): unknown[] {
  const left = new Map(playlists.map((playlist) => [playlist.id, playlist]));
  const kept = former.flatMap((entry) => {
    const known = parseEntry(entry);
    if (!known) return [entry];
    const next = left.get(known.id);
    left.delete(known.id);
    if (!next) return [];
    // A field a later version added stays with its playlist.
    const { limit: _, ...rest } = entry as SavedSmartPlaylist;
    return [{ ...rest, ...next }];
  });
  return [...kept, ...left.values()];
}
export function smartStore(fetch: typeof globalThis.fetch, storage: string) {
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const url = smartUrl(storage);
  return {
    async load(): Promise<SmartSnapshot> {
      const response = await scoped(url);
      if (response.status === 404) return { playlists: [], etag: null };
      if (!response.ok) throw new MusicWriteError(response.status, response.headers.get("etag"));
      const source = parseFile(JSON.parse(await readBoundedText(response, MAX_BYTES)));
      return {
        playlists: source.playlists.flatMap((entry) => parseEntry(entry) ?? []),
        etag: requireEtag(response.headers.get("etag")),
        source,
      };
    },
    async save(current: SmartSnapshot, playlists: readonly SavedSmartPlaylist[]) {
      if (current.source && current.source.version !== VERSION)
        throw new ShownError(
          "Your smart playlists were last saved by a newer version of Music. Reload this page to change them.",
        );
      const source: SmartFile = {
        ...current.source,
        version: VERSION,
        playlists: mergeEntries(current.source?.playlists ?? [], playlists),
      };
      const headers = new Headers({ "Content-Type": "application/json" });
      if (current.etag === null) headers.set("If-None-Match", "*");
      else headers.set("If-Match", current.etag);
      const response = await scoped(url, {
        method: "PUT",
        headers,
        body: JSON.stringify(source),
      });
      if (!putConfirmed(response.status))
        throw new MusicWriteError(response.status, response.headers.get("etag"));
      return { playlists, etag: requireEtag(response.headers.get("etag")), source };
    },
  };
}
