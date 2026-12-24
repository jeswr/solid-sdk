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

/**
 * The colours a person can give to cells. They are kept in the workbook and in its Excel file, so
 * they are fixed values that stay the same in every theme. Null leaves a cell with its own colour.
 */
export const CELL_FILLS = {
  "No fill": null,
  Yellow: "#fff2cc",
  Green: "#d9ead3",
  Blue: "#cfe2f3",
  Purple: "#e0d7f0",
  Pink: "#f9d5df",
  Red: "#f4cccc",
  Orange: "#fce5cd",
  Grey: "#d9d9d9",
  Black: "#1f1f1f",
} as const;
export const CELL_INKS = {
  Automatic: null,
  Black: "#000000",
  Grey: "#666666",
  Red: "#c00000",
  Orange: "#b45f06",
  Green: "#256d1b",
  Blue: "#1155cc",
  Purple: "#674ea7",
  Pink: "#a61c5c",
  White: "#ffffff",
} as const;
