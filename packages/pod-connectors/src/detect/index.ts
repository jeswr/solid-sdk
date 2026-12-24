// AUTHORED-BY Claude Opus 5.6
/**
 * Work out which service an export file came from, so that a person can drop any file they
 * downloaded and be told what it is. The contents decide, never the name of the dropped file:
 * a ZIP is judged by the paths inside it and by the first bytes of a few likely entries, any
 * other file by its first {@link SNIFF_BYTES}. Nothing is written, sent or fully inflated.
 *
 * Work is bounded for hostile input: the ZIP directory by the shared reader's caps, then at
 * most {@link MAX_SNIFFED_ENTRIES} entries of {@link SNIFF_BYTES} each under one inflation
 * budget. The result is a suggestion for the person to confirm, and the chosen adapter still
 * validates everything it reads.
 */
import { isConversationsFile } from "../chatgpt/file-adapter.js";
import { archiveFiles, baseName, leadingBytes, leadingEntryBytes } from "../core/archive-member.js";
import type { ImportFile } from "../core/file-import.js";
import {
  InflationBudget,
  TotalInflatedLimit,
  type ZipEntry,
} from "../google-takeout/zip-reader.js";
import { isOtherRedditFile, isRedditExportFile } from "../reddit/file-adapter.js";
import { isSpotifyHistoryFile } from "../spotify/file-adapter.js";
import { isActivitiesCsv } from "../strava/file-adapter.js";
import {
  type Guess,
  type OtherApp,
  recogniseBytes,
  type Shape,
  SNIFF_BYTES,
  type UnknownReason,
} from "./shapes.js";

export { type Guess, type OtherApp, SNIFF_BYTES, type UnknownReason } from "./shapes.js";

/** Archive entries whose first bytes are looked at. */
export const MAX_SNIFFED_ENTRIES = 24;
/** Inflated bytes across every look inside one archive. */
export const MAX_SNIFFED_BYTES = 16 * 1024 * 1024;

/** A file in a dropped ZIP that could have been read, had it not been damaged or locked. */
export interface UnreadFile {
  readonly name: string;
  readonly reason: "damaged" | "locked";
}

export interface ExportMatch {
  /** The file adapter that reads it (`fileAdapterById`). */
  readonly adapterId: string;
  /** The entry of a dropped ZIP to open with `openArchiveMember`; absent for the file itself. */
  readonly member?: string;
  /**
   * Every file of this service in a dropped ZIP, when there is more than one, `member` first.
   * A host imports them all, or tells the person which ones it leaves out.
   */
  readonly members?: readonly string[];
  /** Files in the ZIP with the same plain columns that nothing ties to this service. */
  readonly unsure?: readonly string[];
  /** Files in the ZIP that were not looked at, because there are too many. */
  readonly unchecked?: number;
  /** Files in the ZIP that cannot be opened. Nothing in them is added: name them. */
  readonly unread?: readonly UnreadFile[];
  /** Only the columns fit, and another list could have them: ask before importing. */
  readonly guess?: Guess;
  /** Bank statements only: a layout the contents imply but the parser needs to be told. */
  readonly csvFormat?: "hsbc-uk";
}

export type ExportDetection =
  | { readonly kind: "recognised"; readonly match: ExportMatch }
  /** Files of several services in one archive: the person says which to add. */
  | { readonly kind: "choose"; readonly matches: readonly ExportMatch[] }
  /** Another suite app imports this kind of file. */
  | { readonly kind: "elsewhere"; readonly app: OtherApp }
  | { readonly kind: "unknown"; readonly reason: UnknownReason };

/** Recognise one dropped file. Rejects only when the file itself cannot be read. */
export async function detectExport(
  file: ImportFile,
  signal?: AbortSignal,
): Promise<ExportDetection> {
  signal?.throwIfAborted();
  const bytes = await leadingBytes(file, SNIFF_BYTES);
  signal?.throwIfAborted();
  const shape = recogniseBytes(bytes, bytes.length >= file.size);
  return "zip" in shape ? detectArchive(file, signal) : single(settle(shape, file.name));
}

