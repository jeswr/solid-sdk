// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { httpIriOrUndefined, isSafeAbsoluteIri, sanitizeText } from "@jeswr/model-runtime";
import { DataFactory } from "n3";
import { entities, type MediaLogData, nodes } from "./generated/model.js";

export const LOG_ENTRY = "https://jeswr.org/ns/media-log#LogEntry";
export const WORK_TYPES = {
  film: "http://schema.org/Movie",
  tv: "http://schema.org/TVSeries",
  episode: "http://schema.org/TVEpisode",
  book: "http://schema.org/Book",
  game: "http://schema.org/VideoGame",
} as const;
export type MediaKind = keyof typeof WORK_TYPES;
export const STATUSES = ["want", "in-progress", "finished", "abandoned"] as const;
export type MediaStatus = (typeof STATUSES)[number];
export interface MediaEntry {
  title: string;
  kind: MediaKind;
  status: MediaStatus;
  year?: number | undefined;
  creator?: string | undefined;
  cover?: string | undefined;
  started?: string | undefined;
  finished?: string | undefined;
  rating?: number | undefined;
  review?: string | undefined;
  repeatCount?: number | undefined;
  progress?: number | undefined;
  progressUnit?: "page" | "episode" | undefined;
  /** The season that `progress` counts episodes of; 0 is for specials. */
  season?: number | undefined;
  /** How many pages or episodes `progress` counts towards. */
  progressTotal?: number | undefined;
  /** When it was put on the shelf, as an ISO instant. It never changes afterwards. */
  added?: string | undefined;
  /** A note to oneself, which is not part of the review. */
  privateNote?: string | undefined;
  source?: string | undefined;
  origin?: string | undefined;
}

