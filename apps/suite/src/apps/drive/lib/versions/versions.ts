// AUTHORED-BY Claude Opus 5.5
/**
 * Version history for Drive files (04-drive DRV-13). When the storage advertises
 * a versioning service, the server's mementos are listed and restored through
 * `@jeswr/storage-client/versions`. Otherwise Drive keeps its own copies: each
 * file in the user's Drive gets `<drive>/.versions/<id>/`, where `<id>` is the
 * first 128 bits of the SHA-256 of the file's URL, holding owner-only copies
 * and a PROV index (`version-index.ts`). Copies are thinned with the retention
 * plan in `../retention`. Restoring always keeps the current content as a new
 * version first, then overwrites the file only if it is unchanged (If-Match).
 */

import type { VersionsClient } from "@jeswr/storage-client/versions";
import { type DriveClient, DriveError } from "../client/client";
import { confirmationOptions } from "../client/commit";
import { planRetention, type RetentionLimits } from "../retention";
import {
  addVersionRecord,
  emptyVersionIndex,
  type FileVersion,
  removeVersionRecords,
  serializeVersionIndex,
  versionEntries,
  versionIndexFrom,
} from "./version-index";

export type { FileVersion } from "./version-index";

/** Where a file's history comes from; `undefined` when neither path applies. */
export interface VersionSource {
  readonly kind: "server" | "app";
  /** Newest first. */
  list(file: string): Promise<FileVersion[]>;
  /** Replace the file's content with the version's; the replaced content stays in history. */
  restore(file: string, version: string): Promise<void>;
}

export interface AppVersionOptions {
  /** Owner of the private history folder. */
  readonly webId?: string | undefined;
  readonly now?: () => number;
  readonly limits?: RetentionLimits;
}

export function versionsFolderOf(driveRoot: string): string {
  return `${driveRoot}.versions/`;
}

/** App-managed copies are kept for files in the user's own Drive, outside hidden folders. */
export function canKeepVersions(driveRoot: string, file: string): boolean {
  if (!file.startsWith(driveRoot) || file.endsWith("/")) return false;
  const path = file.slice(driveRoot.length);
  return path !== "" && !path.split("/").some((segment) => segment.startsWith("."));
}

export async function historyFolderOf(driveRoot: string, file: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(file));
  const id = [...new Uint8Array(digest).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${versionsFolderOf(driveRoot)}${id}/`;
}

async function folderFor(driveRoot: string, file: string): Promise<string> {
  if (!canKeepVersions(driveRoot, file)) throw new DriveError("not-found", 404, file);
  return historyFolderOf(driveRoot, file);
}

/** The app-managed copies of `file`, newest first; none when no history exists. */
export async function listAppVersions(
  client: DriveClient,
  driveRoot: string,
  file: string,
): Promise<FileVersion[]> {
  const folder = await folderFor(driveRoot, file);
  const current = await client.readRdf(`${folder}index.ttl`);
  return current ? versionEntries(versionIndexFrom(current.dataset), folder, file) : [];
}

/** Content captured from one GET of the live file. */
export interface CapturedContent {
  readonly body: Blob;
  readonly etag?: string;
  readonly contentType?: string;
  readonly verifyHeaders?: Parameters<typeof confirmationOptions>[0]["verifyHeaders"];
}

/**
 * Keep the file's current content as a new version, then thin the history.
 * Returns the new version. Copies removed by thinning are deleted after the
 * index no longer lists them; a failed delete leaves only an unlisted copy.
 */
export async function saveAppVersion(
  client: DriveClient,
  driveRoot: string,
  file: string,
  options: AppVersionOptions & { readonly captured?: CapturedContent } = {},
): Promise<FileVersion> {
  const folder = await folderFor(driveRoot, file);
  const now = options.now ?? Date.now;
  const captured = options.captured ?? (await client.readVersion(file));
  await client.prepareTrash(versionsFolderOf(driveRoot), {
    kind: "owner-only",
    webId: options.webId,
  });
  const createdAt = new Date(now());
  const url = `${folder}${createdAt.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const contentType = captured.contentType ?? "application/octet-stream";
  await client.write(
    url,
    captured.body,
    { contentType, ifNoneMatch: "*" },
    { kind: "owner-only", webId: options.webId },
  );
  const version: FileVersion = {
    url,
    createdAt,
    size: captured.body.size,
    contentType,
    ...(options.webId ? { author: options.webId } : {}),
  };
  let discarded: string[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      discarded = await updateIndex(client, folder, file, version, now(), options);
      break;
    } catch (error) {
      // Another writer changed the index: re-read and apply this change once more.
      if (attempt > 0 || !(error instanceof DriveError && error.kind === "conflict")) throw error;
    }
  }
  for (const old of discarded) await client.remove(old).catch(() => undefined);
  return version;
}

