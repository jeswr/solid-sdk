// AUTHORED-BY Claude Opus 5.5
/**
 * Drive's trash over the storage's own TrashService (04-drive §5.3 last bullet, §6 `trash`):
 * when the storage advertises one, trashing is a server move through
 * `@jeswr/storage-client/trash` and no `.trash/` index is written. The server keeps the
 * original location (`rel="original"`) and its own retention, so Drive never purges by age.
 *
 * Every function returns the same `{ done, failed }` shape as the app-managed trash and
 * never throws mid-batch. Storage errors become {@link DriveError}s so the screens show the
 * same messages for both paths.
 */

import { StorageError } from "@jeswr/storage-client/errors";
import type { TrashClient } from "@jeswr/storage-client/trash";
import { DriveError, type DriveErrorKind, type DriveItem, nameOf } from "../client/client";
import type { BatchResult } from "./operations";
import type { TrashEntry } from "./trash-index";

const KINDS: Partial<Record<StorageError["code"], DriveErrorKind>> = {
  conflict: "conflict",
  "precondition-failed": "conflict",
  "not-found": "not-found",
  forbidden: "forbidden",
  unauthenticated: "unauthenticated",
};

/** A storage-client failure in Drive's terms; anything else is passed through unchanged. */
export function asDriveError(error: unknown, url: string): unknown {
  if (!(error instanceof StorageError)) return error;
  const kind = KINDS[error.code];
  if (!kind) return error;
  return new DriveError(kind, error.status ?? (kind === "conflict" ? 409 : 400), error.url || url);
}

function entryOf(
  url: string,
  original: string,
  trashedAt: Date,
  details: { contentType?: string | null; size?: number | null; trashedBy?: string },
): TrashEntry {
  return {
    url,
    original,
    trashedAt,
    name: nameOf(original),
    ...(details.contentType ? { contentType: details.contentType } : {}),
    ...(typeof details.size === "number" ? { size: details.size } : {}),
    ...(details.trashedBy ? { trashedBy: details.trashedBy } : {}),
  };
}

/** The server's trash, newest first. */
export async function listServerTrash(trash: TrashClient): Promise<TrashEntry[]> {
  const entries = await trash.listTrash();
  return entries
    .map((entry) => entryOf(entry.url, entry.original, entry.trashedAt, entry))
    .sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime());
}

/** Move items to the server's trash, one request each. */
export async function trashOnServer(
  trash: TrashClient,
  items: readonly DriveItem[],
  options: { webId?: string; now?: Date } = {},
): Promise<BatchResult<TrashEntry>> {
  const result: BatchResult<TrashEntry> = { done: [], failed: [] };
  for (const item of items) {
    try {
      const moved = await trash.trash(item.url);
      result.done.push(
        entryOf(moved.url, item.url, options.now ?? new Date(), {
          ...(item.contentType ? { contentType: item.contentType } : {}),
          ...(item.size !== undefined ? { size: item.size } : {}),
          ...(options.webId ? { trashedBy: options.webId } : {}),
        }),
      );
    } catch (error) {
      result.failed.push({ url: item.url, error: asDriveError(error, item.url) });
    }
  }
  return result;
}

/**
 * Restore entries to where the server says they came from. The server chooses the location
 * (the original URL on Solid, a new identifier on LWS); an occupied original is the server's
 * conflict, reported per item, because the TrashService has no restore-as-another-name.
 */
export async function restoreOnServer(
  trash: TrashClient,
  entries: readonly TrashEntry[],
): Promise<BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }>> {
  const result: BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }> = {
    done: [],
    failed: [],
  };
  for (const entry of entries) {
    try {
      const restored = await trash.restore(entry.url);
      result.done.push({ entry, url: restored.url, renamed: false });
    } catch (error) {
      result.failed.push({ url: entry.url, error: asDriveError(error, entry.url) });
    }
  }
  return result;
}

/** Delete entries from the server's trash for ever. */
export async function purgeOnServer(
  trash: TrashClient,
  entries: readonly TrashEntry[],
): Promise<BatchResult<TrashEntry>> {
  const result: BatchResult<TrashEntry> = { done: [], failed: [] };
  for (const entry of entries) {
    try {
      await trash.purge(entry.url);
      result.done.push(entry);
    } catch (error) {
      result.failed.push({ url: entry.url, error: asDriveError(error, entry.url) });
    }
  }
  return result;
}

/**
 * Split entries between the two trashes: app-managed entries live under Drive's own
 * `.trash/` folder, every other entry came from the server's listing. A storage that gained a
 * TrashService keeps showing (and restoring) what Drive trashed before it did.
 */
export function splitTrashEntries(
  entries: readonly TrashEntry[],
  appTrashFolder: string,
): { app: TrashEntry[]; server: TrashEntry[] } {
  const app: TrashEntry[] = [];
  const server: TrashEntry[] = [];
  for (const entry of entries) (entry.url.startsWith(appTrashFolder) ? app : server).push(entry);
  return { app, server };
}

/** One batch result from the two trashes' results. */
export function mergeBatches<T>(first: BatchResult<T>, second: BatchResult<T>): BatchResult<T> {
  const warnings = [...(first.warnings ?? []), ...(second.warnings ?? [])];
  return {
    done: [...first.done, ...second.done],
    failed: [...first.failed, ...second.failed],
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Server entries that can't be acted on because the service is no longer discovered. */
export function unavailable<T>(entries: readonly TrashEntry[]): BatchResult<T> {
  return {
    done: [],
    failed: entries.map(({ url }) => ({ url, error: new DriveError("failed", 503, url) })),
  };
}
