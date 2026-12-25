// AUTHORED-BY Claude Opus 5.6
import { Unzip, UnzipInflate } from "fflate";
import { KeepImportError, MAX_KEEP_NOTE_BYTES } from "./types";

const PICTURES: Readonly<Record<string, string>> = {
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
/** A picture larger than this can't go into a note anyway. */
const MAX_PICTURE_BYTES = 32 * 1024 * 1024;
const CHUNK = 256 * 1024;
/** Compressed bytes unpacked at a time, which bounds what one step can grow to. */
const SLICE = 4 * 1024;

export const isKeepArchive = (file: { name: string; type?: string }): boolean =>
  /\.zip$/i.test(file.name) || /^application\/(?:x-)?zip/.test(file.type ?? "");

const extension = (path: string) => path.slice(path.lastIndexOf(".") + 1).toLowerCase();

/** The most that is unpacked from what a person chose at once, all of which a tab has to hold. */
export const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
/** What may still be unpacked; shared by the ZIPs that are chosen together. */
export interface ArchiveRoom {
  bytes: number;
}
type Unpacked = { path: string; file: File };

/** Unpack the entries `wanted` picks, and pass over the others without unpacking them. */
async function unpack(
  archive: Blob,
  wanted: (path: string, picture: boolean) => boolean,
  room: ArchiveRoom,
): Promise<Unpacked[]> {
  const found: Unpacked[] = [];
  let failure: Error | null = null;
  const unzip = new Unzip((entry) => {
    const kind = extension(entry.name);
    const picture = PICTURES[kind];
    if (entry.name.endsWith("/") || !(picture || kind === "json")) return;
    if (!wanted(entry.name, !!picture)) return;
    const limit = picture ? MAX_PICTURE_BYTES : MAX_KEEP_NOTE_BYTES + 1;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    entry.ondata = (error, chunk, final) => {
      if (error) {
        failure = error;
        return;
      }
      // One byte over the limit is enough for the reader of the files to refuse it.
      const part = chunk.subarray(0, Math.max(0, limit - size));
      room.bytes -= part.length;
      if (room.bytes < 0) {
        failure ??= new KeepImportError("BATCH_TOO_LARGE");
        return;
      }
      parts.push(new Uint8Array(part));
      size += chunk.length;
      if (!final) return;
      const name = entry.name.slice(entry.name.lastIndexOf("/") + 1);
      found.push({
        path: entry.name,
        file: new File(parts, name, { type: picture ?? "application/json" }),
      });
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < archive.size; offset += CHUNK) {
    const bytes = new Uint8Array(await archive.slice(offset, offset + CHUNK).arrayBuffer());
    for (let at = 0; at < bytes.length; at += SLICE) {
      unzip.push(
        bytes.subarray(at, at + SLICE),
        offset + CHUNK >= archive.size && at + SLICE >= bytes.length,
      );
      if (failure) throw failure;
    }
  }
  return found;
}

const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
/** What every note of Keep's has, and the JSON of other Google products has not. */
const KEEP_NOTE = /"(?:textContent|listContent|isTrashed|isArchived)"/;

/**
 * The notes and pictures in a Takeout ZIP, as the files its Keep folder would give. The ZIP is
 * read piece by piece, and what other Google products put in it is never unpacked: a Takeout can
 * hold every photo a person has. The folder's name depends on the account's language, so without
 * one called Keep the folders are looked for that have notes in them. Throws a `KeepImportError`
 * (`BATCH_TOO_LARGE`) when there is more than a tab can hold.
 */
export async function readKeepArchive(
  archive: Blob,
  room: ArchiveRoom = { bytes: MAX_ARCHIVE_BYTES },
): Promise<Unpacked[]> {
  const keep = await unpack(archive, (path) => /(?:^|\/)Keep\//.test(path), room);
  if (keep.length) return keep;
  const found = await unpack(archive, (_path, picture) => !picture, room);
  const folders = new Set<string>();
  for (const { path, file } of found)
    if (KEEP_NOTE.test(await file.text())) folders.add(folder(path));
  if (!folders.size) return found;
  const inFolders = ({ path }: { path: string }) => folders.has(folder(path));
  const pictures = await unpack(archive, (path, picture) => picture && inFolders({ path }), room);
  return [...found.filter(inFolders), ...pictures];
}

/**
 * The picture a note names. Takeout often writes `.jpeg` in the note and saves `.jpg` beside it,
 * so the same name with another ending is the same picture.
 */
export function findKeepPicture(media: ReadonlyMap<string, File>, path: string): File | undefined {
  const exact = media.get(path);
  if (exact) return exact;
  const stem = path.slice(0, path.lastIndexOf(".") + 1);
  if (!stem) return undefined;
  for (const ending of Object.keys(PICTURES)) {
    const file = media.get(`${stem}${ending}`);
    if (file) return file;
  }
  return undefined;
}
