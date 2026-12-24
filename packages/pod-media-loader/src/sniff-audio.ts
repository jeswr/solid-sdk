// AUTHORED-BY Claude Opus 5.6
//
// Raw AAC (ADTS) and AIFF/AIFC recognition. `packages/pod-media-store/src/sniff-audio.ts` and
// `packages/pod-media-loader/src/sniff-audio.ts` are the same file: change both together
// (`test/media-sniffer-parity.test.mjs` in the workspace root fails when they differ).

/** How far both checks look, whatever they are handed, so the two packages give one answer. */
const WINDOW = 4096;
const ADTS_HEADER = 7;
/** Consecutive ADTS headers that must be seen: one sync word is far too weak. */
const ADTS_FRAMES = 3;

const tagAt = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

/** The length of the ADTS frame whose complete header starts at `at`, if that header is valid. */
function adtsFrameLength(bytes: Uint8Array, at: number): number | undefined {
  const header = bytes.subarray(at, at + ADTS_HEADER);
  const [b0, b1, b2, b3, b4, b5, b6] = header as unknown as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // Twelve sync bits, then two layer bits that are always 0 (MPEG audio, so MP3, never has 00).
  if (b0 !== 0xff || (b1 & 0xf6) !== 0xf0) return undefined;
  const mpeg2 = (b1 & 0x08) !== 0;
  if (mpeg2 && b2 >> 6 === 3) return undefined; // Profile 3 is reserved in MPEG-2.
  if (((b2 >> 2) & 0x0f) > 12) return undefined; // Sampling rates 13 to 15 are not usable in ADTS.
  const length = ((b3 & 0x03) << 11) | (b4 << 3) | (b5 >> 5);
  const hasCrc = (b1 & 0x01) === 0;
  // With a CRC each additional raw data block also has a 16-bit position.
  const overhead = ADTS_HEADER + (hasCrc ? 2 + 2 * (b6 & 0x03) : 0);
  return length > overhead ? length : undefined;
}

/**
 * Raw AAC: from the first byte, every ADTS header that lies within the window is valid, repeats the
 * fixed part of the first one (28 bits) and sits exactly where the previous frame's length says.
 * At least three of them are needed.
 */
export function isAdts(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, WINDOW);
  let frames = 0;
  for (let at = 0; at + ADTS_HEADER <= head.length; frames++) {
    const length = adtsFrameLength(head, at);
    if (length === undefined) return false;
    if (head[at + 1] !== head[1] || head[at + 2] !== head[2]) return false;
    if (((head[at + 3] as number) ^ (head[3] as number)) & 0xf0) return false;
    at += length;
  }
  return frames >= ADTS_FRAMES;
}

/**
 * Raw AAC behind an ID3v2 tag (as HLS audio segments are written). Many players and tools put the
 * same tag in front of MP3, so what follows it decides; a tag that ends beyond the window does not say.
 */
export function isTaggedAdts(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, WINDOW);
  if (tagAt(head, 0).slice(0, 3) !== "ID3" || head.length < 10) return false;
  const [major, revision, flags, ...size] = head.subarray(3, 10) as unknown as number[];
  if (size.some((byte) => byte > 0x7f)) return false;
  if ((major as number) < 2 || (major as number) > 4 || revision === 0xff) return false;
  if ((flags as number) & 0x0f) return false;
  // Four 7-bit bytes, then ten more when the flags announce a footer.
  const length = size.reduce((sum, byte) => sum * 128 + byte, 0);
  return isAdts(head.subarray(10 + length + ((flags as number) & 0x10 ? 10 : 0)));
}

/** The body of a `COMM` chunk: channels, sample size and rate are ones a recording can have. */
function isCommonChunk(body: DataView, compressed: boolean): boolean {
  // AIFF: exactly 18 bytes. AIFC adds a compression type and its name.
  if (compressed ? body.byteLength < 22 : body.byteLength !== 18) return false;
  const bits = body.getUint16(6);
  // AIFC goes to 64 bits (`fl64`), and some compressed kinds record 0.
  if (compressed ? bits > 64 : bits < 1 || bits > 32) return false;
  // The rate is an 80-bit extended float: positive, normalised, from 1 Hz to below 4 MHz.
  const exponent = body.getUint16(8) - 16383;
  if (exponent < 0 || exponent > 21 || body.getUint8(10) < 0x80) return false;
  if (body.getUint16(0) === 0) return false;
  return !compressed || isPrintable(body.getUint32(18));
}

/** Four printable ASCII characters, as a chunk or compression identifier. */
const isPrintable = (id: number): boolean =>
  [24, 16, 8, 0].every((shift) => ((id >> shift) & 0xff) >= 0x20 && ((id >> shift) & 0xff) <= 0x7e);

/**
 * AIFF or AIFC: a `FORM` of that kind whose chunks, followed from the first by their own lengths,
 * lead to a complete and plausible `COMM` chunk inside both the form and the window.
 */
export function isAiff(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, WINDOW);
  const kind = tagAt(head, 8);
  if (tagAt(head, 0) !== "FORM" || (kind !== "AIFF" && kind !== "AIFC")) return false;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const end = Math.min(8 + view.getUint32(4), head.length);
  for (let at = 12; at + 8 <= end; ) {
    const length = view.getUint32(at + 4);
    if (!isPrintable(view.getUint32(at))) return false;
    if (tagAt(head, at) === "COMM") {
      return (
        at + 8 + length <= end &&
        isCommonChunk(new DataView(head.buffer, head.byteOffset + at + 8, length), kind === "AIFC")
      );
    }
    at += 8 + length + (length % 2); // Chunks are padded to an even length.
  }
  return false;
}
