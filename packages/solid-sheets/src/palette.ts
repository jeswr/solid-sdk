// AUTHORED-BY Claude Opus 5.6
/**
 * Colours for spreadsheet engines that paint cells on a canvas and so take fixed values, not CSS
 * variables: the Sheets green, and neutrals from light surfaces to dark ones.
 */
export const SHEET_PALETTE = {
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
} as const;
