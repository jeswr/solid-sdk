// AUTHORED-BY Codex GPT-6.1-Sol
import { encodeRef } from "@/lib/refs";
import { ANNOUNCED_QUERY } from "@/lib/shared/announced";
import { workbookHref } from "../../../sheets/lib/routes";
import type { DriveItem } from "../client/client";

/** The Drive URL that opens `item`: folders navigate, files preview. */
export function hrefFor(item: Pick<DriveItem, "url" | "kind" | "workbook">): string {
  if (item.workbook) return workbookHref(item.url);
  return item.kind === "folder"
    ? `/drive/f/${encodeRef(item.url)}`
    : `/drive/p/${encodeRef(item.url)}`;
}

/**
 * `hrefFor`, marked when the item came from an inbox announcement, so the page it opens records
 * that provenance and keeps the item preview-only (DRV-12).
 */
export function openHrefFor(
  item: Pick<DriveItem, "url" | "kind" | "workbook"> & { readonly announced?: boolean },
): string {
  return item.announced ? `${hrefFor(item)}?${ANNOUNCED_QUERY}` : hrefFor(item);
}
