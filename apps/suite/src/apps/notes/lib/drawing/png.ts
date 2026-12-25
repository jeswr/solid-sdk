// AUTHORED-BY Claude Opus 5.6
/**
 * A drawing is an ordinary PNG, so everything that keeps, shares, copies or exports pictures works
 * for it, and any program shows it. Its strokes are in a text chunk of the same file, where other
 * programs ignore them. A PNG without valid strokes is a picture like any other.
 */
import { type Drawing, drawingText, parseDrawing } from "./strokes";

const KEYWORD = "Solid Suite drawing";
const MARK = `tEXt${KEYWORD}\0`;
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The signature and the header chunk, which comes first and always has this length. */
const HEADER = 33;
/** Larger than any drawing made here. */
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
const isPng = (bytes: Uint8Array) =>
  bytes.length >= HEADER && SIGNATURE.every((byte, index) => bytes[index] === byte);

/** The picture with the strokes in it. */
export async function withStrokes(png: Blob, drawing: Drawing): Promise<Blob> {
  const bytes = new Uint8Array(await png.arrayBuffer());
  if (!isPng(bytes)) throw new Error("Not a PNG");
  // All of it is ASCII.
  const text = new TextEncoder().encode(`${MARK}${drawingText(drawing)}`);
  const chunk = new Uint8Array(text.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length - 4);
  chunk.set(text, 4);
  view.setUint32(text.length + 4, checksum(text));
  return new Blob([bytes.subarray(0, HEADER), chunk, bytes.subarray(HEADER)], {
    type: "image/png",
  });
}

/** The strokes of a picture that is a drawing. Never rejects because of what is in the file. */
export async function strokesIn(file: Blob): Promise<Drawing | undefined> {
  if (file.type !== "image/png" || file.size > DRAWING_BYTES) return undefined;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPng(bytes)) return undefined;
  const view = new DataView(bytes.buffer);
  // The strokes come straight after the header.
  const length = view.getUint32(HEADER);
  const end = HEADER + 8 + length;
  if (end + 4 > bytes.length) return undefined;
  const chunk = bytes.subarray(HEADER + 4, end);
  const text = new TextDecoder("latin1").decode(chunk);
  if (!text.startsWith(MARK)) return undefined;
  if (checksum(chunk) !== view.getUint32(end)) return undefined;
  return parseDrawing(text.slice(MARK.length));
}

/** Whether a picture says that it is a drawing, by its first bytes alone. */
export async function isDrawing(file: Blob): Promise<boolean> {
  const from = HEADER + 4;
  return file.type === "image/png" && (await file.slice(from, from + MARK.length).text()) === MARK;
}
