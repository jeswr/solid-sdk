// AUTHORED-BY Claude Opus 5.6
import { Unzip, UnzipInflate } from "fflate";
import { MAX_KEEP_NOTE_BYTES } from "./types";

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

/**
 * The notes and pictures in a Takeout ZIP, as the files its Keep folder would give. The ZIP is
 * read piece by piece, and what other Google products put in it is passed over without being
 * unpacked. The folder's name depends on the account's language, so without one called Keep every
 * folder is looked through.
 */
export async function readKeepArchive(archive: Blob): Promise<{ path: string; file: File }[]> {
  const found: { path: string; file: File }[] = [];
  let failure: Error | null = null;
  const unzip = new Unzip((entry) => {
    const kind = extension(entry.name);
    const picture = PICTURES[kind];
    if (entry.name.endsWith("/") || !(picture || kind === "json")) return;
    const limit = picture ? MAX_PICTURE_BYTES : MAX_KEEP_NOTE_BYTES + 1;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    entry.ondata = (error, chunk, final) => {
      if (error) {
        failure = error;
        return;
      }
      // One byte over the limit is enough for the reader of the files to refuse it.
      if (size < limit) parts.push(new Uint8Array(chunk.subarray(0, limit - size)));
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
    for (let at = 0; at < bytes.length; at += SLICE)
      unzip.push(
        bytes.subarray(at, at + SLICE),
        offset + CHUNK >= archive.size && at + SLICE >= bytes.length,
      );
    if (failure) throw failure;
  }
  const keep = found.filter(({ path }) => /(?:^|\/)Keep\//.test(path));
  return keep.length ? keep : found;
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
