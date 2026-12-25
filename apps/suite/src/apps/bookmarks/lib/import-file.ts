// AUTHORED-BY Claude Opus 5.6
import { type BookmarkData, httpIriOrUndefined } from "@jeswr/solid-bookmark";
import { parseNetscapeBookmarks } from "@jeswr/solid-bookmark/netscape";
import { unzipSync } from "fflate";
import { CSV_LIMITS, parseCsv } from "@/apps/sheets/lib/csv";

/** The most one import adds, and the largest file it reads. */
export const IMPORT_LIMIT = 10_000;
const MAX_BYTES = 20_000_000;
export const importSizeMessage =
  "This file is too large. Import up to 10,000 bookmarks and 20 MB at a time.";
const unknownMessage =
  "There are no bookmarks in this file. Choose an HTML or CSV file from your browser, Raindrop, Pocket or Instapaper.";

export interface BookmarkImport {
  bookmarks: BookmarkData[];
  /** Links that no browser could open. */
  skipped: number;
}
type Row = (...names: string[]) => string;

/** "1700000000" or an ISO date. */
function when(value: string): Date | undefined {
  const date = new Date(/^\d+$/.test(value) ? Number(value) * 1000 : value);
  return value && !Number.isNaN(date.getTime()) ? date : undefined;
}
function tagList(value: string): string[] {
  if (value.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      // Not a list after all: a tag may start with a bracket.
    }
  }
  // Pocket puts bars between tags; the others put commas.
  return value.split(value.includes("|") ? "|" : ",");
}
/** Folders that say whether something was read, or nothing at all. */
const READ = new Set(["archive", "read archive"]);
const PLAIN = new Set(["", "unread", "unsorted", "archive"]);

function fromRow(cell: Row): BookmarkData | undefined {
  const url = httpIriOrUndefined(cell("url", "link", "given_url", "resolved_url"));
  if (!url) return undefined;
  const folder = cell("folder");
  const folders = PLAIN.has(folder.toLowerCase()) ? [] : folder.split(/\s*\/\s*/);
  const tags = [...folders, ...tagList(cell("tags"))].map((tag) => tag.trim()).filter(Boolean);
  const created = when(cell("created", "time_added", "timestamp"));
  const description = cell("excerpt", "description");
  // What was marked on the page is worth as much as what was written about it.
  const notes = [cell("note", "notes"), cell("selection", "highlights")]
    .filter(Boolean)
    .join("\n\n");
  return {
    url,
    title: cell("title") || new URL(url).host,
    tags: [...new Set(tags)].sort(),
    ...(created ? { created } : {}),
    ...(description ? { description } : {}),
    ...(notes ? { notes } : {}),
    archived: READ.has(cell("status").toLowerCase()) || READ.has(folder.toLowerCase()),
  };
}
function readCsv(text: string): BookmarkImport | undefined {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ",",
      limits: { ...CSV_LIMITS, maxCodeUnits: MAX_BYTES, maxCells: 1_000_000 },
    });
  } catch {
    return undefined;
  }
  const [header = [], ...lines] = rows;
  const names = header.map((name) => name.trim().toLowerCase());
  if (!names.some((name) => ["url", "link", "given_url", "resolved_url"].includes(name)))
    return undefined;
  const result: BookmarkImport = { bookmarks: [], skipped: 0 };
  for (const line of lines) {
    if (!line.some(Boolean)) continue;
    const cell: Row = (...wanted) =>
      wanted.map((name) => line[names.indexOf(name)]?.trim()).find(Boolean) ?? "";
    const data = fromRow(cell);
    if (data) result.bookmarks.push(data);
    else result.skipped++;
  }
  return result;
}
function readText(name: string, text: string): BookmarkImport | undefined {
  if (!/\.csv$/i.test(name) && /<a\s/i.test(text)) {
    const result = parseNetscapeBookmarks(text);
    if (result.error) throw new Error(importSizeMessage);
    return result;
  }
  return readCsv(text);
}

/**
 * A browser's or Raindrop's HTML, the CSV of Raindrop, Pocket or Instapaper, or the ZIP that
 * Pocket sent, which holds several CSVs. Everything is read in this browser.
 */
export async function readImportFile(file: Blob & { name: string }): Promise<BookmarkImport> {
  if (file.size > MAX_BYTES) throw new Error(importSizeMessage);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const texts: [string, string][] = [];
  // ZIP files start with "PK".
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    try {
      const files = unzipSync(bytes, {
        filter: ({ name, originalSize }) => {
          if (!/(^|\/)[^._/][^/]*\.(csv|html?)$/i.test(name)) return false;
          total += originalSize;
          return total <= MAX_BYTES;
        },
      });
      for (const [name, data] of Object.entries(files))
        texts.push([name, new TextDecoder().decode(data)]);
    } catch {
      throw new Error(unknownMessage);
    }
    if (total > MAX_BYTES) throw new Error(importSizeMessage);
  } else texts.push([file.name, new TextDecoder().decode(bytes)]);
  const read = texts.flatMap(([name, text]) => readText(name, text) ?? []);
  const result = {
    bookmarks: read.flatMap(({ bookmarks }) => bookmarks),
    skipped: read.reduce((sum, { skipped }) => sum + skipped, 0),
  };
  if (!result.bookmarks.length && !result.skipped) throw new Error(unknownMessage);
  if (result.bookmarks.length > IMPORT_LIMIT) throw new Error(importSizeMessage);
  return result;
}
