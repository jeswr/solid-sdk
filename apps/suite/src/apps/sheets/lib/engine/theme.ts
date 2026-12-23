// AUTHORED-BY Claude Opus 5.6
import { defaultTheme } from "@univerjs/presets";

/**
 * The spreadsheet engine in the suite's colours. It paints cells on a canvas, so it takes fixed
 * values rather than CSS variables: these are the Sheets green and the suite's neutrals (light
 * surfaces at the pale end, dark ones at the other) from suite-ui's `tokens.css`.
 */
export const sheetsTheme: typeof defaultTheme = {
  ...defaultTheme,
  primary: {
    50: "#e9faf3",
    100: "#d9f2e8",
    200: "#bbe6d6",
    300: "#96d8c0",
    400: "#63bfa1",
    500: "#209c7b",
    600: "#007759",
    700: "#005f48",
    800: "#034937",
    900: "#0d362a",
  },
  gray: {
    ...defaultTheme.gray,
    50: "#f5f3ef",
    100: "#edebe6",
    200: "#e0ded8",
    300: "#c7c4bd",
    400: "#98a0a5",
    500: "#737c82",
    600: "#4f5a61",
    700: "#2d373e",
    800: "#212a31",
    900: "#10171c",
  },
};
