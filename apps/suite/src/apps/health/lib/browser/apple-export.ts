// AUTHORED-BY Claude Opus 5.6
/** The text of an Apple Health export, from export.xml itself or from the ZIP the phone makes. */
import { pause } from "../pause";
import { textChunks } from "./chunks";

/** What to tell the person about a file that can't be read. */
export class ExportFileError extends Error {}

const DAMAGED = "Couldn't read this ZIP file. Export it from the Health app again.";
const NO_EXPORT =
  "This ZIP has no Apple Health export in it. Choose the export.zip that the Health app makes.";
const TOO_LARGE = "This ZIP is too large to read here. Unzip it and choose export.xml.";

/** The record at the end of a ZIP, and the longest comment that can follow it. */
const END_BYTES = 22;
const COMMENT_BYTES = 0xffff;
/** A ZIP lists what is in it at its end: some thousands of routes take well under a megabyte. */
const LARGEST_LIST = 32 * 1024 * 1024;
const ENTRY_BYTES = 46;
const HEADER_BYTES = 30;
/** What a size or place says when it needs more than 32 bits. */
const ELSEWHERE = 0xffffffff;

const viewOf = async (file: Blob, from: number, to: number) =>
  new DataView(await file.slice(from, to).arrayBuffer());

interface Entry {
  method: number;
  packed: number;
  size: number;
  at: number;
}
/** The export among the files in the ZIP. Its name is in the phone's language; it is the largest XML. */
function findExport(list: DataView): Entry | undefined {
  let found: Entry | undefined;
  for (let at = 0; at + ENTRY_BYTES <= list.byteLength; ) {
    if (list.getUint32(at, true) !== 0x02014b50) throw new ExportFileError(DAMAGED);
    const nameLength = list.getUint16(at + 28, true);
    const next =
      at + ENTRY_BYTES + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > list.byteLength) throw new ExportFileError(DAMAGED);
    const name = new TextDecoder().decode(
      new Uint8Array(list.buffer, list.byteOffset + at + ENTRY_BYTES, nameLength),
    );
    const size = list.getUint32(at + 24, true);
    // The other large one holds clinical documents, in another format.
    if (/\.xml$/i.test(name) && !/_cda\.xml$/i.test(name) && !(found && found.size >= size))
      found = {
        method: list.getUint16(at + 10, true),
        packed: list.getUint32(at + 20, true),
        size,
        at: list.getUint32(at + 42, true),
      };
    at = next;
  }
  return found;
}
type Bytes = ReadableStream<Uint8Array<ArrayBuffer>>;
/** Told how many of the export's bytes have been read, and how many there are, as the file has them. */
export type OnRead = (bytes: number, size: number) => void;
function counted(part: Blob, onRead: OnRead): Bytes {
  let read = 0;
  onRead(read, part.size);
  return part.stream().pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        read += chunk.byteLength;
        onRead(read, part.size);
        controller.enqueue(chunk);
      },
    }),
  );
}
/**
 * Unpacks only the export, as it is read, so neither the ZIP nor its routes are held in memory. The
 * routes aren't read, so they are no part of the size either.
 */
async function unpacked(zip: Blob, onRead: OnRead): Promise<Bytes> {
  const tail = await viewOf(zip, Math.max(0, zip.size - END_BYTES - COMMENT_BYTES), zip.size);
  let end = tail.byteLength - END_BYTES;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ExportFileError(DAMAGED);
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (start === ELSEWHERE || length > LARGEST_LIST) throw new ExportFileError(TOO_LARGE);
  const entry = findExport(await viewOf(zip, start, start + length));
  if (!entry) throw new ExportFileError(NO_EXPORT);
  if ([entry.packed, entry.size, entry.at].includes(ELSEWHERE))
    throw new ExportFileError(TOO_LARGE);
  const header = await viewOf(zip, entry.at, entry.at + HEADER_BYTES);
  if (header.byteLength < HEADER_BYTES || header.getUint32(0, true) !== 0x04034b50)
    throw new ExportFileError(DAMAGED);
  const from = entry.at + HEADER_BYTES + header.getUint16(26, true) + header.getUint16(28, true);
  if (entry.method !== 0 && entry.method !== 8) throw new ExportFileError(DAMAGED);
  const packed = counted(zip.slice(from, from + entry.packed), onRead);
  if (entry.method === 0) return packed;
  return packed.pipeThrough(new DecompressionStream("deflate-raw"));
}
/** Chunks read between two breaths of the page: about a megabyte. */
const AT_ONCE = 64;
export async function* exportChunks(file: File, onRead: OnRead = () => {}): AsyncGenerator<string> {
  const bytes = /\.zip$/i.test(file.name) ? await unpacked(file, onRead) : counted(file, onRead);
  let count = 0;
  for await (const chunk of textChunks(bytes)) {
    if (++count % AT_ONCE === 0) await pause();
    yield chunk;
  }
}
