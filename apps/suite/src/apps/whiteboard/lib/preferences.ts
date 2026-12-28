// AUTHORED-BY Claude Opus 5.6
/** How this browser shows boards. Nothing here is part of a board. */
export interface CanvasPreferences {
  grid: boolean;
  snap: boolean;
  /** Only a pen draws; fingers move the board. */
  pen: boolean;
  /** The pins of comments on the board. */
  comments: boolean;
  /** The small map of the whole board. */
  map: boolean;
}
const KEY = "whiteboard.canvas.v1";
export const DEFAULT_PREFERENCES: CanvasPreferences = {
  grid: true,
  snap: true,
  pen: false,
  comments: true,
  map: false,
};
export function readPreferences(): CanvasPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      grid: saved.grid !== false,
      snap: saved.snap !== false,
      pen: saved.pen === true,
      comments: saved.comments !== false,
      map: saved.map === true,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}
export function writePreferences(preferences: CanvasPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // The choice still holds until the page closes.
  }
}
