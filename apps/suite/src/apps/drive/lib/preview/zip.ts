// AUTHORED-BY Claude Opus 5.6
/** What is inside a ZIP, read from its index without unpacking anything. */
import { unzipSync } from "fflate";

export interface ZipEntry {
  readonly path: string;
  readonly size: number;
}
export const ZIP_LIMIT = 50 * 1024 * 1024;
export const ZIP_SHOWN = 500;

export function zipEntries(bytes: Uint8Array): { entries: ZipEntry[]; total: number } {
  const entries: ZipEntry[] = [];
  let total = 0;
  unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      // Folders and the Mac's hidden copies are not files a person put there.
      if (!name.endsWith("/") && !name.startsWith("__MACOSX/")) {
        total += 1;
        if (entries.length < ZIP_SHOWN) entries.push({ path: name, size: originalSize });
      }
      return false;
    },
  });
  return { entries: entries.sort((a, b) => a.path.localeCompare(b.path)), total };
}
