// AUTHORED-BY Claude Opus 5.6
import type { Theme } from "./deck.js";

/**
 * What a presentation's theme looks like. The colours are part of the presentation, not of the app
 * showing it, so every app and export draws the same slide.
 */
export interface Palette {
  paper: string;
  ink: string;
  /** Quieter text: the line under a title. */
  muted: string;
  /** Bullets, rules and links, and the whole background of a section slide. */
  accent: string;
  onAccent: string;
  /** Panels behind code. */
  soft: string;
}
export const PALETTES: Record<Theme, Palette> = {
  light: {
    paper: "#ffffff",
    ink: "#16252b",
    muted: "#4f626a",
    accent: "#0f766e",
    onAccent: "#ffffff",
    soft: "#e8f3f1",
  },
  dark: {
    paper: "#101a2e",
    ink: "#f2f6fc",
    muted: "#b3c1d6",
    accent: "#5cc8f5",
    onAccent: "#0b1424",
    soft: "#1d2a45",
  },
  contrast: {
    paper: "#000000",
    ink: "#ffffff",
    muted: "#ffffff",
    accent: "#ffd400",
    onAccent: "#000000",
    soft: "#262626",
  },
  warm: {
    paper: "#fff8ee",
    ink: "#3b1d12",
    muted: "#7a5142",
    accent: "#b23f1c",
    onAccent: "#fff8ee",
    soft: "#fbe7d4",
  },
};
/** The rest of the accent set that PowerPoint asks a theme for, used by charts added there. */
export const EXTRA_ACCENTS = ["#7c3aed", "#059669", "#d97706", "#dc2626", "#0891b2"] as const;
