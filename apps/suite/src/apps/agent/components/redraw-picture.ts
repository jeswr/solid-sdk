// AUTHORED-BY Claude Opus 5.6
/** Enough to read small print in a screenshot. Model providers make anything larger smaller. */
const LONGEST = 2000;

/**
 * A picture as the agent needs it: the right way up, no larger than it can use, and without the
 * place and the phone that a camera writes into its photos. Undefined when it can't be opened.
 */
export async function redrawPicture(picture: Blob): Promise<Blob | undefined> {
  const drawing = await createImageBitmap(picture).catch(() => undefined);
  if (!drawing) return undefined;
  const { width, height } = drawing;
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  const sheet = Object.assign(document.createElement("canvas"), {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  });
  const pen = sheet.getContext("2d");
  if (pen) {
    pen.imageSmoothingQuality = "high";
    pen.drawImage(drawing, 0, 0, sheet.width, sheet.height);
  }
  drawing.close();
  if (!pen) return undefined;
  const made = await new Promise<Blob | null>((done) => sheet.toBlob(done, "image/webp", 0.9));
  // Some browsers can't write WebP and give a PNG, which is far too large for a photo.
  if (made?.type === "image/webp") return made;
  // JPEG has no clear background: it would turn black.
  pen.globalCompositeOperation = "destination-over";
  pen.fillStyle = "white";
  pen.fillRect(0, 0, sheet.width, sheet.height);
  const photo = await new Promise<Blob | null>((done) => sheet.toBlob(done, "image/jpeg", 0.9));
  return photo ?? undefined;
}
