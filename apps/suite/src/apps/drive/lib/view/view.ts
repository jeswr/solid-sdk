// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
/**
 * Pure helpers the Drive screens use to present listings: adapting
 * {@link DriveItem}s to the list helpers, the "Modified" column text, friendly
 * type names (04-drive §2.8), the Modified filter chips and the folder list
 * pipeline (hide dot-names → filter → sort, folders first).
 */

import { dateLocale, formatDay } from "@/lib/dates";
import type { DriveItem } from "../client/client";
import { documentNoun } from "../documents/documents";
import { formatFileSize } from "../files";
import { resolveContentType } from "../files/resolve-content-type";
import { createListComparator, filterEntries, type ListEntry, type TypeFilter } from "../list";

export type SortKey = "name" | "modified" | "size";
export type ModifiedFilter = "today" | "7d" | "30d" | "year" | "custom";
/** The Custom chip's bounds: inclusive local calendar days as `YYYY-MM-DD`. */
export interface ModifiedRange {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}
export const MODIFIED_FILTERS: readonly { id: ModifiedFilter; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "year", label: "This year" },
  { id: "custom", label: "Custom" },
];
export const TYPE_FILTER_LABELS: Record<TypeFilter, string> = {
  folders: "Folders",
  documents: "Documents",
  images: "Images",
  pdfs: "PDFs",
  audio: "Audio",
  video: "Video",
  data: "Data",
  other: "Other",
};

const DAY = 86_400_000;

export function toListEntry(item: DriveItem): ListEntry & { item: DriveItem } {
  return {
    url: item.url,
    kind: item.kind === "folder" && !item.workbook ? "container" : "resource",
    displayName: item.name,
    size: item.size ?? null,
    modified: item.modified ?? null,
    contentType: item.workbook
      ? "text/csv"
      : item.app
        ? "application/vnd.oasis.opendocument.text"
        : item.kind === "folder"
          ? null
          : (resolveContentType(item.name, item.contentType) ?? null),
    item,
  };
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** A real calendar day written `YYYY-MM-DD` (the `?from=` / `?to=` URL state), else `undefined`. */
export function parseDay(value: string | null | undefined): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  // Reject rolled-over days such as 31 February.
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? (value as string)
    : undefined;
}

/** Local midnight `offset` days after a parsed day. */
function dayStart(day: string, offset = 0): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date + offset).getTime();
}

/**
 * The readable bounds of a custom range, earlier day first: a reversed range (typed, or left
 * in the URL) means the same days, rather than silently matching nothing.
 */
