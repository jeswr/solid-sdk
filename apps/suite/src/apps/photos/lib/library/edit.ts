// AUTHORED-BY Claude Opus 5.6
// What the photo editor changes, as plain numbers. Edges and sizes of a crop are fractions of the
// photo as it stands on the screen: turned, mirrored and straightened.

export interface Crop {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
/** Each from -100 to 100; 0 leaves the photo as it is. */
export interface Light {
  readonly brightness: number;
  readonly contrast: number;
  readonly colour: number;
}
export interface Edit {
  /** Quarter turns to the right, before the photo is mirrored. */
  readonly turns: number;
  readonly mirrored: boolean;
  /** Straightening, in degrees to the right. */
  readonly angle: number;
  readonly crop: Crop;
  readonly light: Light;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const WHOLE: Crop = { left: 0, top: 0, right: 1, bottom: 1 };
export const UNEDITED: Edit = {
  turns: 0,
  mirrored: false,
  angle: 0,
  crop: WHOLE,
  light: { brightness: 0, contrast: 0, colour: 0 },
};
/** The smallest part of a side that can be kept. */
const LEAST = 0.05;
/** Canvases beyond this many pixels fail in some browsers, on phones above all. */
export const MOST_PIXELS = 4096 * 4096;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export const isEdited = (edit: Edit) => JSON.stringify(edit) !== JSON.stringify(UNEDITED);

/** The photo's size on the screen before it is cropped. */
export function frameSize({ width, height }: Size, { turns }: Pick<Edit, "turns">): Size {
  return turns % 2 ? { width: height, height: width } : { width, height };
}
/** How much larger a tilted photo is drawn, so that it leaves no empty corners. */
export function coverScale({ width, height }: Size, angle: number): number {
  const tilt = (Math.abs(angle) * Math.PI) / 180;
  return Math.cos(tilt) + Math.sin(tilt) * Math.max(width / height, height / width);
}
/** Everything on the screen a quarter to the right. */
export function turnRight(edit: Edit): Edit {
  const { left, top, right, bottom } = edit.crop;
  return {
    ...edit,
    turns: (edit.turns + (edit.mirrored ? 3 : 1)) % 4,
    crop: { left: 1 - bottom, top: left, right: 1 - top, bottom: right },
  };
}
/** Everything on the screen as in a mirror, left for right. */
export function mirror(edit: Edit): Edit {
  const { left, right } = edit.crop;
  return {
    ...edit,
    // Turning and then mirroring is the order it is drawn in, so nothing else changes.
    mirrored: !edit.mirrored,
    angle: edit.angle ? -edit.angle : 0,
    crop: { ...edit.crop, left: 1 - right, right: 1 - left },
  };
}
/** The largest crop with this shape (width by height, on the screen), around the same middle. */
export function shapeCrop(frame: Size, shape: number, around: Crop = WHOLE): Crop {
  const exact = (shape * frame.height) / frame.width;
  // The photo's own shape is the whole photo, whatever a division leaves over.
  const ratio = Math.abs(exact - 1) < 1e-9 ? 1 : exact;
  const width = Math.min(1, ratio);
  const height = width / ratio;
  const left = clamp((around.left + around.right - width) / 2, 0, 1 - width);
  const top = clamp((around.top + around.bottom - height) / 2, 0, 1 - height);
  return { left, top, right: left + width, bottom: top + height };
}
export function moveCrop(crop: Crop, x: number, y: number): Crop {
  const dx = clamp(x, -crop.left, 1 - crop.right);
  const dy = clamp(y, -crop.top, 1 - crop.bottom);
  return {
    left: crop.left + dx,
    top: crop.top + dy,
    right: crop.right + dx,
    bottom: crop.bottom + dy,
  };
}
/** Pulls one corner; the corner across from it stays. `shape` keeps the crop's form. */
export function resizeCrop(
  crop: Crop,
  corner: Corner,
  x: number,
  y: number,
  frame: Size,
  shape?: number,
): Crop {
  const west = corner.endsWith("left");
  const north = corner.startsWith("top");
  const fromX = west ? crop.right : crop.left;
  const fromY = north ? crop.bottom : crop.top;
  const roomX = west ? fromX : 1 - fromX;
  const roomY = north ? fromY : 1 - fromY;
  let width = clamp(crop.right - crop.left + (west ? -x : x), Math.min(LEAST, roomX), roomX);
  let height = clamp(crop.bottom - crop.top + (north ? -y : y), Math.min(LEAST, roomY), roomY);
  if (shape) {
    const ratio = (shape * frame.height) / frame.width;
    // Whichever way the corner was pulled further decides, as far as there is room for both.
    const wanted = Math.abs(x) >= Math.abs(y) * ratio ? width : height * ratio;
    width = Math.min(wanted, roomX, roomY * ratio);
    height = width / ratio;
  }
  return {
    left: west ? fromX - width : fromX,
    right: west ? fromX : fromX + width,
    top: north ? fromY - height : fromY,
    bottom: north ? fromY : fromY + height,
  };
}
/** The pixels of the saved picture: as many as the photo has there, up to what a canvas holds. */
export function outputSize(photo: Size, edit: Edit): Size {
  const frame = frameSize(photo, edit);
  const { left, top, right, bottom } = edit.crop;
  const kept = 1 / coverScale(frame, edit.angle);
  const width = (right - left) * frame.width * kept;
  const height = (bottom - top) * frame.height * kept;
  const scale = Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)));
  // A side that a division leaves a hair short of a whole pixel still has that pixel.
  const whole = (side: number) => Math.max(1, Math.floor(side * scale + 1e-6));
  return { width: whole(width), height: whole(height) };
}
/** The canvas transform that draws the photo, by its own pixels, into a canvas of `output`. */
export function drawMatrix(
  photo: Size,
  edit: Edit,
  output: Size,
): [a: number, b: number, c: number, d: number, e: number, f: number] {
  const frame = frameSize(photo, edit);
  const { left, top, right, bottom } = edit.crop;
  const scaleX = output.width / ((right - left) * frame.width);
  const scaleY = output.height / ((bottom - top) * frame.height);
  const zoom = coverScale(frame, edit.angle);
  const tilt = (edit.angle * Math.PI) / 180;
  const turn = (edit.turns * Math.PI) / 2;
  const side = edit.mirrored ? -1 : 1;
  /** Where a point goes that lies this far from the photo's middle, measured from the frame's. */
  const place = (x: number, y: number): [number, number] => {
    const turnedX = side * (x * Math.cos(turn) - y * Math.sin(turn));
    const turnedY = x * Math.sin(turn) + y * Math.cos(turn);
    return [
      zoom * (turnedX * Math.cos(tilt) - turnedY * Math.sin(tilt)),
      zoom * (turnedX * Math.sin(tilt) + turnedY * Math.cos(tilt)),
    ];
  };
  const [ax, ay] = place(1, 0);
  const [bx, by] = place(0, 1);
  const [ox, oy] = place(-photo.width / 2, -photo.height / 2);
  return [
    ax * scaleX,
    ay * scaleY,
    bx * scaleX,
    by * scaleY,
    (ox + (0.5 - left) * frame.width) * scaleX,
    (oy + (0.5 - top) * frame.height) * scaleY,
  ];
}