/** Calendar dates are deliberately timezone-free at the public boundary. */
export function isMediaDate(value: string): boolean {
  return (
    /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(new Date(value).getTime()) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function mediaUrl(value: string): string | undefined {
  if (!/^https?:\/\//.test(value) || !isSafeAbsoluteIri(value)) return undefined;
  const safe = httpIriOrUndefined(value);
  if (!safe) return undefined;
  const url = new URL(safe);
  return url.username || url.password ? undefined : safe;
}
/** Advice of the model: an entry may differ from it, but nobody is let to write a new difference. */
function checkAdvice(entry: MediaEntry, before: Partial<MediaEntry>) {
  const changed = (...keys: (keyof MediaEntry)[]) => keys.some((key) => entry[key] !== before[key]);
  const { progress, progressTotal, progressUnit, season, privateNote } = entry;
  if (
    progress !== undefined &&
    progressTotal !== undefined &&
    progress > progressTotal &&
    changed("progress", "progressTotal")
  )
    throw new TypeError(
      progressUnit === "episode"
        ? `Episode ${progress} is past the last one, ${progressTotal}. Change one of the two.`
        : `Page ${progress} is past the last one, ${progressTotal}. Change one of the two.`,
    );
  if (season !== undefined && progressUnit !== "episode" && changed("season", "progressUnit"))
    throw new TypeError("Only episodes are counted in seasons");
  if ((privateNote?.length ?? 0) > 20000 && changed("privateNote"))
    throw new TypeError("The private note is too long");
}
/**
 * The rules between dates and shelf stay here, not in the model: a rule in the model would refuse a
 * whole entry whose stored date can't be read, where parsing leaves that date out. With `before`, the
 * entry as it was, the model's advice is checked too, and only for what the person changed: an
 * entry that came with a total below its progress can still be read, rated and corrected.
 */
export function validateEntry(entry: MediaEntry, before?: Partial<MediaEntry>): MediaEntry {
  if (!Object.hasOwn(WORK_TYPES, entry.kind) || !STATUSES.includes(entry.status))
    throw new TypeError("Choose a kind and shelf");
  const title = sanitizeText(entry.title).trim();
  if (!title || entry.title.length > 500)
    throw new TypeError("Enter a title of up to 500 characters");
  if (
    (entry.creator?.length ?? 0) > 500 ||
    (entry.source?.length ?? 0) > 500 ||
    (entry.review?.length ?? 0) > 20000
  )
    throw new TypeError("The creator, source or review is too long");
  for (const date of [entry.started, entry.finished])
    if (date !== undefined && !isMediaDate(date)) throw new TypeError("Choose a valid date");
  if (entry.started && entry.finished && entry.finished < entry.started)
    throw new TypeError("The finish date must be on or after the start date");
  if (entry.status !== "finished" && entry.finished)
    throw new TypeError("A finish date needs the Finished shelf");
  for (const value of [entry.progress, entry.repeatCount])
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
      throw new TypeError("Progress and repeats must be whole numbers, zero or above");
  if (entry.season !== undefined && (!Number.isSafeInteger(entry.season) || entry.season < 0))
    throw new TypeError("The season must be a whole number, zero or above");
  if (
    entry.progressTotal !== undefined &&
    (!Number.isSafeInteger(entry.progressTotal) || entry.progressTotal < 1)
  )
    throw new TypeError("The number of pages or episodes must be a whole number above zero");
  if (entry.added !== undefined && !Number.isFinite(Date.parse(entry.added)))
    throw new TypeError("The date added is not valid");
  if (
    entry.year !== undefined &&
    (!Number.isInteger(entry.year) || entry.year < 1000 || entry.year > 9999)
  )
    throw new TypeError("Enter a four-digit year");
  if (
    entry.rating !== undefined &&
    (!Number.isFinite(entry.rating) ||
      entry.rating < 0.5 ||
      entry.rating > 5 ||
      !Number.isInteger(entry.rating * 2))
  )
    throw new TypeError("Choose a rating from 0.5 to 5 in half-star steps");
  if (
    entry.progressUnit !== undefined &&
    entry.progressUnit !== "page" &&
    entry.progressUnit !== "episode"
  )
    throw new TypeError("Choose pages or episodes");
  for (const url of [entry.cover, entry.origin])
    if (url !== undefined && !mediaUrl(url))
      throw new TypeError("Use a full http or https URL without sign-in details");
  if (before) checkAdvice(entry, before);
  return { ...entry, title };
}
function generated(entry: MediaEntry): MediaLogData {
  const { kind, started, finished, review, added, ...rest } = validateEntry(entry);
  return {
    ...rest,
    reviewText: review,
    rating: rest.rating as MediaLogData["rating"],
    workType: WORK_TYPES[kind],
    started: started ? new Date(started) : undefined,
    finished: finished ? new Date(finished) : undefined,
    added: added ? new Date(added) : undefined,
  };
}
export function buildMediaLog(url: string, entry: MediaEntry) {
  const data = generated(entry);
  const store = entities.MediaLog.build(url, data);
  // The work is both the sector's CreativeWork and the precise schema.org kind.
  new nodes.MediaLog.work.Wrapper(nodes.MediaLog.work.subject(url), store, DataFactory).types.add(
    data.workType,
  );
  if (!entities.MediaLog.parse(url, store)) throw new TypeError("This media entry cannot be saved");
  return store;
}
export async function serializeMediaLog(url: string, entry: MediaEntry): Promise<string> {
  return entities.MediaLog.storeToTurtle(buildMediaLog(url, entry));
}
export function parseMediaLog(url: string, dataset: DatasetCore): MediaEntry | undefined {
  const data = entities.MediaLog.parse(url, dataset);
  if (!data) return undefined;
  const kind = (Object.keys(WORK_TYPES) as MediaKind[]).find(
    (key) => WORK_TYPES[key] === data.workType.replace("https://schema.org/", "http://schema.org/"),
  );
  if (!kind) return undefined;
  // Optional invalid child values are dropped by root parsing. A present rating
  // link without its guarded rating value is a validation failure, not "unrated".
  const root = new nodes.MediaLog.entry.Wrapper(
    entities.MediaLog.subject(url),
    dataset,
    DataFactory,
  );
  if (root.review) {
    const review = new nodes.MediaLog.review.Wrapper(root.review, dataset, DataFactory);
    if (review.reviewRating && data.rating === undefined) return undefined;
  }
  const { workType: _, started, finished, reviewText, added, ...rest } = data;
  try {
    return validateEntry({
      ...rest,
      review: reviewText,
      kind,
      status: data.status as MediaStatus,
      progressUnit: data.progressUnit as MediaEntry["progressUnit"],
      started: started?.toISOString().slice(0, 10),
      finished: finished?.toISOString().slice(0, 10),
      ...(added ? { added: added.toISOString() } : {}),
    });
  } catch {
    return undefined;
  }
}
