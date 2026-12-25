// AUTHORED-BY Claude Opus 5.6
/** Draws strokes on a canvas, on the screen and for the picture that is saved. */
import { inkPath, SCENE_BACKGROUNDS } from "@jeswr/excalidraw-scene";
import { withStrokes } from "../../lib/drawing/png";
import { type Drawing, inkArea, inkOf, type Stroke } from "../../lib/drawing/strokes";

/** White in both themes: the colours are made for it, and so is every other place that shows it. */
export const PAPER = SCENE_BACKGROUNDS[0].hex;
/** The picture has this many pixels to one of the paper, so it stays sharp on a phone. */
const SHARPNESS = 2;
const LONGEST = 4096;

const paths = new WeakMap<Stroke, Path2D>();
/** A stroke that is still growing is a new one each time, so what is kept here never changes. */
function pathOf(stroke: Stroke) {
  const path = paths.get(stroke) ?? new Path2D(inkPath(inkOf(stroke)));
  paths.set(stroke, path);
  return path;
}
export function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke) {
  const marker = stroke.tool === "marker";
  // Ink stays readable under a marker, whichever came first.
  context.globalCompositeOperation = marker ? "multiply" : "source-over";
  context.globalAlpha = marker ? 0.6 : 1;
  context.fillStyle = stroke.colour;
  context.fill(pathOf(stroke));
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = 1;
}
export function paintPaper(
  context: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  scale: number,
  from: { x: number; y: number } = { x: 0, y: 0 },
) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = PAPER;
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  context.setTransform(scale, 0, 0, scale, -from.x * scale, -from.y * scale);
  for (const stroke of strokes) paintStroke(context, stroke);
}

/** The picture of a drawing, which can be opened as a drawing again. */
export async function drawingFile(drawing: Drawing): Promise<File> {
  const area = inkArea(drawing.strokes);
  const scale = Math.min(SHARPNESS, LONGEST / Math.max(area.width, area.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(area.width * scale);
  canvas.height = Math.round(area.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw");
  paintPaper(context, drawing.strokes, scale, area);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("This browser can't save drawings");
  return new File([await withStrokes(png, drawing)], "drawing.png", { type: "image/png" });
}
