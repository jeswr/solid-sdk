// AUTHORED-BY Claude Opus 5.6
import { estimateWidth, type Measure } from "@jeswr/excalidraw-scene";

let context: CanvasRenderingContext2D | null | undefined;
/** The font a text element is drawn in; the hand-drawn Excalidraw fonts are shown in sans-serif. */
export const fontFamily = (family: unknown) =>
  family === 3 || family === 8 ? "monospace" : "sans-serif";
/** A row's drawn width, so frames and labels fit their text. Estimated where nothing can draw. */
export const measureRow: Measure = (row, style) => {
  if (typeof document === "undefined") return estimateWidth(row, style);
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return estimateWidth(row, style);
  context.font = `${style.fontSize ?? 24}px ${fontFamily(style.fontFamily)}`;
  return context.measureText(row).width;
};
