// AUTHORED-BY Claude Opus 5.6
/** The arithmetic of zooming a picture in a frame. Offsets are from the frame's centre. */
export interface View {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export const FIT: View = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/** Keep the picture's edge from being dragged past the frame's edge. */
export function within(view: View, picture: Size, frame: Size): View {
  if (view.scale <= 1) return FIT;
  return {
    scale: view.scale,
    x: clamp(view.x, Math.max(0, (picture.width * view.scale - frame.width) / 2)),
    y: clamp(view.y, Math.max(0, (picture.height * view.scale - frame.height) / 2)),
  };
}

/** Change the scale so that the spot under `point` stays where it is. */
export function zoomAt(view: View, scale: number, point: { x: number; y: number }): View {
  const next = Math.max(1, Math.min(MAX_SCALE, scale));
  const ratio = next / view.scale;
  return {
    scale: next,
    x: point.x - (point.x - view.x) * ratio,
    y: point.y - (point.y - view.y) * ratio,
  };
}

/** Which way a finger swiped, for the next or previous file: mostly sideways, and far enough. */
export function swipe(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}
