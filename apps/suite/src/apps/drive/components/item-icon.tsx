// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";
import { AppIcon, FileTypeIcon } from "@jeswr/suite-ui";
import type { ComponentProps } from "react";
import type { DriveItem } from "../lib/client/client";
import { resolveContentType } from "../lib/files/resolve-content-type";
import type { FolderColour } from "../lib/model/prefs";

/** An app's icon at list and menu sizes: the shared one starts at 32px, with a fixed glyph. */
export function SmallAppIcon({
  app,
  size,
}: {
  app: ComponentProps<typeof AppIcon>["app"];
  size: number;
}) {
  return (
    <span className="drv-app-icon" style={{ zoom: size / 32 }}>
      <AppIcon app={app} size={32} decorative />
    </span>
  );
}

/** `FileTypeIcon` for a Drive item; folders map to the folder glyph, in their chosen colour. */
export function ItemIcon({
  item,
  size,
  colour,
}: {
  item: Pick<DriveItem, "kind" | "name" | "contentType" | "workbook" | "app">;
  size: 16 | 20 | 24 | 32 | 40 | 48;
  /** The folder's colour token; ignored for files and workbooks. */
  colour?: FolderColour | undefined;
}) {
  if (item.app) return <SmallAppIcon app={item.app} size={size} />;
  const contentType = item.workbook
    ? "application/vnd.oasis.opendocument.spreadsheet"
    : item.kind === "folder"
      ? "inode/directory"
      : resolveContentType(item.name, item.contentType);
  return (
    <FileTypeIcon
      {...(contentType ? { contentType } : {})}
      name={item.name}
      size={size}
      decorative
      {...(colour && item.kind === "folder" && !item.workbook
        ? { className: `drv-colour-${colour}` }
        : {})}
    />
  );
}
