// AUTHORED-BY Claude Opus 5.6
import type { PageSetup } from "./page-setup";

/** Paper as it stands upright, in millimetres. */
export const PAPERS = {
  a4: { label: "A4", width: 210, height: 297 },
  letter: { label: "Letter", width: 215.9, height: 279.4 },
  legal: { label: "Legal", width: 215.9, height: 355.6 },
  a3: { label: "A3", width: 297, height: 420 },
  a5: { label: "A5", width: 148, height: 210 },
  b5: { label: "B5", width: 176, height: 250 },
  tabloid: { label: "Tabloid", width: 279.4, height: 431.8 },
  executive: { label: "Executive", width: 184.15, height: 266.7 },
} as const satisfies Record<string, { label: string; width: number; height: number }>;
export type PaperName = keyof typeof PAPERS;
export const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
export type Side = (typeof SIDES)[number];
export type Margins = Record<`margin${Side}`, number>;

const SMALLEST = 50;
const LARGEST = 1000;
/** What is always left for the words, whatever two people chose at once. */
export const LEAST_ROOM = 20;
/** Two places keep an inch and its quarters exact, and Word's twentieths of a point too. */
export const millimetres = (value: number) => Math.round(value * 100) / 100;

/** The upright size of a named paper, or of one of its own, written like `120x200`. */
export function paperSize(paper: unknown): { width: number; height: number } | undefined {
  if (typeof paper !== "string") return undefined;
  if (Object.hasOwn(PAPERS, paper)) {
    const { width, height } = PAPERS[paper as PaperName];
    return { width, height };
  }
  const [, width, height] =
    /^(\d+(?:\.\d{1,2})?)x(\d+(?:\.\d{1,2})?)$/.exec(paper)?.map(Number) ?? [];
  if (!width || !height || width < SMALLEST || height > LARGEST || width > height) return undefined;
  return { width, height };
}
/** The setting for paper of this size, by name when it is within a millimetre of one we know. */
export function paperOf(across: number, down: number): Pick<PageSetup, "paper" | "landscape"> {
  // Tenths: Word counts in twentieths of a point, and the size stays the same there and back.
  const [width, height] = [Math.min(across, down), Math.max(across, down)].map(
    (length) => Math.round(length * 10) / 10,
  ) as [number, number];
  const name = Object.entries(PAPERS).find(
    ([, known]) => Math.abs(known.width - width) < 1 && Math.abs(known.height - height) < 1,
  )?.[0];
  const paper = name ?? `${width}x${height}`;
  if (!paperSize(paper)) return {};
  return { paper, ...(across > down ? { landscape: true } : {}) };
}

export const marginsOf = (top: number, right = top, bottom = top, left = right): Margins => ({
  marginTop: top,
  marginRight: right,
  marginBottom: bottom,
  marginLeft: left,
});
export const NORMAL_MARGIN = 25.4;
export const MARGIN_PRESETS = {
  normal: { label: "Normal", margins: marginsOf(NORMAL_MARGIN) },
  medium: { label: "Medium", margins: marginsOf(20) },
  narrow: { label: "Narrow", margins: marginsOf(12.7) },
  wide: { label: "Wide", margins: marginsOf(NORMAL_MARGIN, 50.8) },
} as const;
export type MarginPreset = keyof typeof MARGIN_PRESETS;
export const marginPreset = (margins: Margins) =>
  (Object.keys(MARGIN_PRESETS) as MarginPreset[]).find((name) =>
    SIDES.every(
      (side) => MARGIN_PRESETS[name].margins[`margin${side}`] === margins[`margin${side}`],
    ),
  );

/** How documents print that were made before there was a choice. */
const EARLIER: PaperSettings = { paper: "a4", ...marginsOf(20) };
export type PaperSettings = { paper: string; landscape?: true } & Margins;
/** The paper settings of a document, with the ones it prints with when nobody has set any. */
export function paperSettings(setup: PageSetup): PaperSettings {
  if (!setup.paper) return EARLIER;
  return {
    paper: setup.paper,
    ...(setup.landscape ? { landscape: true } : {}),
    ...(Object.fromEntries(
      SIDES.map((side) => [`margin${side}`, setup[`margin${side}`] ?? NORMAL_MARGIN]),
    ) as Margins),
  };
}

