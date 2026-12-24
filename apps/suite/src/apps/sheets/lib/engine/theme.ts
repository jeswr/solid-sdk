// AUTHORED-BY Claude Opus 5.6
import { SHEET_PALETTE } from "@jeswr/solid-sheets";
import { defaultTheme } from "@univerjs/presets";

/** The spreadsheet engine in the suite's colours. */
export const sheetsTheme: typeof defaultTheme = {
  ...defaultTheme,
  primary: SHEET_PALETTE.primary,
  gray: { ...defaultTheme.gray, ...SHEET_PALETTE.gray },
};
