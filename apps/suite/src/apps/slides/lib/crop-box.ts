// AUTHORED-BY Claude Opus 5.6
/** The part of a picture to keep, while it is being chosen. */
import type { Crop } from "./import/crop";

export const WHOLE: Crop = { left: 0, top: 0, right: 0, bottom: 0 };
/** The corners and edges that can be dragged, named by the sides they move. */
export const HANDLES = [
  { sides: ["top", "left"], name: "Top left corner" },
  { sides: ["top"], name: "Top edge" },
  { sides: ["top", "right"], name: "Top right corner" },
  { sides: ["right"], name: "Right edge" },
  { sides: ["bottom", "right"], name: "Bottom right corner" },
  { sides: ["bottom"], name: "Bottom edge" },
  { sides: ["bottom", "left"], name: "Bottom left corner" },
  { sides: ["left"], name: "Left edge" },
] as const;
export type Handle = (typeof HANDLES)[number];
/** The least that is kept, as a share of the picture's width and height. */
const LEAST = 0.05;
const OPPOSITE = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * The crop after a drag of `x` and `y`, as shares of the picture. Without a handle the whole
 * frame moves, and keeps its size.
 */
export function dragCrop(crop: Crop, handle: Handle | undefined, x: number, y: number): Crop {
  if (!handle) {
    const across = between(-crop.left, x, crop.right);
    const down = between(-crop.top, y, crop.bottom);
    return {
      left: crop.left + across,
      right: crop.right - across,
      top: crop.top + down,
      bottom: crop.bottom - down,
    };
  }
  const moved = { ...crop };
  for (const side of handle.sides) {
    const by = { left: x, right: -x, top: y, bottom: -y }[side];
    moved[side] = between(0, crop[side] + by, 1 - LEAST - crop[OPPOSITE[side]]);
  }
  return moved;
}
/** What an arrow key moves by: a hundredth, or a tenth with Shift. */
export function cropKey(key: string, shift: boolean): { x: number; y: number } | undefined {
  const by = shift ? 0.1 : 0.01;
  return {
    ArrowLeft: { x: -by, y: 0 },
    ArrowRight: { x: by, y: 0 },
    ArrowUp: { x: 0, y: -by },
    ArrowDown: { x: 0, y: by },
  }[key];
}
export const isWhole = ({ left, top, right, bottom }: Crop) =>
  Math.max(left, top, right, bottom) < 0.001;
/** The size of what is kept, for people who can't see the frame. */
export function cropSize({ left, top, right, bottom }: Crop): string {
  const share = (hidden: number) => `${Math.round((1 - hidden) * 100)}%`;
  return `Keeping ${share(left + right)} of the width and ${share(top + bottom)} of the height`;
}