export interface Sheet extends Margins {
  width: number;
  height: number;
}
/** Margins that leave no room are made smaller together. */
function fitMargins(size: number, one: number, other: number): [number, number] {
  const scale = Math.min(1, (size - LEAST_ROOM) / (one + other || 1));
  return [one * scale, other * scale];
}
/** The sheet a document is printed on, in millimetres. */
export function sheetOf(setup: PageSetup): Sheet {
  const settings = paperSettings(setup);
  const upright = paperSize(settings.paper) ?? PAPERS.a4;
  const [width, height] = settings.landscape
    ? [upright.height, upright.width]
    : [upright.width, upright.height];
  const [marginTop, marginBottom] = fitMargins(height, settings.marginTop, settings.marginBottom);
  const [marginLeft, marginRight] = fitMargins(width, settings.marginLeft, settings.marginRight);
  return { width, height, marginTop, marginRight, marginBottom, marginLeft };
}
export const leavesRoom = ({ paper, landscape, ...margins }: PaperSettings) => {
  const { width, height } = paperSize(paper) ?? PAPERS.a4;
  const [across, down] = landscape ? [height, width] : [width, height];
  return (
    margins.marginLeft + margins.marginRight <= across - LEAST_ROOM &&
    margins.marginTop + margins.marginBottom <= down - LEAST_ROOM
  );
};

/** Space between two sheets on the screen, in pixels of the page. */
export const SHEET_GAP = 24;
/** Browsers lay out in 64ths of a pixel: whole ones keep the hundredth sheet under its words. */
export const pixels = (mm: number) => Math.round((mm / 25.4) * 96 * 64) / 64;
/** Lengths of a sheet on the screen, in pixels. */
export function sheetPixels(setup: PageSetup) {
  const sheet = sheetOf(setup);
  const [top, right, bottom, left] = SIDES.map((side) => pixels(sheet[`margin${side}`])) as [
    number,
    number,
    number,
    number,
  ];
  const height = pixels(sheet.height);
  return {
    width: pixels(sheet.width),
    height,
    top,
    right,
    bottom,
    left,
    pitch: height + SHEET_GAP,
  };
}

/** Where Letter is the everyday paper, by the regions of the Unicode locale data. */
const LETTER = new Set("US CA MX PH PR GU VI AS MP BZ CL CO CR GT NI PA SV VE".split(" "));
const INCHES = new Set(["US", "LR", "PR", "GU", "VI", "AS", "MP"]);
/** The person's region: the first language that names one, or where the first is most spoken. */
export function region(languages: readonly string[] = navigator.languages): string | undefined {
  const locales = languages.flatMap((language) => {
    try {
      return [new Intl.Locale(language)];
    } catch {
      return [];
    }
  });
  return locales.find((locale) => locale.region)?.region ?? locales[0]?.maximize().region;
}
/** What a new document starts with. */
export const newPaper = (where = region()): PageSetup => ({
  paper: where && LETTER.has(where) ? "letter" : "a4",
  ...marginsOf(NORMAL_MARGIN),
});

export interface Unit {
  label: "cm" | "in";
  mm: number;
}
export const unitFor = (where = region()): Unit =>
  where && INCHES.has(where) ? { label: "in", mm: 25.4 } : { label: "cm", mm: 10 };
/** A length without needless zeros, with the reader's own decimal mark. */
export const formatLength = (mm: number, unit: Unit, locale?: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(
    mm / unit.mm,
  );
/** Read the digits shown by NumberFormat, including a margin pasted from
 * another locale. Han decimal uses ideographs outside the decimal digit class. */
function lengthSymbol(symbol: string): string {
  if (symbol === "," || symbol === "٫") return ".";
  const han = "〇一二三四五六七八九".indexOf(symbol);
  if (han >= 0) return String(han);
  if (!/\p{Decimal_Number}/u.test(symbol)) return symbol;
  // Unicode decimal digits come in ordered sets of ten. Some sets touch.
  const point = symbol.codePointAt(0) as number;
  let first = point;
  while (/\p{Decimal_Number}/u.test(String.fromCodePoint(first - 1))) first--;
  return String((point - first) % 10);
}

/** A typed length in millimetres. Grouping and signs are not part of a margin. */
export function parseLength(text: string, unit: Unit): number | undefined {
  const length = text.trim().replace(/[^0-9.]/gu, lengthSymbol);
  const match = /^(\d+\.?\d*|\.\d+)\s*(mm|cm|in|")?$/i.exec(length);
  if (!match) return undefined;
  const scale = { mm: 1, cm: 10, in: 25.4, '"': 25.4 };
  const suffix = (match[2]?.toLowerCase() ?? unit.label) as keyof typeof scale;
  return millimetres(Number(match[1]) * scale[suffix]);
}