/** A name a service gives its own files. It never identifies a file, it only settles a guess. */
const OWN_NAME: Readonly<Record<Guess, (name: string) => boolean>> = {
  "title-and-date": (name) => /^NetflixViewingHistory/i.test(baseName(name)),
  "saved-links": (name) => /^saved_(?:posts|comments)\b/i.test(baseName(name)),
  "community-list": (name) => /^subscribed_subreddits\b/i.test(baseName(name)),
};
type Found = Exclude<Shape, { zip: true }>;
function settle(shape: Found, name: string): Found {
  if (!("adapterId" in shape) || !shape.guess) return shape;
  if (shape.adapterId === "reddit" && isOtherRedditFile(name)) return { reason: "unrecognised" };
  return OWN_NAME[shape.guess](name) ? { adapterId: shape.adapterId } : shape;
}

function single(shape: Found): ExportDetection {
  if ("adapterId" in shape) return { kind: "recognised", match: shape };
  if ("app" in shape) return { kind: "elsewhere", app: shape.app };
  return { kind: "unknown", reason: shape.reason };
}

/** Archives whose adapter reads the whole ZIP, known by the paths it looks for. */
const WHOLE_ARCHIVES: readonly (readonly [string, (name: string) => boolean])[] = [
  ["google-takeout", (name) => name.startsWith("Takeout/")],
  ["garmin", (name) => /(?:^|\/)DI_CONNECT\//i.test(name)],
  ["spotify", isSpotifyHistoryFile],
  ["chatgpt", isConversationsFile],
  ["reddit", isRedditExportFile],
  ["strava", isActivitiesCsv],
  ["whoop", (name) => /(?:^|\/)(?:physiological_cycles|sleeps|workouts)\.csv$/i.test(name)],
  [
    "letterboxd",
    (name) =>
      /^(?:letterboxd-[^/]+\/)?(?:diary|reviews|watched|ratings|watchlist)\.csv$/i.test(name),
  ],
];

/** Files that give a service away even inside an archive with a common name. */
const LIKELY =
  /(?:^|\/)(?:NetflixViewingHistory|Retail\.OrderHistory\.\d+|Order History|trips_data[^/]*|goodreads_library_export|_chat|WhatsApp Chat[^/]*|result|export|part_\d+|ril_export)\.\w+$/i;
const READABLE = /\.(?:csv|json|xml|txt|html?|ofx|qfx)$/i;
const ACTIVITY = /\.(?:gpx|tcx|fit)$/i;

async function detectArchive(file: ImportFile, signal?: AbortSignal): Promise<ExportDetection> {
  let entries: ZipEntry[];
  try {
    entries = await archiveFiles(file);
  } catch {
    return { kind: "unknown", reason: "archive-damaged" };
  }
  signal?.throwIfAborted();
  if (!entries.length) return { kind: "unknown", reason: "empty" };
  const usable = entries.filter((entry) => !entry.invalid);
  if (!usable.length) {
    const locked = entries.some((entry) => entry.invalid === "encrypted-entry");
    return { kind: "unknown", reason: locked ? "archive-locked" : "archive-damaged" };
  }
  if (usable.some(({ name }) => name === "[Content_Types].xml"))
    return { kind: "unknown", reason: "spreadsheet" };

  // Pictures and the like are never added from here, so only files that could be are named.
  const unread: UnreadFile[] = entries
    .filter(({ name, invalid }) => invalid && (READABLE.test(name) || ACTIVITY.test(name)))
    .map(({ name, invalid }) => ({
      name,
      reason: invalid === "encrypted-entry" ? "locked" : "damaged",
    }));
  const look = createLook(file, signal);
  for (const [adapterId, owns] of WHOLE_ARCHIVES) {
    const own = usable.find(({ name }) => owns(name));
    if (!own) continue;
    // Folder names settle Takeout and Garmin; a bare file name needs its contents to agree.
    const match = { adapterId, ...(unread.length && { unread }) };
    if (adapterId === "google-takeout" || adapterId === "garmin")
      return { kind: "recognised", match };
    const shape = await look(own);
    if (typeof shape === "object" && "adapterId" in shape && shape.adapterId === adapterId)
      return { kind: "recognised", match };
  }

  const readable = usable.filter(({ name }) => READABLE.test(name));
  const candidates = readable
    .sort(
      (a, b) =>
        Number(LIKELY.test(b.name)) - Number(LIKELY.test(a.name)) ||
        a.name.split("/").length - b.name.split("/").length ||
        a.name.localeCompare(b.name, "en", { numeric: true }),
    )
    .slice(0, MAX_SNIFFED_ENTRIES);
  const found = new Map<string, { name: string; shape: Extract<Shape, { adapterId: string }> }[]>();
  let elsewhere: OtherApp | undefined;
  let unchecked = readable.length - candidates.length;
  for (const entry of candidates) {
    const { name } = entry;
    const seen = await look(entry);
    if (seen === "unchecked") unchecked++;
    if (seen === "damaged") unread.push({ name, reason: "damaged" });
    if (typeof seen === "string" || "zip" in seen) continue;
    const shape = settle(seen, name);
    if ("app" in shape) elsewhere ??= shape.app;
    // A route inside a ZIP is read with the others, from the whole archive.
    else if ("adapterId" in shape && shape.adapterId !== "activity-files")
      found.set(shape.adapterId, [...(found.get(shape.adapterId) ?? []), { name, shape }]);
  }
  const matches = new Map<string, ExportMatch>();
  for (const [adapterId, files] of found) {
    const certain = files.filter(({ shape }) => !shape.guess);
    const chosen = certain.length ? certain : files;
    const unsure = files.filter((one) => !chosen.includes(one)).map(({ name }) => name);
    const [first] = chosen as [(typeof files)[number]];
    matches.set(adapterId, {
      ...first.shape,
      member: first.name,
      ...(chosen.length > 1 && { members: chosen.map(({ name }) => name) }),
      ...(unsure.length && { unsure }),
      ...(unchecked && { unchecked }),
      ...(unread.length && { unread }),
    });
  }
  if (usable.some(({ name }) => ACTIVITY.test(baseName(name))))
    matches.set("activity-files", {
      adapterId: "activity-files",
      ...(unread.length && { unread }),
    });

  const [first, ...others] = matches.values();
  if (first)
    return others.length
      ? { kind: "choose", matches: [first, ...others] }
      : { kind: "recognised", match: first };
  if (elsewhere) return { kind: "elsewhere", app: elsewhere };
  // What the person came for may be in the file that will not open.
  if (unread.length)
    return {
      kind: "unknown",
      reason: unread.some(({ reason }) => reason === "locked")
        ? "archive-locked"
        : "archive-damaged",
    };
  if (usable.every(({ name }) => /\.(?:jpe?g|png|heic|avif|webp|gif)$/i.test(name)))
    return { kind: "elsewhere", app: "photos" };
  // Google Calendar, for one, downloads a ZIP with a file for each calendar.
  if (usable.length && usable.every(({ name }) => /\.ics$/i.test(name)))
    return { kind: "elsewhere", app: "calendar" };
  if (usable.length && usable.every(({ name }) => /\.vcf$/i.test(name)))
    return { kind: "elsewhere", app: "contacts" };
  if (usable.length && usable.every(({ name }) => /\.mbo?x$/i.test(name)))
    return { kind: "elsewhere", app: "mail" };
  return { kind: "unknown", reason: "archive-unrecognised" };
}

/** Look at the start of an entry, at most a fixed number of times and bytes per archive. */
function createLook(file: ImportFile, signal?: AbortSignal) {
  const budget = new InflationBudget(MAX_SNIFFED_BYTES);
  let looks = 0;
  return async (entry: ZipEntry): Promise<Shape | "damaged" | "unchecked"> => {
    if (looks++ >= MAX_SNIFFED_ENTRIES) return "unchecked";
    signal?.throwIfAborted();
    try {
      const bytes = await leadingEntryBytes(file, entry, SNIFF_BYTES, budget);
      signal?.throwIfAborted();
      return recogniseBytes(bytes, bytes.length >= entry.size);
    } catch (error) {
      signal?.throwIfAborted();
      // A budget spent on bombs says nothing about this entry.
      return error instanceof TotalInflatedLimit ? "unchecked" : "damaged";
    }
  };
}
