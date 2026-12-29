// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  SCENE_BACKGROUNDS,
  SCENE_BLACK,
  SCENE_FILLS,
  SCENE_HIGHLIGHTS,
  SCENE_NOTE_FILL,
  SCENE_PALETTE,
} from "@jeswr/excalidraw-scene";

/** Fixed, portable colours: a board looks the same in either theme and in Excalidraw. */
export const INK = SCENE_PALETTE[0].hex;
export const STROKES = SCENE_PALETTE;
export const FILLS = SCENE_FILLS;
export const HIGHLIGHTS = SCENE_HIGHLIGHTS;
export const NOTE_FILL = SCENE_NOTE_FILL;
export const BLACK = SCENE_BLACK;
export const BACKGROUNDS = SCENE_BACKGROUNDS;
export const WHITE = SCENE_BACKGROUNDS[0].hex;
const named = (name: (typeof SCENE_PALETTE)[number]["name"]): string =>
  (SCENE_PALETTE.find((colour) => colour.name === name) as { hex: string }).hex;
/** The canvas stays light in the dark theme, so what is drawn over it uses board colours too. */
export const CANVAS_VARIABLES = {
  "--wb-accent": named("Ocean"),
  "--wb-guide": named("Coral"),
  "--wb-handle": WHITE,
  "--wb-ink": INK,
} as Record<`--${string}`, string>;
