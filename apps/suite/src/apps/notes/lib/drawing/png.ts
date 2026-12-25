// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * A drawing is an ordinary PNG, so everything that keeps, shares, copies or exports pictures works
 * for it, and any program shows it. Its strokes are in a text chunk of the same file, where other
 * programs ignore them. A PNG without valid strokes is a picture like any other.
 */
import { DRAWING_TEXT_LIMIT, type Drawing, drawingText, parseDrawing } from "./strokes";

const KEYWORD = "Solid Suite drawing";
const MARK = `tEXt${KEYWORD}\0`;
// PNG signature, followed by the length and name of the mandatory IHDR chunk.
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82];
const END = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]; // IEND including its checksum
/** The signature and the header chunk, which comes first and always has this length. */
const HEADER = 33;
/** No more than the Notes image upload limit. */
export const DRAWING_BYTES = 12 * 1024 * 1024;

const TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let code = value;
  for (let bit = 0; bit < 8; bit++) code = code & 1 ? 0xedb88320 ^ (code >>> 1) : code >>> 1;
  return code;
});
function checksum(bytes: Uint8Array): number {
  let code = 0xffffffff;
  for (const byte of bytes) code = (TABLE[(code ^ byte) & 255] as number) ^ (code >>> 8);
  return ~code >>> 0;
}
const hasHeader = (bytes: Uint8Array<ArrayBuffer>) =>
  SIGNATURE.every((byte, index) => bytes[index] === byte) &&
  checksum(bytes.subarray(12, 29)) === new DataView(bytes.buffer).getUint32(29);

/** The picture with the strokes in it. */
export async function withStrokes(png: Blob, drawing: Drawing): Promise<Blob> {
  // Keep the compressed pixels in their existing blob, even on a low-memory phone.
  const header = png.slice(0, HEADER);
  if (header.size < HEADER || !hasHeader(new Uint8Array(await header.arrayBuffer())))
    throw new Error("Not a PNG");
  // All of it is ASCII.
  const text = new TextEncoder().encode(`${MARK}${drawingText(drawing)}`);
  if (png.size + text.length + 8 > DRAWING_BYTES) throw new Error("Drawing too large");
  const chunk = new Uint8Array(text.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length - 4);
  chunk.set(text, 4);
  view.setUint32(text.length + 4, checksum(text));
  return new Blob([header, chunk, png.slice(HEADER)], {
    type: "image/png",
  });
}

/** Inspect only the prefix for ordinary photos, even if their first chunk is enormous. */
async function drawingChunk(file: Blob) {
  const from = HEADER + 4;
  if (file.type !== "image/png" || file.size > DRAWING_BYTES || file.size < from + MARK.length)
    return;
  const prefix = new Uint8Array(await file.slice(0, from + MARK.length).arrayBuffer());
  if (!hasHeader(prefix) || new TextDecoder().decode(prefix.subarray(from)) !== MARK) return;
  // The length includes the keyword, but not the four bytes naming the chunk.
  const length = new DataView(prefix.buffer).getUint32(HEADER) + 4;
  if (length > DRAWING_TEXT_LIMIT + MARK.length || from + length + 4 + END.length > file.size)
    return;
  return { from, length };
}

/** The strokes of a picture that is a drawing. Never rejects because of what is in the file. */
export async function strokesIn(file: Blob): Promise<Drawing | undefined> {
  const location = await drawingChunk(file);
  if (!location) return undefined;
  const end = new Uint8Array(await file.slice(-END.length).arrayBuffer());
  if (!END.every((byte, index) => end[index] === byte)) return undefined;
  const { from, length } = location;
  const bytes = new Uint8Array(await file.slice(from, from + length + 4).arrayBuffer());
  const chunk = bytes.subarray(0, length);
  if (checksum(chunk) !== new DataView(bytes.buffer).getUint32(length)) return undefined;
  return parseDrawing(new TextDecoder().decode(chunk.subarray(MARK.length)));
}

/** Whether a picture says that it is a drawing, by its first bytes alone. */
export async function isDrawing(file: Blob): Promise<boolean> {
  return !!(await drawingChunk(file));
}
