// AUTHORED-BY Claude Opus 5.6
/** EXIF orientations in the order that quarter turns to the right reach them. */
const UPRIGHT = [1, 6, 3, 8] as const;
const MIRRORED = [2, 7, 4, 5] as const;

export function quarterTurn(orientation: number): number {
  const cycle: readonly number[] = MIRRORED.some((value) => value === orientation)
    ? MIRRORED
    : UPRIGHT;
  return cycle[(cycle.indexOf(orientation) + 1) % 4] as number;
}
/** The orientation that draws an upright picture turned this far to the right. */
export function turnedBy(degrees: 0 | 90 | 180 | 270): number {
  return UPRIGHT[degrees / 90] as number;
}
/**
 * How far to turn a picture on the screen, in degrees to the right. A browser already shows a
 * file the way its own metadata says; the rest is what the person turned afterwards.
 */
export function turnFrom(file: number, stored: number): 0 | 90 | 180 | 270 {
  for (const cycle of [UPRIGHT, MIRRORED] as readonly (readonly number[])[]) {
    const from = cycle.indexOf(file);
    const to = cycle.indexOf(stored);
    if (from >= 0 && to >= 0) return (((to - from + 4) % 4) * 90) as 0 | 90 | 180 | 270;
  }
  return 0;
}
