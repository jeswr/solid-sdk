// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";
/** Folder breadcrumbs (04-drive §2.2): My Drive › … › current; "‹ Parent" on phones. Crumbs accept drops. */

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { type DragEvent, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { breadcrumbs } from "../lib/files/breadcrumbs";
import { DRIVE_ITEMS_TYPE, takeDragItems } from "../state/drag-items";
import { useDrive } from "../state/drive-context";
import { useDriveRules } from "../state/rules";
import { useDriveActions } from "../state/ui";

export function Breadcrumbs({ folder }: { folder: string }) {
  const { driveRoot, client, session } = useDrive();
  const actions = useDriveActions();
  const rules = useDriveRules();
  const [over, setOver] = useState<string>();
  // The listing can be there before My Drive is known. The trail keeps its room, or it would push
  // every row down under a pointer that is about to press one.
  if (!driveRoot)
    return (
      <div className="drv-crumbs drv-crumbs-wait" aria-hidden="true">
        <span className="drv-crumbs-back">{"\u00a0"}</span>
        <ol>
          <li>{"\u00a0"}</li>
        </ol>
      </div>
    );
  let crumbs: { label: string; url: string }[];
  try {
    crumbs = [{ label: "My Drive", url: driveRoot }, ...breadcrumbs(folder, driveRoot)];
  } catch {
    // Outside My Drive but in the same pod: the trail starts at everything in it.
    try {
      crumbs = [
        { label: "All files", url: session.storageUrl },
        ...breadcrumbs(folder, session.storageUrl),
      ];
    } catch {
      return null;
    }
  }
  const hrefOf = (url: string) => (url === driveRoot ? "/drive/my" : `/drive/f/${encodeRef(url)}`);
  const parent = crumbs[crumbs.length - 2];
  const dropProps = (url: string) => {
    if (!rules.canAddTo(url)) return {};
    return {
      onDragOver: (event: DragEvent) => {
        if (![...event.dataTransfer.types].includes(DRIVE_ITEMS_TYPE)) return;
        event.preventDefault();
        setOver(url);
      },
      onDragLeave: () => setOver(undefined),
      onDrop: async (event: DragEvent) => {
        event.preventDefault();
        setOver(undefined);
        const items = takeDragItems(client, event.dataTransfer.getData(DRIVE_ITEMS_TYPE));
        if (items.length) await actions.move(items, url);
      },
    };
  };
  return (
    <nav className="drv-crumbs" aria-label="Breadcrumb">
      {parent ? (
        <Link className="drv-crumbs-back" href={hrefOf(parent.url)}>
          <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" size={16} /> {parent.label}
        </Link>
      ) : null}
      <ol>
        {crumbs.map((crumb, index) => (
          <li key={crumb.url} data-drop={over === crumb.url || undefined} {...dropProps(crumb.url)}>
            {index === crumbs.length - 1 ? (
              <span aria-current="page">{crumb.label}</span>
            ) : (
              <>
                <Link href={hrefOf(crumb.url)}>{crumb.label}</Link>
                <span aria-hidden="true" className="drv-crumb-sep">
                  ›
                </span>
              </>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
