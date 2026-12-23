// AUTHORED-BY Claude Opus 5.6
"use client";
/** A file's picture, or its type icon while there is none. */
import { type CSSProperties, type ReactNode, useRef } from "react";
import type { DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { resolveContentType } from "../lib/files/resolve-content-type";
import type { FolderColour } from "../lib/model/prefs";
import { useDrive } from "../state/drive-context";
import { useThumbnail } from "../state/thumbnails";
import { ItemIcon } from "./item-icon";

/** The kind of file, for its card's tint and the mark in the corner of a film or song. */
function family(item: DriveItem): string {
  if (item.workbook) return "sheet";
  const type = resolveContentType(item.name, item.contentType) ?? "";
  if (type === "application/pdf") return "pdf";
  if (type === "text/csv" || type.includes("spreadsheet")) return "sheet";
  return type.split("/")[0] || "other";
}

export function Thumbnail({
  item,
  place,
  scoped = false,
  colour,
  icon,
}: {
  item: DriveItem & { readonly announced?: boolean };
  place: "row" | "card";
  /** The listing reads another person's folder with a client made for that folder. */
  scoped?: boolean;
  colour?: FolderColour | undefined;
  /** What to show instead of the file type icon. */
  icon?: ReactNode;
}) {
  const { client, session } = useDrive();
  const element = useRef<HTMLSpanElement>(null);
  const drawn = useThumbnail(
    client,
    item,
    place,
    element,
    // An announced item is asked for only when someone opens it.
    !item.announced && (scoped || isOwnStorage(item.url, session.storageUrl)),
  );
  const view =
    place === "card" && item.app && item.excerpt
      ? ({ kind: "text", text: item.excerpt } as const)
      : drawn;
  return (
    <span
      ref={element}
      className={place === "row" ? "drv-row-thumb" : "drv-card-thumb"}
      data-family={family(item)}
      data-thumbnail={view?.kind}
      aria-hidden="true"
    >
      {view?.kind === "image" ? (
        // biome-ignore lint/performance/noImgElement: blob URLs bypass the Next image loader
        <img src={view.url} alt="" draggable={false} />
      ) : view?.kind === "text" ? (
        <span className="drv-thumb-text">{view.text}</span>
      ) : view?.kind === "table" ? (
        <span
          className="drv-thumb-table"
          style={{ "--drv-columns": view.rows[0]?.length ?? 1 } as CSSProperties}
        >
          {view.rows.flatMap((row, r) =>
            // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
            row.map((cell, c) => <span key={`${r}:${c}`}>{cell}</span>),
          )}
        </span>
      ) : (
        (icon ?? (
          <ItemIcon
            item={item}
            size={place === "row" || item.kind === "folder" ? 24 : 48}
            colour={colour}
          />
        ))
      )}
    </span>
  );
}
