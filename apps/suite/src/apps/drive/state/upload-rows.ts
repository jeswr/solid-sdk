// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo, useRef } from "react";
import { type DriveItem, nameOf } from "../lib/client/client";
import { childUrl } from "../lib/operations/operations";
import { normalizeUploadName } from "../lib/upload";
import type { UploadTask } from "./uploads";

/** What an upload is putting into `folder`: the file, or the first folder on the way to it. */
function rowOf(folder: string, task: UploadTask): DriveItem | undefined {
  if (!task.folder.startsWith(folder)) return undefined;
  const modified = new Date();
  if (task.folder !== folder) {
    const [first] = task.folder.slice(folder.length).split("/");
    const url = `${folder}${first}/`;
    return { url, name: nameOf(url), kind: "folder", modified };
  }
  try {
    const url = childUrl(folder, normalizeUploadName(task.name));
    return { url, name: nameOf(url), kind: "file", size: task.size, modified };
  } catch {
    return undefined;
  }
}

/**
 * The rows a listing shows for files that are still being uploaded into it, by address. A server
 * lists a file from its first byte, so without this it would look finished, and open half-empty.
 * A row stays until the listing read after the upload replaces it.
 */
export function useUploadRows(
  tasks: readonly UploadTask[],
  folder: string | undefined,
  items: readonly DriveItem[] | undefined,
): ReadonlyMap<string, DriveItem> {
  /** The listing each upload was last seen running over. */
  const over = useRef(new Map<string, readonly DriveItem[] | undefined>());
  return useMemo(() => {
    const rows = new Map<string, DriveItem>();
    if (!folder) return rows;
    const listed = new Set(items?.map(({ url }) => url));
    for (const task of tasks) {
      const running = task.status === "queued" || task.status === "uploading";
      if (running) over.current.set(task.id, items);
      // The other file of that name is untouched; the new one has a name of its own once stored.
      else if (task.status !== "done" || over.current.get(task.id) !== items) continue;
      if (task.choice === "keep-both") continue;
      const row = rowOf(folder, task);
      // A folder can be opened while files are still going into it.
      if (row && (row.kind === "file" ? running || !listed.has(row.url) : !listed.has(row.url)))
        rows.set(row.url, row);
    }
    return rows;
  }, [tasks, folder, items]);
}
