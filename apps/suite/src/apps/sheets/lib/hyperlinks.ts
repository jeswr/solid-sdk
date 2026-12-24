// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  CellValueType,
  CustomRangeType,
  DataStreamTreeTokenType,
  getPlainText,
  type ICellData,
  type IWorkbookData,
} from "@univerjs/core";
import { validLink } from "../../docs/lib/editor/logic";
import type { Snapshot } from "./model/snapshot";
import { dropPictureFills, dropResourceFills, safeCellStyle, webPicture } from "./pictures";

// Docs owns the suite's URL policy: no credentials, controls or executable schemes.
export { validLink };

type LinkCell = ICellData & { linkUrl?: string; linkId?: string };

/**
 * Open a cell link. A web link opens in a new tab with no opener; a `mailto:` link hands
 * off in place, because a new tab for it can be left behind empty.
 */
export function openCellLink(url: string, target: Pick<Window, "open" | "location"> = window) {
  const safe = validLink(url);
  if (!safe) return;
  if (safe.startsWith("mailto:")) target.location.assign(safe);
  else target.open(safe, "_blank", "noopener,noreferrer");
}

/** Univer 1.2's link form prefixes mailto inputs; repair that before validation. */
export function presetLinkTarget(input: string): string | null {
  return validLink(input.replace(/^(?:http:\/\/)?mailto:(?:\/\/)?/i, "mailto:"));
}

/** Hyperlink and picture delimiters are engine tokens, never part of a cell's visible text. */
export function linkPlainText(dataStream: string): string {
  return getPlainText(dataStream)
    .replaceAll(DataStreamTreeTokenType.CUSTOM_RANGE_START, "")
    .replaceAll(DataStreamTreeTokenType.CUSTOM_RANGE_END, "")
    .replaceAll(DataStreamTreeTokenType.CUSTOM_BLOCK, "");
}

/** CSV has no label/target pair, so linked cells project their safe URL text. */
export function cellLinkUrls(cell: LinkCell): string[] {
  const urls = (cell.p?.body?.customRanges ?? [])
    .filter((range) => range.rangeType === CustomRangeType.HYPERLINK)
    .map((range) => validLink(String(range.properties?.url ?? "")))
    .filter((url): url is string => url !== null);
  const legacy = validLink(cell.linkUrl ?? "");
  return legacy ? [...urls, legacy] : urls;
}

/**
 * CSV text for a cell with safe links, or undefined when it has none. A cell that is one
 * link (all visible text inside link ranges) exports its URL text, as documented; a cell
 * that mixes linked and unlinked text keeps its visible text and appends the URLs, so the
 * unlinked words are never lost.
 */
export function linkedCellCsvText(cell: LinkCell): string | undefined {
  const urls = cellLinkUrls(cell);
  if (!urls.length) return undefined;
  const body = cell.p?.body;
  const ranges = (body?.customRanges ?? []).filter(
    (range) => range.rangeType === CustomRangeType.HYPERLINK,
  );
  // A legacy `linkUrl` (or a body without ranges) links the whole cell.
  if (!body || !ranges.length) return urls.join(" ");
  const unlinked = Array.from(body.dataStream, (char, index) =>
    ranges.some((range) => index >= range.startIndex && index <= range.endIndex) ? "" : char,
  ).join("");
  if (!linkPlainText(unlinked).trim()) return urls.join(" ");
  return `${linkPlainText(body.dataStream)} (${urls.join(" ")})`;
}

/**
 * Strip unsafe links and web pictures from imported, pasted or shared cells without losing
 * their visible text.
 */
export function sanitizeCellLinks(cell: LinkCell): LinkCell {
  const result = { ...cell };
  if (cell.linkUrl !== undefined && !validLink(cell.linkUrl)) {
    delete result.linkUrl;
    delete result.linkId;
  }
  if (cell.s) result.s = safeCellStyle(cell.s);
  const body = cell.p?.body;
  const picture = webPicture(cell.p);
  if (
    picture !== undefined ||
    body?.customRanges?.some(
      (range) =>
        range.rangeType === CustomRangeType.HYPERLINK &&
        !validLink(String(range.properties?.url ?? "")),
    )
  ) {
    // Flatten this cell as a unit: removing only ranges leaves orphaned rich-text
    // delimiters and invalid offsets for the remaining ranges and formatting.
    // Cell mutations merge their input, so null must explicitly clear old rich text.
    result.p = null;
    const text = linkPlainText(body?.dataStream ?? "");
    // A cell that was only a picture shows where the picture is.
    result.v = picture !== undefined && !text.trim() ? picture : text;
    result.t = CellValueType.STRING;
  }
  return result;
}

/** Run before createWorkbook, including conflict reloads and imported snapshots. */
export function sanitizeWorkbookLinks(snapshot: Snapshot): Snapshot {
  const data = structuredClone(snapshot) as unknown as IWorkbookData;
  for (const sheet of Object.values(data.sheets ?? {})) {
    for (const row of Object.values(sheet.cellData ?? {})) {
      for (const [column, cell] of Object.entries(row)) {
        if (cell) row[Number(column)] = sanitizeCellLinks(cell);
      }
    }
  }
  dropPictureFills(data);
  dropResourceFills(data.resources);
  return data as unknown as Snapshot;
}
