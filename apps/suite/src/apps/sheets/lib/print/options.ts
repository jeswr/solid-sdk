// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** What somebody can choose about a print, and the paper it goes on. */

export const PAPERS = {
  a4: { label: "A4 (21 × 29.7 cm)", width: 210 / 25.4, height: 297 / 25.4 },
  letter: { label: "Letter (8.5 × 11 in)", width: 8.5, height: 11 },
  a3: { label: "A3 (29.7 × 42 cm)", width: 297 / 25.4, height: 420 / 25.4 },
  legal: { label: "Legal (8.5 × 14 in)", width: 8.5, height: 14 },
} as const;
export type PaperName = keyof typeof PAPERS;

/** In inches. */
export const MARGINS = {
  normal: { label: "Normal", size: 0.75 },
  narrow: { label: "Narrow", size: 0.25 },
  wide: { label: "Wide", size: 1 },
} as const;
export type MarginName = keyof typeof MARGINS | "custom";
export const SIDES = { top: "Top", bottom: "Bottom", left: "Left", right: "Right" } as const;
export type MarginSide = keyof typeof SIDES;

/** Millimetres. Keep the text as typed until all four sides fit the paper. */
export function readMargin(text: string) {
  const value = text.trim().replace(",", ".");
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Number(value) : Number.NaN;
}

export const MIN_SCALE = 10;
export const MAX_SCALE = 400;

export interface PrintOptions {
  what: "sheet" | "workbook" | "selection";
  paper: PaperName;
  landscape: boolean;
  scale: "normal" | "width" | "page" | "custom";
  /** For `custom`. */
  percent: number;
  margins: MarginName;
  customMargins: Record<MarginSide, string>;
  gridlines: boolean;
  repeatFrozen: boolean;
  pageNumbers: boolean;
  workbookName: boolean;
  sheetName: boolean;
  date: boolean;
}

/** Where office paper is Letter. Everywhere else it is A4. */
const LETTER = /^(US|CA|MX|PH|CL|CO|VE|CR|DO|GT|HN|NI|PA|PR|SV)$/;

export function localPaper(locale: string | undefined): PaperName {
  const { region } = new Intl.Locale(
    locale ?? new Intl.DateTimeFormat().resolvedOptions().locale,
  ).maximize();
  return LETTER.test(region ?? "") ? "letter" : "a4";
}

export const defaultOptions = (locale: string | undefined): PrintOptions => ({
  what: "sheet",
  paper: localPaper(locale),
  landscape: false,
  scale: "normal",
  percent: 100,
  margins: "normal",
  customMargins: { top: "19.05", bottom: "19.05", left: "19.05", right: "19.05" },
  gridlines: true,
  repeatFrozen: true,
  pageNumbers: true,
  workbookName: false,
  sheetName: false,
  date: false,
});

/** A percentage that can be printed, or undefined while what is typed isn't one. */
export function readPercent(text: string): number | undefined {
  const percent = /^\s*\d+\s*%?\s*$/.test(text) ? Number.parseInt(text, 10) : Number.NaN;
  return percent >= MIN_SCALE && percent <= MAX_SCALE ? percent : undefined;
}
