// AUTHORED-BY Claude Opus 5.6
/** A cell as it goes on paper: its text in runs, and how it looks. */
import {
  CellValueType,
  CustomRangeType,
  getColorStyle,
  type IBorderData,
  type IColorStyle,
  type IDocumentData,
  type IStyleData,
  type ITextStyle,
  type Nullable,
  numfmt,
} from "@univerjs/core";
import { validLink } from "../hyperlinks";
import { webPicture } from "../pictures";
import type { ShownCell } from "./source";

/** The engine's own defaults: 11 point Arial, black, two pixels from the sides and bottom. */
const FONT = "Arial";
const SIZE = 11;
export const INK = `#${"000000"}`;
const PADDING = { t: 0, r: 2, b: 2, l: 2 };
const LINK = "var(--info)";

export interface TextLook {
  font: string;
  /** In points. */
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  colour: string;
  raised?: "sub" | "super";
}
export interface Run {
  text: string;
  look: TextLook;
  link?: string;
}
export interface CellPicture {
  source: string;
  width: number;
  height: number;
}
/** How wide a text is on one line, and how high a line is, in pixels. */
export type Measure = (text: string, look: TextLook) => { width: number; height: number };

export interface PrintCell {
  runs: Run[];
  text: string;
  look: TextLook;
  /** Numbers and true or false stay in their own cell. */
  value: boolean;
  align: "left" | "center" | "right" | "justify";
  valign: "top" | "middle" | "bottom";
  wrap: "overflow" | "clip" | "wrap";
  /** In degrees, clockwise. */
  angle: number;
  /** Down the cell instead of across it. */
  stacked: boolean;
  padding: { t: number; r: number; b: number; l: number };
  fill?: string;
  borders: IBorderData;
  pictures: CellPicture[];
  /** Text beside it stops here. */
  blocks: boolean;
  checkbox?: boolean;
  chip?: string;
  bar?: NonNullable<ShownCell["bar"]>;
  icon?: string;
}

export const colourOf = (colour: Nullable<IColorStyle>): string | undefined =>
  getColorStyle(colour) ?? undefined;

/** The part of a style that its text has, over what is around it. */
function lookOf(style: ITextStyle | IStyleData, base: TextLook): TextLook {
  const raised = style.va === 2 ? "sub" : style.va === 3 ? "super" : undefined;
  return {
    font: style.ff || base.font,
    size: style.fs || base.size,
    bold: style.bl === undefined ? base.bold : style.bl === 1,
    italic: style.it === undefined ? base.italic : style.it === 1,
    underline: style.ul?.s === undefined ? base.underline : style.ul.s === 1,
    strike: style.st?.s === undefined ? base.strike : style.st.s === 1,
    colour: colourOf(style.cl) ?? base.colour,
    ...(raised && { raised }),
  };
}

const BASE: TextLook = {
  font: FONT,
  size: SIZE,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  colour: INK,
};

/** Rich text: its paragraphs as lines, each piece with its own look and link. */
function richRuns(document: IDocumentData, base: TextLook): Run[] {
  const body = document.body;
  // The engine ends every text with a paragraph mark and an end mark.
  const stream = (body?.dataStream ?? "").replace(/\r?\n?$/, "");
  const links = (body?.customRanges ?? []).flatMap((range) => {
    const url =
      range.rangeType === CustomRangeType.HYPERLINK
        ? validLink(String(range.properties?.url ?? ""))
        : null;
    return url ? [{ ...range, url }] : [];
  });
  const styles = body?.textRuns ?? [];
  const runs: (Run & { style: unknown })[] = [];
  let index = 0;
  for (const part of stream) {
    const at = index;
    index += part.length;
    const letter = part === "\r" ? "\n" : part;
    // Marks around links and pictures, which nobody sees.
    if (letter < " " && letter !== "\n" && letter !== "\t") continue;
    const style = styles.find(({ st, ed }) => at >= st && at < ed)?.ts;
    const link = links.find(({ startIndex, endIndex }) => at >= startIndex && at <= endIndex)?.url;
    const last = runs.at(-1);
    if (last && last.style === style && last.link === link) {
      last.text += letter;
      continue;
    }
    const look = lookOf(style ?? {}, link ? { ...base, colour: LINK, underline: true } : base);
    runs.push({ text: letter, look, style, ...(link && { link }) });
  }
  return runs.map(({ style: _, ...run }) => run);
}

