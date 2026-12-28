// AUTHORED-BY Claude Opus 5.6
import type { Photo } from "@jeswr/solid-photos";
import { Zip, ZipPassThrough } from "fflate";
import { takenAt } from "./dates";

/** The most that one archive holds; beyond it, browsers and older ZIP programs fail. */
export const ARCHIVE_BYTES = 2 * 1024 ** 3;
export class TooLargeError extends Error {}

/** "a.jpg", "a (2).jpg": every file in a folder needs its own name. */
export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const safe = name.replace(/[\\/:*?"<>|]/g, "-");
    const dot = safe.lastIndexOf(".");
    const [stem, extension] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ""];
    let unique = safe;
    for (let copy = 2; used.has(unique.toLowerCase()); copy++)
      unique = `${stem} (${copy})${extension}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}
/**
 * One ZIP file of photos as they are, dated when they were taken. They are read one after another
 * and handed to the browser at once, so that no more than one is in memory. A photo that can't be
 * read is left out and counted; `progress` may throw to stop.
 */
export async function photoArchive<T extends Pick<Photo, "exif" | "created">>(
  items: readonly { readonly photo: T; readonly name: string }[],
  read: (photo: T) => Promise<Blob>,
  progress: (done: number) => void,
  limit = ARCHIVE_BYTES,
): Promise<{ archive: Blob; missing: number }> {
  const parts: Blob[] = [];
  // It reports an error only when a file is added after its end.
  const zip = new Zip((_error, chunk) => {
    parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
  });
  const names = uniqueNames(items.map(({ name }) => name));
  let missing = 0;
  let size = 0;
  for (const [index, { photo }] of items.entries()) {
    let blob: Blob | undefined;
    try {
      blob = await read(photo);
    } catch {
      missing += 1;
    }
    if (blob) {
      size += blob.size;
      if (size > limit) throw new TooLargeError();
      const entry = new ZipPassThrough(names[index] as string);
      const taken = new Date(takenAt(photo) ?? Date.now());
      // The only years that a ZIP file can hold.
      if (taken.getFullYear() >= 1980 && taken.getFullYear() < 2100) entry.mtime = taken;
      zip.add(entry);
      entry.push(new Uint8Array(await blob.arrayBuffer()), true);
    }
    progress(index + 1);
  }
  zip.end();
  return { archive: new Blob(parts, { type: "application/zip" }), missing };
}
