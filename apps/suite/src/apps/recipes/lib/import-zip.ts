// AUTHORED-BY Claude Opus 5.6
/**
 * The files inside a ZIP or gzip file that another recipe app wrote, read one at a time from the
 * disk, so that a collection of any size needs the memory of one recipe.
 *
 * Nothing the file says about itself is trusted: the index has a limited length, and a file is
 * unpacked in small steps and refused once it passes the limit its reader set.
 */
import { Gunzip, Inflate } from "fflate";

export const MAX_ENTRIES = 20_000;
/** How much packed data is unpacked at a time: at most about a thousand times its size. */
const STEP = 16 * 1024;
const MAX_INDEX_BYTES = 8 * 1024 * 1024;

/** A file that can't be read, with a reason in words for the person who chose it. */
export class ImportError extends Error {
  override name = "ImportError";
}
const DAMAGED = "It may be damaged. Export it again and try that.";
const damaged = () => new ImportError(DAMAGED);

export interface ZipEntry {
  name: string;
  offset: number;
  packed: number;
  method: number;
  encrypted: boolean;
}

const bytesOf = async (part: Blob) => new Uint8Array(await part.arrayBuffer());
const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** What a file is, by its first bytes: names and types that browsers give are often wrong. */
export async function packedAs(file: Blob): Promise<"zip" | "gzip" | undefined> {
  const [a, b] = await bytesOf(file.slice(0, 2));
  if (a === 0x50 && b === 0x4b) return "zip";
  return a === 0x1f && b === 0x8b ? "gzip" : undefined;
}

/** The files in a ZIP, in its order, without folders and the hidden ones that systems add. */
export async function listZip(file: Blob): Promise<ZipEntry[]> {
  // The index is named at the end, before a comment of at most 64 KB.
  const tail = await bytesOf(file.slice(Math.max(0, file.size - 65_557)));
  const view = viewOf(tail);
  let end = tail.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw damaged();
  const count = view.getUint16(end + 10, true);
  const length = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  if (count > MAX_ENTRIES || length > MAX_INDEX_BYTES)
    throw new ImportError("It holds too many files. Export your recipes in smaller groups.");
  const index = await bytesOf(file.slice(start, start + length));
  const rows = viewOf(index);
  const entries: ZipEntry[] = [];
  try {
    for (let at = 0, read = 0; read < count; read++) {
      if (rows.getUint32(at, true) !== 0x02014b50) throw damaged();
      const nameLength = rows.getUint16(at + 28, true);
      const name = new TextDecoder()
        .decode(index.subarray(at + 46, at + 46 + nameLength))
        .replaceAll("\\", "/");
      if (!/(?:^|\/)(?:\.|__MACOSX\/)|\/$/.test(name))
        entries.push({
          name,
          encrypted: (rows.getUint16(at + 8, true) & 1) === 1,
          method: rows.getUint16(at + 10, true),
          packed: rows.getUint32(at + 20, true),
          offset: rows.getUint32(at + 42, true),
        });
      at += 46 + nameLength + rows.getUint16(at + 30, true) + rows.getUint16(at + 32, true);
    }
  } catch {
    // Reading past the end throws a RangeError.
    throw damaged();
  }
  return entries;
}

const tooLarge = () => new ImportError("It is too large.");
type Unpacker = new (take: (chunk: Uint8Array) => void) => Pick<Inflate, "push">;
/** Hears how much is unpacked, as it happens, and can throw to stop it. */
export type Spend = (bytes: number) => void;
async function unpack(source: Blob, limit: number, spend: Spend, Method: Unpacker): Promise<Blob> {
  if (source.size > limit) throw tooLarge();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const unpacker = new Method((chunk) => {
    length += chunk.length;
    spend(chunk.length);
    if (length > limit) throw tooLarge();
    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const packed = await bytesOf(source);
  try {
    for (let at = 0; at < packed.length; at += STEP)
      unpacker.push(packed.subarray(at, at + STEP), at + STEP >= packed.length);
  } catch (error) {
    throw error instanceof ImportError ? error : damaged();
  }
  return new Blob(chunks);
}

/** One file of a ZIP, of at most `limit` bytes. */
export async function readEntry(
  file: Blob,
  entry: ZipEntry,
  limit: number,
  spend: Spend = () => {},
): Promise<Blob> {
  if (entry.encrypted) throw new ImportError("It is protected with a password.");
  const header = await bytesOf(file.slice(entry.offset, entry.offset + 30));
  if (header.length < 30) throw damaged();
  const view = viewOf(header);
  const start = entry.offset + 30 + view.getUint16(26, true) + view.getUint16(28, true);
  const source = file.slice(start, start + entry.packed);
  if (entry.method === 0) {
    if (source.size > limit) throw tooLarge();
    spend(source.size);
    return source;
  }
  if (entry.method !== 8) throw damaged();
  return unpack(source, limit, spend, Inflate);
}
/** What a gzip file holds, of at most `limit` bytes. */
export const gunzip = (file: Blob, limit: number, spend: Spend = () => {}): Promise<Blob> =>
  unpack(file, limit, spend, Gunzip);
