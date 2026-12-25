// AUTHORED-BY Claude Opus 5.6
/** The square cut out of a picture, in the picture's own pixels. */
export interface Picture {
  readonly width: number;
  readonly height: number;
}
export interface Crop {
  /** 1 shows as much as a square can hold; 2 shows half as much across. */
  readonly zoom: number;
  /** The middle of the square. */
  readonly x: number;
  readonly y: number;
}
export const MAX_ZOOM = 4;

/** How long each side of the square is. */
export const cropSide = ({ width, height }: Picture, { zoom }: Crop) =>
  Math.min(width, height) / zoom;

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
/** The same crop, kept inside the picture. */
function inside(picture: Picture, crop: Crop): Crop {
  const zoom = between(crop.zoom, 1, MAX_ZOOM);
  const half = cropSide(picture, { ...crop, zoom }) / 2;
  return {
    zoom,
    x: between(crop.x, half, picture.width - half),
    y: between(crop.y, half, picture.height - half),
  };
}
/** The middle of the picture. */
export const startCrop = ({ width, height }: Picture): Crop => ({
  zoom: 1,
  x: width / 2,
  y: height / 2,
});
/** Move the square by a share of its own side: 0.1 is a tenth of what shows. */
export function moveCrop(picture: Picture, crop: Crop, across: number, down: number): Crop {
  const side = cropSide(picture, crop);
  return inside(picture, { ...crop, x: crop.x + across * side, y: crop.y + down * side });
}
export const zoomCrop = (picture: Picture, crop: Crop, zoom: number): Crop =>
  inside(picture, { ...crop, zoom });

/** Draw what the square shows over a canvas. */
export function drawCrop(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource & Picture,
  crop: Crop,
): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const side = cropSide(image, crop);
  // JPEG has no transparency: without this, clear areas would turn black.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(
    image,
    crop.x - side / 2,
    crop.y - side / 2,
    side,
    side,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return true;
}