export function orderedRange(range: ModifiedRange): { from?: string; to?: string } {
  const from = parseDay(range.from);
  const to = parseDay(range.to);
  if (from && to && from > to) return { from: to, to: from };
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

/** Chip text for a custom range, e.g. "1 Nov 2026 – 5 Nov 2026", "From 1 Nov 2026". */
export function modifiedRangeLabel(range: ModifiedRange, locale = dateLocale()): string {
  const format = (day: string) => formatDay(day, locale);
  const from = parseDay(range.from);
  const to = parseDay(range.to);
  if (from && to) return `${format(from)} – ${format(to)}`;
  if (from) return `From ${format(from)}`;
  if (to) return `Until ${format(to)}`;
  return "Custom";
}

/**
 * Within the modified range relative to `now` (local calendar days). `custom` bounds are
 * inclusive days; a missing or unreadable bound leaves that side open.
 */
export function inModifiedRange(
  modified: Date | undefined,
  range: ModifiedFilter,
  now: Date,
  custom: ModifiedRange = {},
): boolean {
  if (!modified) return false;
  const time = modified.getTime();
  switch (range) {
    case "today":
      return time >= startOfDay(now);
    case "7d":
      return time >= now.getTime() - 7 * DAY;
    case "30d":
      return time >= now.getTime() - 30 * DAY;
    case "year":
      return modified.getFullYear() === now.getFullYear();
    case "custom": {
      const { from, to } = orderedRange(custom);
      return (!from || time >= dayStart(from)) && (!to || time < dayStart(to, 1));
    }
  }
}

export interface ViewOptions {
  readonly types?: readonly TypeFilter[];
  readonly modified?: ModifiedFilter | undefined;
  /** Bounds for `modified: "custom"`. */
  readonly modifiedRange?: ModifiedRange | undefined;
  readonly sort?: { key: SortKey; dir: "asc" | "desc" };
  readonly now?: Date;
  readonly foldersFirst?: boolean;
}

/** Hide dot-names, apply the chips, then sort (folders first by default). */
export function viewItems<T extends DriveItem>(
  items: readonly T[],
  options: ViewOptions = {},
): T[] {
  const visible = items.filter(
    (item) => !item.name.startsWith(".") && !/\.(acl|acr)$/i.test(item.name),
  );
  const byUrl = new Map(visible.map((item) => [item.url, item]));
  let entries = visible.map(toListEntry);
  if (options.types && options.types.length > 0) entries = filterEntries(entries, options.types);
  if (options.modified) {
    const range = options.modified;
    const now = options.now ?? new Date();
    entries = entries.filter((entry) =>
      inModifiedRange(entry.item.modified, range, now, options.modifiedRange),
    );
  }
  const comparator = createListComparator({
    key: options.sort?.key ?? "name",
    dir: options.sort?.dir ?? "asc",
    foldersFirst: options.foldersFirst ?? true,
  });
  return [...entries].sort(comparator).map((entry) => byUrl.get(entry.url) as T);
}

/** The day a moment falls on where the reader is. */
export function formatLocalDay(date: Date, locale = dateLocale()): string {
  const part = (value: number, width: number) => String(value).padStart(width, "0");
  return formatDay(
    `${part(date.getFullYear(), 4)}-${part(date.getMonth() + 1, 2)}-${part(date.getDate(), 2)}`,
    locale,
  );
}

/** "Modified" text: relative within 7 days, else a medium date. */
export function formatModified(
  date: Date | undefined,
  now = new Date(),
  locale = dateLocale(),
): string {
  if (!date) return "—";
  const diff = now.getTime() - date.getTime();
  if (diff >= 0 && diff < 7 * DAY) {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    if (diff < 60_000) return "Just now";
    if (diff < 3_600_000) return rtf.format(-Math.floor(diff / 60_000), "minute");
    if (startOfDay(date) === startOfDay(now))
      return rtf.format(-Math.floor(diff / 3_600_000), "hour");
    const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
    return rtf.format(-days, "day");
  }
  return formatLocalDay(date, locale);
}

export function formatSize(item: Pick<DriveItem, "kind" | "size">, locale = "en"): string {
  if (item.kind === "folder" || item.size === undefined) return "—";
  return formatFileSize(Math.max(0, Math.round(item.size)), locale);
}

/** Friendly type label for the details pane. */
export function friendlyType(
  item: Pick<DriveItem, "kind" | "contentType" | "name" | "workbook" | "app">,
): string {
  if (item.app) return documentNoun(item.app);
  if (item.workbook) return "Spreadsheet";
  if (item.kind === "folder") return "Folder";
  const type = resolveContentType(item.name, item.contentType) ?? "";
  if (type === "application/pdf") return "PDF document";
  if (type.startsWith("image/"))
    return `Image (${type
      .slice(6)
      .replace(/^svg\+xml$/, "svg")
      .toUpperCase()})`;
  if (type.startsWith("audio/")) return "Audio";
  if (type.startsWith("video/")) return "Video";
  if (type === "text/markdown") return "Markdown document";
  if (type === "text/csv") return "Spreadsheet (CSV)";
  if (
    ["text/turtle", "application/ld+json", "application/n-triples", "application/trig"].includes(
      type,
    )
  )
    return "Data file";
  if (type.startsWith("text/")) return "Text file";
  return "File";
}

/** How Drive previews a file. */
export type PreviewKind =
  | "docx"
  | "xlsx"
  | "pptx"
  | "image"
  | "pdf"
  | "text"
  | "markdown"
  | "csv"
  | "rdf"
  | "audio"
  | "video"
  | "none";

export function previewKind(contentType: string | undefined, name = ""): PreviewKind {
  const type = resolveContentType(name, contentType) ?? "";
  for (const kind of ["docx", "xlsx", "pptx"] as const) {
    if (
      type === resolveContentType(`file.${kind}`) ||
      (type === "application/octet-stream" && name.toLowerCase().endsWith(`.${kind}`))
    )
      return kind;
  }
  if (type.startsWith("image/") && type !== "image/svg+xml") return "image";
  if (type === "application/pdf") return "pdf";
  if (type === "text/markdown") return "markdown";
  if (type === "text/csv") return "csv";
  if (
    [
      "text/turtle",
      "application/ld+json",
      "application/n-triples",
      "application/trig",
      "text/n3",
    ].includes(type)
  )
    return "rdf";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("text/") || type === "application/json") return "text";
  return "none";
}

/** Minimal RFC 4180 preview parser. Stop scanning as soon as any bound is hit. */
export function parseCsvPreview(
  text: string,
  maxRows = 200,
  maxColumns = 100,
  maxCells = 10_000,
): {
  rows: string[][];
  truncated: boolean;
} {
  const rows: string[][] = [];
  if (maxRows <= 0 || maxColumns <= 0 || maxCells <= 0) return { rows, truncated: text.length > 0 };
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let cells = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      cells += 1;
      if (row.length >= maxColumns || cells >= maxCells) {
        rows.push(row);
        return { rows, truncated: true };
      }
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      cells += 1;
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows || cells >= maxCells)
        return { rows, truncated: i + 1 < text.length };
    } else field += char;
  }
  if (field !== "" || row.length > 0 || text.endsWith('"')) {
    row.push(field);
    rows.push(row);
  }
  return { rows, truncated: false };
}

/** Array-only convenience for callers that do not display truncation metadata. */
export function parseCsv(text: string, maxRows = 200): string[][] {
  return parseCsvPreview(text, maxRows).rows;
}

/** The letters an avatar shows for someone without a picture. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/u);
  return [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => [...(word ?? "")][0] ?? "")
    .join("")
    .toUpperCase();
}