/** Pictures inside the cell. Only those held in the file: see `pictures.ts`. */
function picturesOf(document: IDocumentData): CellPicture[] {
  return Object.values(document.drawings ?? {}).flatMap((drawing) => {
    const { source, docTransform } = drawing as {
      source?: string;
      docTransform?: { size?: { width?: number; height?: number } };
    };
    const { width, height } = docTransform?.size ?? {};
    return source && width && height && webPicture({ source }) === undefined
      ? [{ source, width, height }]
      : [];
  });
}

/** What the engine shows for a plain value. */
function plainText({ v, t }: ShownCell["data"]): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean" || (t === CellValueType.BOOLEAN && typeof v === "number"))
    return v ? "TRUE" : "FALSE";
  return t === CellValueType.BOOLEAN ? String(v).toUpperCase() : String(v);
}

const HORIZONTAL = ["left", "left", "center", "right", "justify", "justify", "justify"] as const;

export function printCell(shown: ShownCell): PrintCell {
  const { data, style } = shown;
  const look = lookOf(style, BASE);
  const number =
    data.t === CellValueType.NUMBER || (!data.t && typeof data.v === "number" && !data.p);
  const yesNo = data.t === CellValueType.BOOLEAN && !data.p;
  const whole = data.linkUrl ? validLink(data.linkUrl) : null;
  const text = plainText(data);
  const runs = shown.hideValue
    ? []
    : data.p
      ? richRuns(data.p, look)
      : text
        ? [
            whole
              ? { text, look: { ...look, colour: LINK, underline: true }, link: whole }
              : { text, look },
          ]
        : [];
  const stacked = style.tr?.v === 1;
  const angle = stacked ? 0 : (style.tr?.a ?? 0);
  const box = shown.checkbox !== undefined;
  const natural =
    stacked || box
      ? "center"
      : (angle > 0 && angle !== 90) || angle === -90
        ? "right"
        : number
          ? "right"
          : yesNo
            ? "center"
            : "left";
  const pictures = data.p ? picturesOf(data.p) : [];
  const fill = colourOf(style.bg);
  return {
    runs,
    text: runs.map((run) => run.text).join(""),
    look,
    value: number || yesNo,
    align: style.ht ? HORIZONTAL[style.ht] : natural,
    valign: style.vt === 1 ? "top" : style.vt === 2 || (box && !style.vt) ? "middle" : "bottom",
    wrap: style.tb === 3 ? "wrap" : style.tb === 2 ? "clip" : "overflow",
    angle,
    stacked,
    padding: {
      t: style.pd?.t ?? PADDING.t,
      r: style.pd?.r ?? PADDING.r,
      b: style.pd?.b ?? PADDING.b,
      l: style.pd?.l ?? PADDING.l,
    },
    ...(fill && { fill }),
    borders: style.bd ?? {},
    pictures,
    blocks: runs.length > 0 || pictures.length > 0 || shown.blocks === true,
    ...(shown.checkbox !== undefined && { checkbox: shown.checkbox }),
    ...(shown.chip && { chip: shown.chip }),
    ...(shown.bar && { bar: shown.bar }),
    ...(shown.icon && { icon: shown.icon }),
  };
}

const plain = (pattern: string | undefined) => !pattern || /^general$/i.test(pattern);

/**
 * A number that its column is too narrow for: shorter if it has no format of its own, or else
 * the row of # that the sheet shows.
 */
export function fitNumber(
  { data, style }: ShownCell,
  look: TextLook,
  width: number,
  measure: Measure,
): string {
  const text = plainText(data);
  const wide = (candidate: string) => measure(candidate, look).width;
  const general = plain(style.n?.pattern);
  // The sheet leaves room for one more digit where it could still round the number.
  const room = width - (general ? wide("0") : 0);
  if (width <= 0 || wide(text) <= room) return text;
  if (general) {
    let best = "";
    for (let places = 0; places < 15; places++) {
      const shorter = numfmt.format(
        places ? `0.${"#".repeat(places)}E+00` : "0E+00",
        Number(data.v),
      );
      if (wide(shorter) > room) break;
      best = shorter;
    }
    if (best) return best;
    if (Math.abs(Number(data.v)) < 1 && wide("0") < width) return "0";
  }
  return "#".repeat(Math.max(1, Math.floor(width / wide("#"))));
}
