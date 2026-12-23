// AUTHORED-BY Claude Opus 5.6
/** What is inside a ZIP, read from its index without unpacking anything. */
import { unzipSync } from "fflate";

export interface ZipEntry {
  readonly path: string;
  readonly size: number;
}
export const ZIP_LIMIT = 50 * 1024 * 1024;
export const ZIP_SHOWN = 500;

/** An index entry takes at least this many bytes. */
const ENTRY_BYTES = 46;
const MAX_ENTRIES = 100_000;

/**
 * How many entries a ZIP says it has, from the record at its end. The reader below goes round
 * once for each, so the number is checked against the file's size before it starts.
 */
function claimedEntries(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at >= 0 && at + 4 <= bytes.length ? view.getUint32(at, true) : 0);
  for (let end = bytes.length - 22; end >= 0 && bytes.length - end <= 65_558; end -= 1) {
    if (u32(end) !== 0x6054b50) continue;
    // A very large ZIP keeps its count in a second record.
    const large = u32(end - 12);
    return u32(end - 20) === 0x7064b50 && u32(large) === 0x6064b50
      ? u32(large + 32)
      : view.getUint16(end + 8, true);
  }
  return 0;
}

export function zipEntries(bytes: Uint8Array): { entries: ZipEntry[]; total: number } {
  if (claimedEntries(bytes) > Math.min(MAX_ENTRIES, bytes.length / ENTRY_BYTES))
    throw new Error("This ZIP has too many entries to list");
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
