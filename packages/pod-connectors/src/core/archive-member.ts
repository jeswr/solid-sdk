// AUTHORED-BY Claude Opus 5.6
/**
 * One file inside a ZIP, presented as an {@link ImportFile}, so that an adapter that reads a
 * single export file (Netflix, Apple Health, Telegram, …) can be given the archive a service
 * actually sends. Built on the shared bounded ZIP reader: the entry is inflated as it is read,
 * with backpressure, and its size, CRC and DEFLATE boundary are checked before the stream ends.
 * An entry that fails a check fails the read, so a damaged file is never imported in part
 * without an error.
 */
import {
  type InflationBudget,
  MAX_ENTRY_BYTES,
  readZipEntry,
  type ZipEntry,
  zipDirectory,
} from "../google-takeout/zip-reader.js";
import type { ImportFile } from "./file-import.js";
import { fileText } from "./file-stream.js";

/** The last path segment of an archive entry or file name. */
export const baseName = (name: string): string => name.slice(name.lastIndexOf("/") + 1);

/** Read at most `limit` leading bytes, then release the source. */
export async function leadingBytes(file: ImportFile, limit: number): Promise<Uint8Array> {
  const stream = file.slice ? file.slice(0, Math.min(limit, file.size)).stream() : file.stream?.();
  if (!stream) return new TextEncoder().encode((await file.text()).slice(0, limit)).slice(0, limit);
  const bytes = new Uint8Array(limit);
  let length = 0;
  const reader = stream.getReader();
  try {
    while (length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, limit - length);
      bytes.set(part, length);
      length += part.length;
    }
    await reader.cancel();
  } finally {
    reader.releaseLock();
  }
  return bytes.slice(0, length);
}

/** Whether these leading bytes open a ZIP archive (including one with no entries). */
export function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6))
  );
}

/** An archive's files: no folders, and none of the resource forks macOS adds when zipping. */
export async function archiveFiles(file: ImportFile): Promise<ZipEntry[]> {
  return (await zipDirectory(file)).filter(
    ({ name }) =>
      !name.endsWith("/") && !name.startsWith("__MACOSX/") && !baseName(name).startsWith("._"),
  );
}

class PrefixRead extends Error {}

/**
 * The first `limit` bytes of an archive file, inflating no more than one small piece beyond
 * them. This is a look at the contents, not a validation: only a whole read checks the CRC.
 */
export async function leadingEntryBytes(
  file: ImportFile,
  entry: ZipEntry,
  limit: number,
  inflationBudget: InflationBudget,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    await readZipEntry(
      file,
      entry,
      {
        async push(chunk) {
          const part = chunk.subarray(0, limit - length);
          bytes.set(part, length);
          length += part.length;
          if (length === limit) throw new PrefixRead();
        },
      },
      { inflationBudget },
      undefined,
      1024,
    );
  } catch (error) {
    if (!(error instanceof PrefixRead)) throw error;
  }
  return bytes.slice(0, length);
}

/** Present a validated archive entry as a file. `maxBytes` bounds its inflated size. */
export function entryFile(
  file: ImportFile,
  entry: ZipEntry,
  maxBytes = MAX_ENTRY_BYTES,
): ImportFile {
  if (entry.invalid) throw new Error("That file inside the ZIP is damaged or protected.");
  const opened: ImportFile = {
    name: baseName(entry.name),
    size: entry.size,
    type: "",
    async text() {
      let text = "";
      for await (const chunk of fileText(opened, maxBytes)) text += chunk;
      return text;
    },
    stream() {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      readZipEntry(
        file,
        entry,
        {
          async push(bytes, final) {
            if (final) await writer.close();
            else if (bytes.length) await writer.write(bytes.slice());
          },
        },
        {},
        maxBytes,
      ).catch((error: unknown) =>
        // Already torn down when the reader cancelled; otherwise this fails the read.
        writer.abort(error).catch(() => {}),
      );
      return readable;
    },
  };
  return opened;
}

/** Open one named file of an archive (see {@link entryFile}). */
export async function openArchiveMember(
  file: ImportFile,
  name: string,
  maxBytes?: number,
): Promise<ImportFile> {
  const entry = (await archiveFiles(file)).find((candidate) => candidate.name === name);
  if (!entry) throw new Error("That file is no longer in the ZIP.");
  return entryFile(file, entry, maxBytes);
}
