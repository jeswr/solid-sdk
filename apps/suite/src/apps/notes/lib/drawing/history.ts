// AUTHORED-BY Claude Opus 5.6
/** What was drawn, and the steps back and forward from it. */
import type { Stroke } from "./strokes";

type Strokes = readonly Stroke[];
export interface DrawingHistory {
  readonly past: readonly Strokes[];
  readonly now: Strokes;
  readonly future: readonly Strokes[];
}

export const startHistory = (now: Strokes): DrawingHistory => ({ past: [], now, future: [] });
export const drawn = ({ past, now }: DrawingHistory, next: Strokes): DrawingHistory => ({
  past: [...past, now],
  now: next,
  future: [],
});
export function undone(history: DrawingHistory): DrawingHistory {
  const before = history.past.at(-1);
  if (!before) return history;
  return {
    past: history.past.slice(0, -1),
    now: before,
    future: [history.now, ...history.future],
  };
}
export function redone(history: DrawingHistory): DrawingHistory {
  const [after, ...future] = history.future;
  if (!after) return history;
  return { past: [...history.past, history.now], now: after, future };
}
