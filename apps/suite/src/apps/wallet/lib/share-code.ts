// AUTHORED-BY Claude Opus 5.6
import { saveBlob } from "@/lib/native/save-file";
import type { Drawing } from "./code-engine";
import { freeCanvas } from "./code-picture";

/** About as wide as a phone's screen, so that a reader takes it from there. */
const ACROSS = 900;
const BARS_HIGH = 260;
const MARGIN = 40;
const LINE = 56;
/** A longer name would be squeezed until nobody can read it. */
const LONGEST = 48;

/** The code in black on white, with the card's name above it and what is `written` below, as a PNG. */
export async function codePicture(
  drawing: Exclude<Drawing, { shape: "none" }>,
  name: string,
  written: string | undefined,
): Promise<Blob> {
  const [across, down] =
    drawing.shape === "bars" ? [drawing.bars.width, 1] : [drawing.width, drawing.height];
  // Whole pixels, or the edges of the bars blur.
  const scale = Math.max(2, Math.floor(ACROSS / Math.max(across, down)));
  const high = drawing.shape === "bars" ? BARS_HIGH : down * scale;
  const canvas = document.createElement("canvas");
  try {
    canvas.width = Math.max(ACROSS, across * scale) + 2 * MARGIN;
    canvas.height = high + 2 * (MARGIN + LINE);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas to draw on");
    const middle = canvas.width / 2;
    const room = canvas.width - 2 * MARGIN;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "600 38px system-ui, sans-serif";
    const title = name.length > LONGEST ? `${name.slice(0, LONGEST - 1).trimEnd()}…` : name;
    context.fillText(title, middle, MARGIN + LINE / 2, room);
    if (written) context.fillText(written, middle, canvas.height - MARGIN - LINE / 2, room);
    context.translate(Math.floor(middle - (across * scale) / 2), MARGIN + LINE);
    if (drawing.shape === "bars")
      for (const { x, width } of drawing.bars.bars)
        context.fillRect(x * scale, 0, width * scale, high);
    else {
      context.scale(scale, scale);
      context.fill(new Path2D(drawing.path));
    }
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("The picture is empty"))),
        "image/png",
      ),
    );
  } finally {
    freeCanvas(canvas);
  }
}

/**
 * Offers a picture to the apps on the device, or saves it where the browser can't. "nothing" when
 * the person changed their mind.
 */
export async function sharePicture(
  picture: Blob,
  name: string,
): Promise<"shared" | "saved" | "nothing"> {
  const file = `${name.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80)}.png`;
  const data = { files: [new File([picture], file, { type: "image/png" })] };
  if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" && navigator.canShare?.(data))
    try {
      await navigator.share(data);
      return "shared";
    } catch (error) {
      if ((error as Error).name === "AbortError") return "nothing";
      // Refused, such as when the press was too long ago: saving still works.
    }
  return (await saveBlob(picture, file)) ? "saved" : "nothing";
}
