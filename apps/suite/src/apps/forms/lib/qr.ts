// AUTHORED-BY Claude Opus 5.6
import encodeQR from "qr";

/** The quiet space a reader needs around a code, in modules. */
const MARGIN = 4;

export interface QrPath {
  /** The code is this many units on each side, its margin included. */
  size: number;
  /** An SVG path of its dark modules. */
  path: string;
}
/** A link as a QR code. "medium" still reads when a part of a printed one is worn or covered. */
export function qrPath(link: string): QrPath {
  const rows = encodeQR(link, "raw", { ecc: "medium", border: MARGIN });
  const path = rows
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join("");
  return { size: rows.length, path };
}
