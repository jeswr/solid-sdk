// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { encodeRef } from "@/lib/refs";
import { ANNOUNCED_QUERY } from "@/lib/shared/announced";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { workbookHref } from "../../../sheets/lib/routes";
import type { DriveItem } from "../client/client";
import { documentHref } from "../documents/documents";

/** A link to send someone always opens on the web, even if copied from the phone app. */
export function shareLink(page: string): string {
  const base =
    process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? PUBLIC_SUITE_URL : window.location.href;
  return new URL(page, base).href;
}

/** The Drive URL that opens `item`: folders navigate, files preview. */
export function hrefFor(
  item: Pick<DriveItem, "url" | "kind" | "workbook" | "app" | "target">,
): string {
  if (item.workbook) return workbookHref(item.url);
  if (item.app) return documentHref(item.app, item.target ?? item.url);
  return drivePage(item);
}

/** Drive's own page for `item`, whichever app its documents belong to. */
function drivePage(item: Pick<DriveItem, "url" | "kind">): string {
  return `/drive/${item.kind === "folder" ? "f" : "p"}/${encodeRef(item.url)}`;
}

/**
 * Drive's page for another person's item, which decides whether an app may open it. It is marked
 * when the item came from an inbox announcement, so that the page records that provenance and
 * keeps the item preview-only (DRV-12).
 */
export function foreignHrefFor(
  item: Pick<DriveItem, "url" | "kind"> & { readonly announced?: boolean },
): string {
  return item.announced ? `${drivePage(item)}?${ANNOUNCED_QUERY}` : drivePage(item);
}

/**
 * Drive's page for a file that an app took for one of its documents, shown as the file it is. The
 * app doesn't know whether it was only announced, so it is marked as if it were.
 */
export function plainFileHref(url: string): string {
  return `${drivePage({ url, kind: "file" })}?as=file&${ANNOUNCED_QUERY}`;
}
