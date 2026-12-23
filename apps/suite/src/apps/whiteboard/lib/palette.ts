// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { SCENE_FILLS, SCENE_PALETTE } from "@jeswr/excalidraw-scene";

/** Fixed, portable colours: a board looks the same in either theme and in Excalidraw. */
export const INK = SCENE_PALETTE[0].hex;
export const STROKES = SCENE_PALETTE;
export const FILLS = SCENE_FILLS;
export const NOTE_FILL = "#ffec99";
/** Board colours. All are light, so Ink reads on each. */
export const BACKGROUNDS = [
  { name: "White", hex: "#ffffff" },
  { name: "Grey", hex: "#f1f3f5" },
  { name: "Cream", hex: "#fff9db" },
  { name: "Mist", hex: "#e7f5ff" },
] as const;
