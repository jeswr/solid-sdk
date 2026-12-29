// AUTHORED-BY Claude Opus 5.5
/**
 * Keep app-managed history attached to its file (04-drive DRV-13). History is
 * keyed by the file's URL, so every operation that changes a file's URL or
 * deletes it must carry the history along or remove it:
 *
 * - move, rename, restore from Trash: the history moves to the new URL;
 * - move to Trash: the history moves to the trashed copy's URL, so a new file
 *   created at the old URL starts with no history;
 * - delete forever: the history is deleted.
 *
 * The design is fail-safe: whatever happens while moving, the old history
 * folder is deleted afterwards (its index first, so a half-deleted folder is
 * never listed). A failure loses history; it never leaves it for a later file.
 */

import { type DriveClient, isMissingItem, nameOf } from "../client/client";
import { confirmationOptions } from "../client/commit";
import {
  addVersionRecord,
  emptyVersionIndex,
  serializeVersionIndex,
  versionEntries,
  versionIndexFrom,
} from "./version-index";
import { historyFolderOf, versionsFolderOf } from "./versions";

export interface HistoryLifecycleOptions {
  /** Owner of the private history folder. */
  readonly webId?: string | undefined;
}

/**
 * History folders of `url` (a file) or of every file under `url` (a folder),
 * as a map from file URL to its history folder. A folder's files are found
 * from each history index's `prov:specializationOf`; an index whose file does
 * not hash to its own folder is ignored.
 */
export async function historiesUnder(
  client: DriveClient,
  driveRoot: string,
  url: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!url.endsWith("/")) {
    const folder = await historyFolderOf(driveRoot, url);
    if (await client.readRdf(`${folder}index.ttl`)) out.set(url, folder);
    return out;
  }
  let children: Awaited<ReturnType<DriveClient["list"]>>;
  try {
    children = await client.list(versionsFolderOf(driveRoot));
  } catch (error) {
    if (isMissingItem(error)) return out;
    throw error;
  }
  for (const child of children) {
    if (child.kind !== "folder") continue;
    const current = await client.readRdf(`${child.url}index.ttl`);
    if (!current) continue;
    for (const record of versionIndexFrom(current.dataset).records) {
      let file: string | undefined;
      try {
        file = record.field("specializationOf");
      } catch {
        continue;
      }
      if (file?.startsWith(url) && (await historyFolderOf(driveRoot, file)) === child.url)
        out.set(file, child.url);
    }
  }
  return out;
}

/** Delete one history folder: the index first, so the copies are never listed again. */
async function purgeFolder(client: DriveClient, folder: string): Promise<void> {
  for (const [target, options] of [
    [`${folder}index.ttl`, {}],
    [folder, { recursive: true }],
  ] as const) {
    try {
      await client.remove(target, options);
    } catch (error) {
      if (!isMissingItem(error)) throw error;
    }
  }
}

/** Delete the history of `url` (a file, or every file under a folder). */
export async function purgeHistory(
  client: DriveClient,
  driveRoot: string,
  url: string,
): Promise<void> {
  for (const folder of new Set((await historiesUnder(client, driveRoot, url)).values()))
    await purgeFolder(client, folder);
}

/** Copy one file's history to `to`'s history folder, keeping the revision chain. */
async function copyHistory(
  client: DriveClient,
  driveRoot: string,
  file: string,
  folder: string,
  to: string,
  options: HistoryLifecycleOptions,
): Promise<void> {
  const current = await client.readRdf(`${folder}index.ttl`);
  if (!current) return;
  // Oldest first, so each copy's predecessor is already mapped.
  const entries = versionEntries(versionIndexFrom(current.dataset), folder, file).reverse();
  if (entries.length === 0) return;
  const target = await historyFolderOf(driveRoot, to);
  const policy = { kind: "owner-only", webId: options.webId } as const;
  await client.prepareTrash(versionsFolderOf(driveRoot), policy);
  const existing = await client.readRdf(`${target}index.ttl`);
  const index = existing ? versionIndexFrom(existing.dataset) : emptyVersionIndex();
  const moved = new Map<string, string>();
  for (const entry of entries) {
    let copy: Awaited<ReturnType<DriveClient["readVersion"]>>;
    try {
      copy = await client.readVersion(entry.url);
    } catch (error) {
      // A copy thinned by another writer is simply no longer part of the history.
      if (isMissingItem(error)) continue;
      throw error;
    }
    const url = `${target}${nameOf(entry.url)}`;
    const contentType = entry.contentType ?? copy.contentType ?? "application/octet-stream";
    await client.write(url, copy.body, { contentType, ifNoneMatch: "*" }, policy);
    moved.set(entry.url, url);
    addVersionRecord(index, to, {
      ...entry,
      url,
      contentType,
      revisionOf: entry.revisionOf === undefined ? undefined : moved.get(entry.revisionOf),
    });
  }
  await client.write(
    `${target}index.ttl`,
    await serializeVersionIndex(index),
    existing?.etag
      ? { contentType: "text/turtle", ...confirmationOptions(existing) }
      : { contentType: "text/turtle", ifNoneMatch: "*" },
    policy,
  );
}

/**
 * Move the history of `from` (a file, or every file under a folder) to `to`.
 * The old history folders are always deleted afterwards; the returned errors
 * say which histories could not be moved (and so were lost).
 */
export async function moveHistory(
  client: DriveClient,
  driveRoot: string,
  from: string,
  to: string,
  options: HistoryLifecycleOptions = {},
): Promise<unknown[]> {
  if (from === to) return [];
  const errors: unknown[] = [];
  for (const [file, folder] of await historiesUnder(client, driveRoot, from)) {
    try {
      await copyHistory(
        client,
        driveRoot,
        file,
        folder,
        `${to}${file.slice(from.length)}`,
        options,
      );
    } catch (error) {
      errors.push(error);
    }
    try {
      await purgeFolder(client, folder);
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}