async function updateIndex(
  client: DriveClient,
  folder: string,
  file: string,
  version: FileVersion,
  now: number,
  options: AppVersionOptions,
): Promise<string[]> {
  const url = `${folder}index.ttl`;
  const current = await client.readRdf(url);
  const index = current ? versionIndexFrom(current.dataset) : emptyVersionIndex();
  const before = versionEntries(index, folder, file);
  addVersionRecord(index, file, { ...version, revisionOf: before[0]?.url });
  const discarded = thin([version, ...before], now, options.limits);
  removeVersionRecords(index, discarded);
  await client.write(
    url,
    await serializeVersionIndex(index),
    current?.etag
      ? { contentType: "text/turtle", ...confirmationOptions(current) }
      : { contentType: "text/turtle", ifNoneMatch: "*" },
    { kind: "owner-only", webId: options.webId },
  );
  return discarded;
}

/** Copies the retention plan drops; a plan the inputs cannot satisfy keeps everything. */
function thin(
  versions: readonly FileVersion[],
  now: number,
  limits: RetentionLimits | undefined,
): string[] {
  try {
    return planRetention(
      versions.map((entry) => ({
        id: entry.url,
        // Another device's clock may run ahead; treat its copies as made now.
        createdAt: Math.min(entry.createdAt.getTime(), now),
        sizeBytes: entry.size ?? 0,
        labelled: false,
      })),
      now,
      limits,
    ).delete;
  } catch {
    return [];
  }
}

/**
 * Restore an app-managed version: keep the current content as a new version,
 * then write the chosen copy over the file, conditional on the content kept.
 */
export async function restoreAppVersion(
  client: DriveClient,
  driveRoot: string,
  file: string,
  version: string,
  options: AppVersionOptions = {},
): Promise<void> {
  const chosen = (await listAppVersions(client, driveRoot, file)).find(
    (entry) => entry.url === version,
  );
  if (!chosen) throw new DriveError("not-found", 404, version);
  const live = await client.readVersion(file);
  if (!live.etag) throw new DriveError("missing-validator", 428, file);
  const copy = await client.readVersion(version);
  await saveAppVersion(client, driveRoot, file, { ...options, captured: live });
  await client.write(
    file,
    copy.body,
    {
      contentType: copy.contentType ?? "application/octet-stream",
      ...confirmationOptions(live),
    },
    { kind: "protect-ancestors" },
  );
}

export function appVersionSource(
  client: DriveClient,
  driveRoot: string,
  options: AppVersionOptions = {},
): VersionSource {
  return {
    kind: "app",
    list: (file) => listAppVersions(client, driveRoot, file),
    restore: (file, version) => restoreAppVersion(client, driveRoot, file, version, options),
  };
}

/** The storage's own version history (its versioning service). */
export function serverVersionSource(versions: VersionsClient): VersionSource {
  return {
    kind: "server",
    list: async (file) =>
      (await versions.versions(file))
        .map((entry) => ({ url: entry.url, createdAt: entry.at }))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    restore: async (file, version) => {
      await versions.restoreVersion(file, version);
    },
  };
}

/**
 * Pick the history for a file: the server's when it has a versioning service,
 * else Drive's own copies for files in the user's Drive, else none.
 */
export function versionSourceFor(
  file: { readonly url: string; readonly kind: "file" | "folder" },
  context: {
    readonly server?: VersionsClient | undefined;
    readonly client: DriveClient;
    readonly driveRoot: string | undefined;
    readonly options?: AppVersionOptions;
  },
): VersionSource | undefined {
  if (file.kind !== "file") return undefined;
  if (context.server) return serverVersionSource(context.server);
  if (context.driveRoot && canKeepVersions(context.driveRoot, file.url))
    return appVersionSource(context.client, context.driveRoot, context.options);
  return undefined;
}
