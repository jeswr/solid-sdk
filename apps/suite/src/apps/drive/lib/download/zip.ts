// AUTHORED-BY Claude Fable 5.2
/**
 * Bulk download (04-drive §4.12): walk the chosen items into a list of archive paths, then
 * read one file at a time into a streamed ZIP. Files are stored, not compressed, so a large
 * selection never blocks the page on deflate and each file is held only while it is added.
 */

import { Zip, ZipPassThrough } from "fflate";
import type { DriveClient, DriveItem } from "../client/client";
import { isHidden } from "../operations/operations";
import { normalizeUploadName, suffixedName } from "../upload";

/** Most files one archive may hold, counting every folder's contents. */
export const ZIP_MAX_FILES = 1_000;
/** Most bytes one archive may hold: it is assembled in memory before it is saved. */
export const ZIP_MAX_BYTES = 500 * 1024 * 1024;
/** Deepest folder nesting followed below a chosen folder. */
export const ZIP_MAX_DEPTH = 32;

const SLICE = 4 * 1024 * 1024;

export class ZipLimitError extends Error {
  constructor(readonly limit: "files" | "bytes" | "depth") {
    super(
      limit === "files"
        ? `A download can hold up to ${ZIP_MAX_FILES.toLocaleString("en")} files. Choose fewer items.`
        : limit === "bytes"
          ? "A download can hold up to 500 MB. Choose fewer items."
          : "These folders are nested too deeply to download together.",
    );
    this.name = "ZipLimitError";
  }
}

export interface ZipEntry {
  /** `undefined` for an empty folder, which is kept as a directory entry. */
  readonly url: string | undefined;
  /** Forward-slash path inside the archive; a directory entry ends in `/`. */
  readonly path: string;
  readonly size?: number | undefined;
  readonly modified?: Date | undefined;
}

export interface ZipLimits {
  readonly signal?: AbortSignal;
  readonly maxFiles?: number;
  readonly maxBytes?: number;
  readonly maxDepth?: number;
}

/**
 * One safe archive segment that no sibling already uses. Names differing only by case
 * collide too, because the archive is usually unpacked on a case-insensitive disk.
 */
export function uniqueZipName(name: string, kind: "file" | "folder", taken: Set<string>): string {
  let safe: string;
  try {
    safe = normalizeUploadName(name, kind);
  } catch {
    safe = kind;
  }
  let candidate = safe;
  for (let n = 1; taken.has(candidate.toLowerCase()); n += 1) {
    const suffix = ` (${n})`;
    candidate = kind === "file" ? suffixedName(safe, suffix) : `${safe.slice(0, 170)}${suffix}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** Every file under the chosen items, folders walked recursively, hidden names left out. */
export async function planZip(
  client: Pick<DriveClient, "list">,
  items: readonly Pick<DriveItem, "url" | "name" | "kind" | "size" | "modified">[],
  {
    signal,
    maxFiles = ZIP_MAX_FILES,
    maxBytes = ZIP_MAX_BYTES,
    maxDepth = ZIP_MAX_DEPTH,
  }: ZipLimits = {},
): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  let files = 0;
  let bytes = 0;
  const walk = async (
    level: readonly Pick<DriveItem, "url" | "name" | "kind" | "size" | "modified">[],
    prefix: string,
    depth: number,
  ) => {
    const taken = new Set<string>();
    for (const item of level) {
      signal?.throwIfAborted();
      const kind = item.kind;
      const path = `${prefix}${uniqueZipName(item.name, kind, taken)}`;
      if (kind === "file") {
        files += 1;
        bytes += item.size ?? 0;
        if (files > maxFiles) throw new ZipLimitError("files");
        if (bytes > maxBytes) throw new ZipLimitError("bytes");
        entries.push({ url: item.url, path, size: item.size, modified: item.modified });
        continue;
      }
      if (depth >= maxDepth) throw new ZipLimitError("depth");
      const children = (await client.list(item.url, signal ? { signal } : undefined)).filter(
        (child) => !isHidden(child),
      );
      if (children.length === 0) entries.push({ url: undefined, path: `${path}/` });
      else await walk(children, `${path}/`, depth + 1);
    }
  };
  await walk(items, "", 0);
  return entries;
}

export interface ZipProgress {
  /** Files finished, including any that could not be read. */
  readonly done: number;
  readonly total: number;
}

export interface ZipResult {
  readonly blob: Blob;
  /** Archive paths of files that could not be read and were left out. */
  readonly failed: readonly string[];
}

/**
 * Stream the planned files into one archive, one read at a time. A file that cannot be read
 * is left out and reported; an abort or an archive over `maxBytes` stops the whole build.
 */
export async function buildZip(
  client: Pick<DriveClient, "read">,
  entries: readonly ZipEntry[],
  {
    signal,
    maxBytes = ZIP_MAX_BYTES,
    onProgress,
  }: Pick<ZipLimits, "signal" | "maxBytes"> & { onProgress?: (progress: ZipProgress) => void } = {},
): Promise<ZipResult> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let failure: unknown;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const failed: string[] = [];
  const total = entries.filter((entry) => entry.url !== undefined).length;
  let done = 0;
  let bytes = 0;
  try {
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.url === undefined) {
        const folder = new ZipPassThrough(entry.path);
        zip.add(folder);
        folder.push(new Uint8Array(0), true);
        continue;
      }
      let blob: Blob | undefined;
      try {
        blob = await client.read(entry.url);
      } catch {
        failed.push(entry.path);
      }
      signal?.throwIfAborted();
      if (blob) {
        bytes += blob.size;
        if (bytes > maxBytes) throw new ZipLimitError("bytes");
        const file = new ZipPassThrough(entry.path);
        const year = entry.modified?.getFullYear();
        // The ZIP date field only spans 1980 to 2099.
        if (entry.modified && year !== undefined && year >= 1980 && year <= 2099)
          file.mtime = entry.modified;
        zip.add(file);
        for (let offset = 0; offset < blob.size; offset += SLICE) {
          const slice = new Uint8Array(await blob.slice(offset, offset + SLICE).arrayBuffer());
          signal?.throwIfAborted();
          file.push(slice, false);
        }
        file.push(new Uint8Array(0), true);
      }
      done += 1;
      onProgress?.({ done, total });
    }
    zip.end();
  } catch (error) {
    zip.terminate();
    throw error;
  }
  if (failure) throw failure;
  if (total > 0 && failed.length === total) throw new Error("None of the files could be read");
  return { blob: new Blob(chunks, { type: "application/zip" }), failed };
}

/** `Folder.zip` for one folder, else a general name. */
export function zipFileName(items: readonly Pick<DriveItem, "name" | "kind">[]): string {
  const [only] = items;
  if (items.length !== 1 || !only || only.kind !== "folder") return "Drive files.zip";
  const taken = new Set<string>();
  return `${uniqueZipName(only.name, "folder", taken)}.zip`;
}
