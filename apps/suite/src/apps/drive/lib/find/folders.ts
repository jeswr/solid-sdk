// AUTHORED-BY Claude Opus 5.6
/** Every folder that something can be moved into, for choosing one by typing its name. */
import { mapConcurrent } from "../../../../lib/parallel";
import type { DriveClient } from "../client/client";
import { isWorkbookLike } from "../client/workbook";
import { isHidden } from "../operations/operations";
import { fold, matchesWords, queryWords } from "./match";

/** Folders read for one search; the rest are still reached through the tree. */
export const MAX_FOLDERS = 600;
const AT_ONCE = 8;

export interface FolderPlace {
  readonly url: string;
  readonly name: string;
  /** The folders above it, from the top of Drive down. */
  readonly path: readonly string[];
}
export interface FolderList {
  readonly folders: readonly FolderPlace[];
  /** Folders that couldn't be read, or were too many. */
  readonly partial: boolean;
}

/** Walk the folders below `root`, level by level. `onFound` hears of each group as it is read. */
export async function listFolders(
  client: DriveClient,
  root: string,
  options: { signal: AbortSignal; onFound?: (folders: readonly FolderPlace[]) => void },
): Promise<FolderList> {
  const { signal } = options;
  const folders: FolderPlace[] = [];
  let partial = false;
  let next: FolderPlace[] = [{ url: root, name: "My Drive", path: [] }];
  while (next.length > 0) {
    const group = next.splice(0, AT_ONCE);
    const below = await mapConcurrent(
      group,
      async (folder) => {
        signal.throwIfAborted();
        const children = await client.list(folder.url, { signal }).catch(() => {
          partial = true;
          return [];
        });
        return children
          .filter((child) => child.kind === "folder" && !isWorkbookLike(child) && !isHidden(child))
          .map((child) => ({
            url: child.url,
            name: child.name,
            path: [...folder.path, folder.name],
          }));
      },
      AT_ONCE,
    );
    signal.throwIfAborted();
    for (const found of below.flat()) {
      if (folders.length >= MAX_FOLDERS) partial = true;
      else {
        folders.push(found);
        next.push(found);
      }
    }
    options.onFound?.([...folders]);
    if (folders.length >= MAX_FOLDERS) next = [];
  }
  return { folders, partial };
}

/** Folders whose name has every word: those that start with what was typed come first. */
export function matchFolders(folders: readonly FolderPlace[], query: string): FolderPlace[] {
  const words = queryWords(query);
  const start = fold(query.trim());
  const rank = (folder: FolderPlace) => (fold(folder.name).startsWith(start) ? 0 : 1);
  return folders
    .filter((folder) => matchesWords(folder.name, words))
    .sort(
      (a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.name.localeCompare(b.name),
    );
}
