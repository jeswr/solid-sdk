// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { Unzip, UnzipInflate } from "fflate";
import type { MailSource } from "../model";
import { MailFileError } from "./errors";

/** True for a ZIP archive by name or type (Google Takeout downloads are ZIP files). */
export function isZipFile(blob: Blob & { name?: string }): boolean {
  return (
    blob.name?.toLowerCase().endsWith(".zip") === true ||
    blob.type === "application/zip" ||
    blob.type === "application/x-zip-compressed"
  );
}

export interface TakeoutOptions {
  chunkSize?: number;
  /** Compressed bytes read so far, for a progress bar measured against the file size. */
  onRead?: (bytes: number) => void;
}

const NEWLINE = new Uint8Array([0x0a]);
/** Compressed bytes inflated at a time, which bounds the inflated output held at once. */
const INFLATE_SLICE = 4 * 1024;

/**
 * Streams every `.mbox` entry of a Takeout ZIP as one mailbox, without unzipping to disk.
 * Entries are inflated as the archive is read, so memory stays bounded by the chunk size and
 * the importer's per-message limit; other entries are skipped without inflating them. A newline
 * separates entries, so the next entry's `From ` line always starts a new message.
 */
export async function* takeoutChunks(
  blob: Blob,
  options: TakeoutOptions = {},
): AsyncGenerator<Uint8Array> {
  const chunkSize = options.chunkSize ?? 64 * 1024;
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new TypeError("Invalid chunk size");
  const ready: Uint8Array[] = [];
  let failure: unknown;
  let mailboxes = 0;
  const unzip = new Unzip((file) => {
    if (!/\.mbox$/i.test(file.name) || file.name.endsWith("/")) return;
    mailboxes++;
    let last = 0x0a;
    file.ondata = (error, chunk, final) => {
      if (error) {
        failure ??= error;
        return;
      }
      if (chunk.length > 0) {
        ready.push(chunk);
        last = chunk[chunk.length - 1] as number;
      }
      if (final && last !== 0x0a) ready.push(NEWLINE);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < blob.size || offset === 0; offset += chunkSize) {
    const end = Math.min(blob.size, offset + chunkSize);
    const bytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    // Inflation is synchronous, so the compressed bytes go in small slices and the output is
    // handed on after each: at deflate's ~1:1030 ratio a slice inflates to about 4 MB at most.
    for (let at = 0; at < bytes.length || at === 0; at += INFLATE_SLICE) {
      const next = Math.min(bytes.length, at + INFLATE_SLICE);
      try {
        unzip.push(bytes.subarray(at, next), end >= blob.size && next >= bytes.length);
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw new MailFileError("Couldn't read this ZIP file. Download it again.");
      while (ready.length > 0) yield ready.shift() as Uint8Array;
      if (next >= bytes.length) break;
    }
    options.onRead?.(end);
    if (end >= blob.size) break;
  }
  if (mailboxes === 0)
    throw new MailFileError(
      "This ZIP has no mailbox inside. Choose the Takeout export that includes Mail.",
    );
}

/**
 * Reads a mailbox file in chunks. A Takeout ZIP is read through {@link takeoutChunks}; the
 * caller's `onRead` then reports compressed bytes, so progress stays within the file size.
 */
export async function* fileChunks(
  blob: Blob & { name?: string },
  chunkSize = 64 * 1024,
  onRead?: (bytes: number) => void,
): AsyncGenerator<Uint8Array> {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new TypeError("Invalid chunk size");
  if (isZipFile(blob)) {
    yield* takeoutChunks(blob, { chunkSize, ...(onRead ? { onRead } : {}) });
    return;
  }
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const end = Math.min(blob.size, offset + chunkSize);
    yield new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    onRead?.(end);
  }
}

/** Whether this is a file mail can be imported from: a mailbox, a Takeout ZIP or a saved message. */
export function isMailFile(file: File): boolean {
  // Apple Mail exports a folder with the mailbox inside it, named only "mbox".
  return isZipFile(file) || /\.(?:mbox|mbx|eml)$|^mbox$/i.test(file.name);
}
/** The chosen files as the importer reads them. `onRead` tells how many of their bytes were read. */
export function mailSources(files: readonly File[], onRead: (bytes: number) => void): MailSource[] {
  const read = files.map(() => 0);
  return files.map((file, index) => ({
    name: file.name,
    kind: /\.eml$/i.test(file.name) ? "message" : "mailbox",
    chunks: fileChunks(file, 64 * 1024, (bytes) => {
      read[index] = bytes;
      onRead(read.reduce((sum, value) => sum + value, 0));
    }),
  }));
}