const factors = ({ brightness, contrast, colour }: Light) => ({
  brightness: 1 + brightness / 200,
  contrast: 1 + contrast / 200,
  colour: 1 + colour / 100,
});
/** The light as a CSS filter, for the picture on the screen. */
export function lightFilter(light: Light): string {
  const { brightness, contrast, colour } = factors(light);
  return `brightness(${brightness}) contrast(${contrast}) saturate(${colour})`;
}
/** The same on the pixels themselves: Safari's canvas has no filters. */
export function applyLight(pixels: Uint8ClampedArray, light: Light): void {
  const { brightness, contrast, colour } = factors(light);
  if (brightness === 1 && contrast === 1 && colour === 1) return;
  const tone = Float32Array.from({ length: 256 }, (_, value) =>
    clamp((Math.min(255, value * brightness) - 127.5) * contrast + 127.5, 0, 255),
  );
  for (let at = 0; at < pixels.length; at += 4) {
    const red = tone[pixels[at] as number] as number;
    const green = tone[pixels[at + 1] as number] as number;
    const blue = tone[pixels[at + 2] as number] as number;
    const grey = 0.213 * red + 0.715 * green + 0.072 * blue;
    pixels[at] = grey + (red - grey) * colour;
    pixels[at + 1] = grey + (green - grey) * colour;
    pixels[at + 2] = grey + (blue - grey) * colour;
  }
}
/** An edited photo keeps being a PNG, which may have see-through parts; others become a JPEG. */
export const editedType = (type: string) => (type === "image/png" ? type : "image/jpeg");

/** "Beach.heic" as "Beach (edited).jpg"; a copy of a copy keeps the one mark. */
export function editedName(name: string, type: string): string {
  const known = /\.(?:jpe?g|png|webp|heic|heif|avif|tiff?|gif)$/i;
  const stem = name.replace(known, "");
  const extension = stem === name ? "" : editedType(type) === "image/png" ? ".png" : ".jpg";
  return `${stem.endsWith("(edited)") ? stem : `${stem} (edited)`}${extension}`;
}
