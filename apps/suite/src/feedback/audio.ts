// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import { MAX_AUDIO_BYTES } from "./receipts";
import { FeedbackError } from "./security";
export interface AudioFile {
  bytes: Uint8Array;
  ext: "webm" | "ogg" | "m4a";
  type: string;
}
const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** Reads an EBML variable-length integer; `unknown` marks the all-ones "size unknown" value. */
function vint(bytes: Uint8Array, at: number, keepMarker = false) {
  const first = bytes[at];
  if (first === undefined || first === 0) return undefined;
  const length = Math.clz32(first) - 23;
  if (at + length > bytes.length) return undefined;
  let value = keepMarker ? first : first & (0xff >> length);
  let unknown = value === 0xff >> length;
  for (let i = 1; i < length; i += 1) {
    const byte = bytes[at + i] as number;
    value = value * 256 + byte;
    unknown &&= byte === 0xff;
  }
  return { value, length, unknown: !keepMarker && unknown };
}

/** An EBML header whose DocType is `webm`, followed by the start of a Segment. */
function webmHeader(bytes: Uint8Array) {
  const size = vint(bytes, 4);
  if (!size || size.unknown) return false;
  const end = 4 + size.length + size.value;
  let at = 4 + size.length;
  let docType: string | undefined;
  while (at < end) {
    const id = vint(bytes, at, true);
    const length = id && vint(bytes, at + id.length);
    if (!id || !length || length.unknown) return false;
    const body = at + id.length + length.length;
    if (body + length.value > end) return false;
    if (id.value === 0x4282)
      docType = length.value <= 8 ? ascii(bytes, body, body + length.value) : undefined;
    at = body + length.value;
  }
  return at === end && docType === "webm" && vint(bytes, end, true)?.value === 0x18538067;
}

/** A complete first Ogg page that begins a stream and carries an Opus or Vorbis header. */
function oggHeader(bytes: Uint8Array) {
  if (bytes.length < 27 || bytes[4] !== 0 || ((bytes[5] as number) & 0x02) === 0) return false;
  const segments = bytes[26] as number;
  const data = 27 + segments;
  let length = 0;
  for (let i = 27; i < data && i < bytes.length; i += 1) length += bytes[i] as number;
  if (segments === 0 || data + length > bytes.length) return false;
  return (
    ascii(bytes, data, data + 8) === "OpusHead" || ascii(bytes, data, data + 7) === "\x01vorbis"
  );
}

/** Top-level ISO boxes that tile the file exactly, an audio `ftyp` brand (the caller saw `ftyp` first) and a `moov`. */
function mp4Boxes(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types: string[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return false;
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) return false;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) size = bytes.length - at;
    const type = ascii(bytes, at + 4, at + 8);
    if (size < header || at + size > bytes.length || !/^[\x20-\x7e]{4}$/.test(type)) return false;
    types.push(type);
    at += size;
  }
  return (
    /^(M4A |M4B |isom|iso[2-9]|mp4[12]|MSNV|qt {2})$/.test(ascii(bytes, 8, 12)) &&
    types.includes("moov")
  );
}

/**
 * Identifies the container by its magic bytes and checks that its header is well formed: the
 * WebM EBML header (DocType `webm`, then a Segment), the first Ogg page (stream start, complete,
 * Opus or Vorbis identification header), or the MP4 box layout (boxes tile the file, `ftyp`
 * first, a `moov` present). Codec data is not decoded, so a well-formed container can still hold
 * arbitrary bytes. That is tolerated because the bytes are stored and linked for project members,
 * never decoded or served to other users; a consumer that plays or transcodes an upload must
 * treat it as untrusted input.
 */
export function sniffAudio(bytes: Uint8Array): AudioFile["ext"] | undefined {
  if (bytes.length < 12) return undefined;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return webmHeader(bytes) ? "webm" : undefined;
  if (ascii(bytes, 0, 4) === "OggS") return oggHeader(bytes) ? "ogg" : undefined;
  if (ascii(bytes, 4, 8) === "ftyp") return mp4Boxes(bytes) ? "m4a" : undefined;
  return undefined;
}
export async function validateAudio(file: File): Promise<AudioFile> {
  if (!file.type.startsWith("audio/") || file.size === 0 || file.size > MAX_AUDIO_BYTES)
    throw new FeedbackError(400, "Each recording must be an audio file of at most 3 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniffAudio(bytes);
  const mime = (file.type.split(";")[0] ?? "").toLowerCase();
  const expected = ext === "webm" ? "audio/webm" : ext === "ogg" ? "audio/ogg" : "audio/mp4";
  if (!ext || (mime !== expected && !(ext === "m4a" && mime === "audio/x-m4a")))
    throw new FeedbackError(400, "Use a WebM, Ogg or MP4 audio recording.");
  return { bytes, ext, type: expected };
}
