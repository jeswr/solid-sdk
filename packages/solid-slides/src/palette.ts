// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { Deck, Fonts, Theme } from "./deck.js";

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
  forest: {
    paper: "#f4f7f0",
    ink: "#1b2a1f",
    muted: "#4c5f51",
    accent: "#2f6b3f",
    onAccent: "#ffffff",
    soft: "#e2ecdc",
  },
  ocean: {
    paper: "#06303c",
    ink: "#ecf8f9",
    muted: "#a9cdd3",
    accent: "#5fd6c4",
    onAccent: "#04242d",
    soft: "#0f4453",
  },
  berry: {
    paper: "#fff7fa",
    ink: "#33101f",
    muted: "#77485b",
    accent: "#a3195b",
    onAccent: "#ffffff",
    soft: "#fbe3ec",
  },
  slate: {
    paper: "#f2f4f8",
    ink: "#1c2536",
    muted: "#505c72",
    accent: "#3548b8",
    onAccent: "#ffffff",
    soft: "#e0e5f1",
  },
  citrus: {
    paper: "#fffdf2",
    ink: "#292411",
    muted: "#655d3f",
    accent: "#8a5a00",
    onAccent: "#ffffff",
    soft: "#faf0c8",
  },
  dusk: {
    paper: "#21153a",
    ink: "#f7f2ff",
    muted: "#c9bbe2",
    accent: "#e0a6ff",
    onAccent: "#1e1035",
    soft: "#362554",
  },
};
export type Typeface = "sans" | "serif" | "mono" | "plain";
/** The typefaces for headings and for text. */
export const FONT_PAIRS: Record<Fonts, { heading: Typeface; body: Typeface }> = {
  modern: { heading: "sans", body: "sans" },
  editorial: { heading: "serif", body: "sans" },
  classic: { heading: "serif", body: "serif" },
  plain: { heading: "plain", body: "plain" },
  technical: { heading: "mono", body: "sans" },
};
/** The typefaces a theme has until the presentation chooses its own. */
export const THEME_FONTS: Record<Theme, Fonts> = {
  light: "modern",
  dark: "modern",
  contrast: "modern",
  warm: "editorial",
  forest: "editorial",
  ocean: "modern",
  berry: "editorial",
  slate: "modern",
  citrus: "modern",
  dusk: "modern",
};
const channels = (colour: string) =>
  [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16));
/** `share` of one colour in another. */
export function mixColours(colour: string, into: string, share: number): string {
  const ground = channels(into);
  const mixed = channels(colour).map((value, at) =>
    Math.round(value * share + (ground[at] as number) * (1 - share))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${mixed.join("")}`;
}
/** How well one colour shows on another, from 1 to 21, as WCAG counts it. */
export function contrast(a: string, b: string): number {
  const light = (colour: string) => {
    const [r = 0, g = 0, blue = 0] = channels(colour).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  };
  const [high, low] = [light(a), light(b)].sort((one, other) => other - one) as [number, number];
  return (high + 0.05) / (low + 0.05);
}
/** The contrast small text needs. */
const READABLE = 4.5;
/** Whether text is a colour as presentations write it: `#` and six hexadecimal digits. */
export const isColour = (text: string | undefined): text is string =>
  text !== undefined && /^#[0-9a-f]{6}$/i.test(text);

export type DeckLook = Pick<Deck, "theme" | "fonts" | "accent">;
/**
 * A presentation's colours, with its own accent where it has one. An accent too close to the
 * paper is moved towards the colour of the text until links and numbers in it can be read.
 */
export function deckPalette({ theme, accent: own }: DeckLook): Palette {
  const palette = PALETTES[theme];
  if (!isColour(own)) return palette;
  let accent = own.toLowerCase();
  for (let share = 0.95; contrast(accent, palette.paper) < READABLE; share -= 0.05)
    accent = mixColours(own, palette.ink, share);
  const onAccent =
    contrast("#ffffff", accent) >= contrast("#000000", accent) ? "#ffffff" : "#000000";
  return { ...palette, accent, onAccent, soft: mixColours(accent, palette.paper, 0.12) };
}
export const deckFonts = ({ theme, fonts }: DeckLook) => FONT_PAIRS[fonts ?? THEME_FONTS[theme]];
/** Accents that suit every theme, besides any colour of one's own. */
export const ACCENTS = [
  ["Teal", "#0f766e"],
  ["Blue", "#2457c5"],
  ["Purple", "#7a3fc0"],
  ["Pink", "#c2256b"],
  ["Red", "#c43329"],
  ["Orange", "#c2590f"],
  ["Green", "#2f7d32"],
  ["Grey", "#5b6472"],
] as const;
/** The rest of the accent set that PowerPoint asks a theme for, used by charts added there. */
export const EXTRA_ACCENTS = ["#7c3aed", "#059669", "#d97706", "#dc2626", "#0891b2"] as const;

/** Fixed colours for words and highlights. They stay with the text when the theme changes. */
export const TEXT_COLOURS = {
  Black: PALETTES.contrast.paper,
  Charcoal: "#374151",
  Slate: ACCENTS[7][1],
  Grey: "#9ca3af",
  Silver: "#d1d5db",
  White: PALETTES.contrast.ink,
  Red: ACCENTS[4][1],
  Orange: ACCENTS[5][1],
  Green: ACCENTS[6][1],
  Teal: ACCENTS[0][1],
  Blue: ACCENTS[1][1],
  Purple: ACCENTS[2][1],
  Pink: "#e63972",
  Amber: "#ffa726",
  Lime: "#9bce33",
  Turquoise: "#26c6b8",
  "Sky blue": "#42a5f5",
  Violet: "#a878ef",
  Rose: "#ffbbcb",
  Yellow: "#fff176",
  Mint: "#b6f0bf",
  Aqua: "#a4f2ec",
  "Ice blue": "#b9dfff",
  Lilac: "#e1ccff",
} as const;
