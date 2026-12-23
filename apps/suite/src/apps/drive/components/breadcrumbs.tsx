// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";
/** Folder breadcrumbs (04-drive §2.2): My Drive › … › current; "‹ Parent" on phones. Crumbs accept drops. */

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { type DragEvent, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { mayChange } from "../lib/documents/documents";
import { breadcrumbs } from "../lib/files/breadcrumbs";
import { DRIVE_ITEMS_TYPE, takeDragItems } from "../state/drag-items";
import { useDrive } from "../state/drive-context";
import { useDriveActions } from "../state/ui";

export function Breadcrumbs({ folder }: { folder: string }) {
  const { driveRoot, client, session } = useDrive();
  const actions = useDriveActions();
  const [over, setOver] = useState<string>();
  if (!driveRoot) return null;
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
    if (!mayChange(url, { storageUrl: session.storageUrl, driveRoot })) return {};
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
