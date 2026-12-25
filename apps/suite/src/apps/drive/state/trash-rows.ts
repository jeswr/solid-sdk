// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import { mapConcurrent } from "@/lib/parallel";
import type { DriveClient } from "../lib/client/client";
import { type TrashRow, trashedTitle, trashRows, untitled } from "../lib/documents/trashed";
import type { TrashEntry } from "../lib/operations/trash-index";

/** Trash as a person sees it: one row for each document, under its title once that is read. */
export function useTrashRows(
  client: DriveClient,
  entries: readonly TrashEntry[] | undefined,
): readonly TrashRow[] | undefined {
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const rows = useMemo(
    () => entries && trashRows(entries, client.storageUrl),
    [entries, client.storageUrl],
  );
  useEffect(() => {
    const wanted = rows?.filter((row) => untitled(row)) ?? [];
    if (wanted.length === 0) return;
    let live = true;
    void mapConcurrent(wanted, async (row) => {
      if (!live) return [];
      // One that can't be read keeps its file's name.
      const title = await trashedTitle(client, row).catch(() => undefined);
      return title ? [[row.url, title] as const] : [];
    }).then((found) => {
      if (live) setTitles(new Map(found.flat()));
    });
    return () => {
      live = false;
    };
  }, [client, rows]);
  return useMemo(
    () => rows?.map((row) => ({ ...row, name: titles.get(row.url) ?? row.name })),
    [rows, titles],
  );
}
