// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** The text of an Apple Health export, from export.xml itself or from the ZIP the phone makes. */
import { MAX_HEALTH_BODY_BYTES } from "../model/io";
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
  name: string;
  flags: number;
  method: number;
  packed: number;
  size: number;
  crc: number;
  at: number;
}
export interface RouteFile {
  /** The directory's estimate, used for the preview. Reading counts the actual bytes. */
  size: number;
  read(): Promise<string>;
}
export type AppleRoutes = ReadonlyMap<string, RouteFile>;
export interface AppleExport {
  /** Missing for a bare export.xml. The map is local to this one ZIP. */
  routes?: AppleRoutes;
  chunks(onRead?: OnRead): AsyncGenerator<string>;
}
function* entries(list: DataView): Generator<Entry> {
  const decoder = new TextDecoder();
  for (let at = 0; at < list.byteLength; ) {
    if (at + ENTRY_BYTES > list.byteLength || list.getUint32(at, true) !== 0x02014b50)
      throw new ExportFileError(DAMAGED);
    const nameLength = list.getUint16(at + 28, true);
    const next =
      at + ENTRY_BYTES + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > list.byteLength) throw new ExportFileError(DAMAGED);
    yield {
      name: decoder.decode(
        new Uint8Array(list.buffer, list.byteOffset + at + ENTRY_BYTES, nameLength),
      ),
      flags: list.getUint16(at + 8, true),
      method: list.getUint16(at + 10, true),
      packed: list.getUint32(at + 20, true),
      size: list.getUint32(at + 24, true),
      crc: list.getUint32(at + 16, true),
      at: list.getUint32(at + 42, true),
    };
    at = next;
  }
}
/** Match only a final workout-routes/<name>.gpx below ordinary folders. No path is resolved. */
function routeName(name: string): string | undefined {
  if (/[\\%?#:\p{Cc}\uFFFD]/u.test(name)) return;
  const pieces = name.split("/");
  if (pieces.some((part) => !part || part === ".." || part === ".")) return;
  const base = pieces.at(-1) as string;
  if (pieces.at(-2) !== "workout-routes" || !/^.+\.gpx$/i.test(base)) return;
  return `/workout-routes/${base}`;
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
/** Open only one entry. Check its local header against the directory before reading any data. */
async function openEntry(zip: Blob, start: number, entry: Entry, onRead: OnRead): Promise<Bytes> {
  if ([entry.packed, entry.size, entry.at].includes(ELSEWHERE))
    throw new ExportFileError(TOO_LARGE);
  const header = await viewOf(zip, entry.at, entry.at + HEADER_BYTES);
  if (
    header.byteLength < HEADER_BYTES ||
    header.getUint32(0, true) !== 0x04034b50 ||
    entry.flags & 1 ||
    (entry.method !== 0 && entry.method !== 8) ||
    header.getUint16(6, true) !== entry.flags ||
    header.getUint16(8, true) !== entry.method
  )
    throw new ExportFileError(DAMAGED);
  const nameAt = entry.at + HEADER_BYTES;
  const endName = nameAt + header.getUint16(26, true);
  const from = endName + header.getUint16(28, true);
  if (
    from + entry.packed > start ||
    new TextDecoder().decode(await zip.slice(nameAt, endName).arrayBuffer()) !== entry.name
  )
    throw new ExportFileError(DAMAGED);
  const packed = counted(zip.slice(from, from + entry.packed), onRead);
  return entry.method === 0 ? packed : packed.pipeThrough(new DecompressionStream("deflate-raw"));
}

// Raw DEFLATE has no checksum. The ZIP directory does.
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let word = index;
  for (let i = 0; i < 8; i++) word = (word >>> 1) ^ (word & 1 ? 0xedb88320 : 0);
  return word;
});
const routeLimit = "This route is too large to read here.";
async function readRoute(zip: Blob, start: number, entry: Entry): Promise<string> {
  if (entry.size > MAX_HEALTH_BODY_BYTES) throw new ExportFileError(routeLimit);
  const reader = (await openEntry(zip, start, entry, () => {})).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text: string[] = [];
  let size = 0;
  let crc = -1;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HEALTH_BODY_BYTES) throw new ExportFileError(routeLimit);
      for (const byte of value) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 255] as number);
      text.push(decoder.decode(value, { stream: true }));
    }
    if (size !== entry.size || ~crc >>> 0 !== entry.crc) throw new ExportFileError(DAMAGED);
    text.push(decoder.decode());
    return text.join("");
  } finally {
    await reader.cancel();
  }
}

/** List the directory once. Do not read any GPX until the person chooses to import routes. */
export async function openAppleExport(file: File): Promise<AppleExport> {
  if (!/\.zip$/i.test(file.name))
    return {
      chunks: async function* (onRead = () => {}) {
        yield* chunks(counted(file, onRead));
      },
    };
  const tail = await viewOf(file, Math.max(0, file.size - END_BYTES - COMMENT_BYTES), file.size);
  let end = tail.byteLength - END_BYTES;
  while (
    end >= 0 &&
    (tail.getUint32(end, true) !== 0x06054b50 ||
      end + END_BYTES + tail.getUint16(end + 20, true) !== tail.byteLength)
  )
    end--;
  if (end < 0) throw new ExportFileError(DAMAGED);
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (
    count === 0xffff ||
    start === ELSEWHERE ||
    length > LARGEST_LIST ||
    (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50)
  )
    throw new ExportFileError(TOO_LARGE);
  if (
    start + length > file.size - tail.byteLength + end ||
    tail.getUint32(end + 4, true) !== 0 ||
    tail.getUint16(end + 8, true) !== count
  )
    throw new ExportFileError(DAMAGED);

  let found: Entry | undefined;
  const routes = new Map<string, RouteFile>();
  const seen = new Set<string>();
  let total = 0;
  for (const entry of entries(await viewOf(file, start, start + length))) {
    if (++total > count) throw new ExportFileError(DAMAGED);
    // The export is localised. The other large XML holds clinical documents in another format.
    if (
      /\.xml$/i.test(entry.name) &&
      !/_cda\.xml$/i.test(entry.name) &&
      (!found || entry.size > found.size)
    )
      found = entry;
    const path = routeName(entry.name);
    if (!path) continue;
    // Never guess which track a reference meant when two names have the same suffix.
    if (seen.has(path)) routes.delete(path);
    else {
      routes.set(path, { size: entry.size, read: () => readRoute(file, start, entry) });
      seen.add(path);
    }
  }
  if (total !== count) throw new ExportFileError(DAMAGED);
  if (!found) throw new ExportFileError(NO_EXPORT);
  const xml = found;
  return {
    routes,
    chunks: async function* (onRead = () => {}) {
      yield* chunks(await openEntry(file, start, xml, onRead));
    },
  };
}
/** Chunks read between two breaths of the page: about a megabyte. */
const AT_ONCE = 64;
export async function* exportChunks(file: File, onRead?: OnRead): AsyncGenerator<string> {
  yield* (await openAppleExport(file)).chunks(onRead);
}
async function* chunks(bytes: Bytes): AsyncGenerator<string> {
  let count = 0;
  for await (const chunk of textChunks(bytes)) {
    if (++count % AT_ONCE === 0) await pause();
    yield chunk;
  }
}
