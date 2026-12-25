// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { IBorderData, IStyleData } from "@univerjs/core";
import { children, elements, xml } from "./common";

/** Excel's legacy indexed palette (0–63). 64 and 65 are system colours and stay unset. */
const INDEXED =
  `000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff
800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff
000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99
3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333`.split(
    /\s+/,
  );

/**
 * The default Office theme, in `theme` attribute order (light 1, dark 1, light 2, dark 2,
 * accents 1–6, hyperlink, followed hyperlink), for a workbook without a theme of its own.
 */
const THEME =
  "ffffff 000000 e7e6e6 44546a 4472c4 ed7d31 a5a5a5 ffc000 5b9bd5 70ad47 0563c1 954f72".split(" ");
/** The same colours in the order a theme part lists them. */
const THEME_PART =
  "lt1 dk1 lt2 dk2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink".split(" ");

/** The colours that a workbook's theme and indexed colours stand for. */
interface Palette {
  readonly theme: readonly (string | undefined)[];
  readonly indexed: readonly (string | undefined)[];
}

function readPalette(styles: Document, theme: Document | undefined): Palette {
  const scheme = theme?.getElementsByTagNameNS("*", "clrScheme")[0];
  const custom = elements(styles, "indexedColors")[0];
  const own = custom ? children(custom, "rgbColor") : [];
  const hex = (value: string | null | undefined) =>
    value && /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(value)
      ? value.slice(-6).toLowerCase()
      : undefined;
  return {
    theme: THEME.map((fallback, index) => {
      const slot = [...(scheme?.children ?? [])].find(
        (child) => child.localName === THEME_PART[index],
      )?.firstElementChild;
      return hex(slot?.getAttribute("lastClr") ?? slot?.getAttribute("val")) ?? fallback;
    }),
    // A workbook's own palette may list only its first colours.
    indexed: INDEXED.map((fallback, index) => hex(own[index]?.getAttribute("rgb")) ?? fallback),
  };
}

/** Excel border style names in Univer's `BorderStyleTypes` order, starting at 1. */
const BORDER_STYLES = [
  "thin",
  "hair",
  "dotted",
  "dashed",
  "dashDot",
  "dashDotDot",
  "double",
  "medium",
  "mediumDashed",
  "mediumDashDot",
  "mediumDashDotDot",
  "slantDashDot",
  "thick",
];

/** Excel's automatic border colour, as the engine stores colours (a file format value, not a UI token). */
const BLACK = `#${"000000"}`;

const SIDES = [
  ["left", "l"],
  ["right", "r"],
  ["top", "t"],
  ["bottom", "b"],
] as const;
type Side = (typeof SIDES)[number][1];

type Font = Pick<IStyleData, "bl" | "it" | "ul" | "st" | "cl" | "fs" | "ff">;

/** Lighten (positive) or darken (negative) one channel by an Excel tint. */
function tinted(hex: string, tint: number): string {
  if (!Number.isFinite(tint) || tint === 0) return hex;
  const amount = Math.max(-1, Math.min(1, tint));
  let result = "";
  for (let i = 0; i < 6; i += 2) {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16);
    const value = amount < 0 ? channel * (1 + amount) : channel + (255 - channel) * amount;
    result += Math.round(value).toString(16).padStart(2, "0");
  }
  return result;
}

/**
 * A `#rrggbb` colour from an Excel colour element. Automatic, system and unreadable colours
 * are left unset.
 */
function readColor(element: Element | undefined, palette: Palette): string | undefined {
  if (!element) return undefined;
  const rgb = element.getAttribute("rgb");
  let hex: string | undefined;
  if (rgb !== null) hex = /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(rgb) ? rgb.slice(-6) : undefined;
  else if (element.hasAttribute("indexed"))
    hex = palette.indexed[Number(element.getAttribute("indexed"))];
  else if (element.hasAttribute("theme"))
    hex = palette.theme[Number(element.getAttribute("theme"))];
  if (!hex) return undefined;
  return `#${tinted(hex.toLowerCase(), Number(element.getAttribute("tint") ?? 0))}`;
}

/** `<b/>` and `<b val="1"/>` are on; `val="0"`, `false` and (for underline) `none` are off. */
function flag(parent: Element, name: string): boolean {
  const element = children(parent, name)[0];
  return element !== undefined && !/^(?:0|false|none)$/i.test(element.getAttribute("val") ?? "");
}

const fontSize = (font: Element | undefined) =>
  Number((font && children(font, "sz")[0]?.getAttribute("val")) ?? Number.NaN);
const fontName = (font: Element | undefined) =>
  font &&
  (children(font, "name")[0] ?? children(font, "rFont")[0])?.getAttribute("val")?.slice(0, 64);

/** A font's settings. The workbook's usual size and typeface are left out, as its default. */
function readFont(font: Element, palette: Palette, usual: Element | undefined): Font {
  const result: Font = {};
  if (flag(font, "b")) result.bl = 1;
  if (flag(font, "i")) result.it = 1;
  if (flag(font, "u")) result.ul = { s: 1 };
  if (flag(font, "strike")) result.st = { s: 1 };
  const size = fontSize(font);
  // Excel's largest text is 409 points.
  if (size > 0 && size <= 409 && size !== fontSize(usual)) result.fs = size;
  const name = fontName(font);
  if (name && usual && name !== fontName(usual)) result.ff = name;
  const color = children(font, "color")[0];
  // Dark 1 is the default text colour: leaving it unset keeps text readable in dark mode.
  const defaultText = color?.getAttribute("theme") === "1" && !color.hasAttribute("tint");
  const rgb = defaultText ? undefined : readColor(color, palette);
  if (rgb) result.cl = { rgb };
  return result;
}

/** Only solid fills carry a colour Sheets can show; patterns and gradients are dropped. */
function readFill(fill: Element, palette: Palette): string | undefined {
  const pattern = children(fill, "patternFill")[0];
  if (pattern?.getAttribute("patternType") !== "solid") return undefined;
  return readColor(children(pattern, "fgColor")[0], palette);
}

function readBorder(border: Element, palette: Palette): IBorderData | undefined {
  const result: IBorderData = {};
  for (const [name, key] of SIDES) {
    const side = children(border, name)[0];
    const style = BORDER_STYLES.indexOf(side?.getAttribute("style") ?? "") + 1;
    if (!side || style === 0) continue;
    result[key] = {
      s: style,
      cl: { rgb: readColor(children(side, "color")[0], palette) ?? BLACK },
    };
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Fonts, fills and borders of a styles part, indexed the way `cellXfs` refers to them. */
export interface Looks {
  readonly fonts: Font[];
  readonly fills: (string | undefined)[];
  readonly borders: (IBorderData | undefined)[];
  /** The looks that conditional formatting gives to matching cells. */
  readonly differential: IStyleData[];
  readonly color: (element: Element) => string | undefined;
}

/** A conditional format's look. Its fill colour is the pattern's background, unlike a cell's. */
function readDifferential(dxf: Element, palette: Palette): IStyleData {
  const font = children(dxf, "font")[0];
  const pattern = children(dxf, "fill", "patternFill")[0];
  const border = children(dxf, "border")[0];
  const kind = pattern?.getAttribute("patternType") ?? "solid";
  const fill =
    pattern && kind === "solid"
      ? (readColor(children(pattern, "bgColor")[0], palette) ??
        readColor(children(pattern, "fgColor")[0], palette))
      : undefined;
  const bd = border && readBorder(border, palette);
  return {
    ...(font ? readFont(font, palette, undefined) : {}),
    ...(fill ? { bg: { rgb: fill } } : {}),
    ...(bd ? { bd } : {}),
  };
}

export function readLooks(styles: Document, theme?: Document): Looks {
  const palette = readPalette(styles, theme);
  const fonts = children(styles, "fonts", "font");
  return {
    fonts: fonts.map((font) => readFont(font, palette, fonts[0])),
    fills: children(styles, "fills", "fill").map((fill) => readFill(fill, palette)),
    borders: children(styles, "borders", "border").map((border) => readBorder(border, palette)),
    differential: children(styles, "dxfs", "dxf").map((dxf) => readDifferential(dxf, palette)),
    color: (element) => readColor(element, palette),
  };
}

const HORIZONTAL: Record<string, number> = {
  left: 1,
  center: 2,
  centerContinuous: 2,
  right: 3,
  justify: 4,
  distributed: 4,
};
const VERTICAL: Record<string, number> = { top: 1, center: 2, justify: 2, distributed: 2 };

/** Excel's indents are about as wide as three spaces; the engine keeps them as padding. */
const INDENT = 9;
/** The engine's own distance between a cell's edge and its text. */
const PADDING = 2;

/** Excel turns text up by 1 to 90, down by 91 to 180, and 255 puts one letter under another. */
function readRotation(value: number): IStyleData["tr"] | undefined {
  if (value === 255) return { a: 0, v: 1 };
  if (!(value > 0 && value <= 180)) return undefined;
  return { a: value <= 90 ? -value : value - 90 };
}
function writeRotation(tr: IStyleData["tr"]): number {
  if (tr?.v === 1) return 255;
  const angle = Math.max(-90, Math.min(90, Math.round(Number(tr?.a) || 0)));
  return angle > 0 ? 90 + angle : -angle;
}

/** Where text sits in its cell and whether it wraps. Excel's defaults are left unset. */
function readAlignment(xf: Element): IStyleData {
  const alignment = children(xf, "alignment")[0];
  const ht = HORIZONTAL[alignment?.getAttribute("horizontal") ?? ""];
  const vt = VERTICAL[alignment?.getAttribute("vertical") ?? ""];
  const tr = readRotation(Number(alignment?.getAttribute("textRotation")));
  const indent = Number(alignment?.getAttribute("indent"));
  return {
    ...(ht ? { ht } : {}),
    ...(vt ? { vt } : {}),
    ...(alignment && /^(?:1|true)$/.test(alignment.getAttribute("wrapText") ?? "")
      ? { tb: 3 }
      : {}),
    ...(tr ? { tr } : {}),
    ...(indent > 0 && indent <= 250
      ? { pd: { [ht === HORIZONTAL.right ? "r" : "l"]: PADDING + indent * INDENT } }
      : {}),
  };
}

/** A cell format with its size in characters, counted against the import's text limit. */
export interface CellFormat {
  readonly style: IStyleData;
  readonly size: number;
  /** The number format shows a day, month or year, so the number counts days. */
  readonly date: boolean;
}

/** Whether a number format shows a calendar date, not only a time of day. */
export function isDatePattern(pattern: string): boolean {
  return /[dy]|m{3}/i.test(pattern.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, ""));
}

/** The Univer style of one `cellXfs` entry, or undefined when it has nothing to carry. */
export function xfStyle(
  pattern: string | undefined,
  looks: Looks,
  xf: Element,
): CellFormat | undefined {
  const id = (name: string) => Number(xf.getAttribute(name) ?? 0);
  const look: IStyleData = { ...looks.fonts[id("fontId")] };
  const bg = looks.fills[id("fillId")];
  if (bg) look.bg = { rgb: bg };
  const bd = looks.borders[id("borderId")];
  if (bd) look.bd = bd;
  const format = pattern && pattern !== "General" ? pattern : undefined;
  const styled = Object.keys(look).length > 0;
  const placed = readAlignment(xf);
  if (!format && !styled && Object.keys(placed).length === 0) return undefined;
  return {
    style: { ...(format ? { n: { pattern: format } } : {}), ...look, ...placed },
    // Placement is a few short numbers a cell, bounded by the cell limit.
    size: (format?.length ?? 0) + (styled ? JSON.stringify(look).length : 0),
    date: format !== undefined && isDatePattern(format),
  };
}

/** A per-cell copy, so cells never share one mutable style object. */
export function copyStyle(style: IStyleData): IStyleData {
  const copy: IStyleData = { ...style };
  if (style.n) copy.n = { ...style.n };
  if (style.ul) copy.ul = { ...style.ul };
  if (style.st) copy.st = { ...style.st };
  if (style.cl) copy.cl = { ...style.cl };
  if (style.bg) copy.bg = { ...style.bg };
  if (style.tr) copy.tr = { ...style.tr };
  if (style.pd) copy.pd = { ...style.pd };
  if (style.bd) {
    copy.bd = {};
    for (const [, key] of SIDES) {
      const side = style.bd[key];
      if (side) copy.bd[key] = { s: side.s, cl: { ...side.cl } };
    }
  }
  return copy;
}

/** `AARRGGBB` for a CSS hex or rgb()/rgba() colour, or undefined for anything else. */
export function writeColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short)
    return `FF${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const long = /^#([0-9a-f]{6})$/i.exec(text);
  if (long) return `FF${long[1]}`.toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,[^)]*)?\)$/i.exec(text);
  if (!rgb) return undefined;
  const channels = rgb.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return undefined;
  return `FF${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

const colorXml = (argb: string | undefined, name = "color") =>
  argb ? `<${name} rgb="${argb}"/>` : "";

const DEFAULT_FONT = '<font><sz val="11"/><name val="Calibri"/></font>';
/** The first typeface of a CSS font list, without quotes. */
const typeface = (value: unknown) =>
  typeof value === "string" ? value.split(",")[0]?.replace(/["']/g, "").trim().slice(0, 31) : "";
/** A font as Excel's schema orders it. */
const fontXml = (style: IStyleData, size: number | "", name: string) =>
  `<font>${style.bl === 1 ? "<b/>" : ""}${style.it === 1 ? "<i/>" : ""}${style.st?.s === 1 ? "<strike/>" : ""}${style.ul?.s === 1 ? "<u/>" : ""}${size === "" ? "" : `<sz val="${size}"/>`}${colorXml(writeColor(style.cl?.rgb))}${name ? `<name val="${xml(name)}"/>` : ""}</font>`;
const HORIZONTAL_NAMES = ["", "left", "center", "right", "justify", "justify", "distributed"];
const VERTICAL_NAMES = ["", "top", "center"];

function alignmentXml(style: IStyleData): string {
  const padding = (style.ht === HORIZONTAL.right ? style.pd?.r : style.pd?.l) ?? 0;
  const indent = Math.min(250, Math.max(0, Math.round((padding - PADDING) / INDENT)));
  // Excel indents only text that has a side to keep to.
  const horizontal = HORIZONTAL_NAMES[style.ht ?? 0] || (indent ? "left" : "");
  const rotation = writeRotation(style.tr);
  const vertical = VERTICAL_NAMES[style.vt ?? 0];
  const attributes = `${horizontal ? ` horizontal="${horizontal}"` : ""}${vertical ? ` vertical="${vertical}"` : ""}${rotation ? ` textRotation="${rotation}"` : ""}${style.tb === 3 ? ' wrapText="1"' : ""}${indent ? ` indent="${indent}"` : ""}`;
  return attributes && `<alignment${attributes}/>`;
}
const DEFAULT_FILLS = [
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
] as const;
const DEFAULT_XF = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';

/** Collects the distinct cell formats of a workbook and writes them as `styles.xml`. */
export class StyleSheetWriter {
  private readonly patterns = new Map<string, number>();
  private readonly fonts = new Map<string, number>([[DEFAULT_FONT, 0]]);
  private readonly fills = new Map<string, number>();
  private readonly borders = new Map<string, number>([["<border/>", 0]]);
  private readonly xfs = new Map<string, number>();
  private readonly dxfs = new Map<string, number>();
  private readonly cache = new WeakMap<object, number>();

  private static intern(map: Map<string, number>, key: string, first: number): number {
    let id = map.get(key);
    if (id === undefined) {
      id = map.size + first;
      map.set(key, id);
    }
    return id;
  }

  /** The `s` attribute for a cell style; 0 is the default format. */
  id(style: IStyleData | null | undefined): number {
    if (!style || typeof style !== "object") return 0;
    const cached = this.cache.get(style);
    if (cached !== undefined) return cached;
    const pattern = style.n?.pattern;
    // Excel rejects number formats longer than 255 characters.
    const format =
      pattern && pattern.length <= 255
        ? 163 + StyleSheetWriter.intern(this.patterns, pattern, 1)
        : 0;
    // A size Excel can show; anything else falls back to the default.
    const size = Number(style.fs) >= 1 && Number(style.fs) <= 409 ? Number(style.fs) : 11;
    const font = StyleSheetWriter.intern(
      this.fonts,
      fontXml(style, size, typeface(style.ff) || "Calibri"),
      0,
    );
    const background = writeColor(style.bg?.rgb);
    const fill = background
      ? StyleSheetWriter.intern(
          this.fills,
          `<fill><patternFill patternType="solid">${colorXml(background, "fgColor")}<bgColor indexed="64"/></patternFill></fill>`,
          2,
        )
      : 0;
    const sides = this.sides(style);
    const border = sides
      ? StyleSheetWriter.intern(this.borders, `<border>${sides}<diagonal/></border>`, 0)
      : 0;
    const alignment = alignmentXml(style);
    const id =
      format === 0 && font === 0 && fill === 0 && border === 0 && !alignment
        ? 0
        : StyleSheetWriter.intern(
            this.xfs,
            `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}${alignment ? ` applyAlignment="1">${alignment}</xf>` : "/>"}`,
            1,
          );
    this.cache.set(style, id);
    return id;
  }

  /** The four sides of a border, or nothing when no side has a line. */
  private sides(style: IStyleData): string {
    let sides = "";
    let bordered = false;
    for (const [name, key] of SIDES) {
      const side = style.bd?.[key as Side];
      const kind = side ? BORDER_STYLES[side.s - 1] : undefined;
      if (kind) bordered = true;
      sides += kind
        ? `<${name} style="${kind}">${colorXml(writeColor(side?.cl?.rgb) ?? "FF000000")}</${name}>`
        : `<${name}/>`;
    }
    return bordered ? sides : "";
  }

  /** The number of a conditional format's look. */
  dxf(style: IStyleData | undefined): number | undefined {
    if (!style) return undefined;
    const font = fontXml(style, "", "");
    const background = writeColor(style.bg?.rgb);
    const sides = this.sides(style);
    return StyleSheetWriter.intern(
      this.dxfs,
      `<dxf>${font === "<font></font>" ? "" : font}${background ? `<fill><patternFill patternType="solid">${colorXml(background, "fgColor")}${colorXml(background, "bgColor")}</patternFill></fill>` : ""}${sides ? `<border>${sides}</border>` : ""}</dxf>`,
      0,
    );
  }

  /** The body of `xl/styles.xml` (without the XML declaration). */
  xml(namespace: string, escapeXml: (value: string) => string): string {
    const list = (name: string, items: string[]) =>
      `<${name} count="${items.length}">${items.join("")}</${name}>`;
    const formats = [...this.patterns].map(
      ([pattern, id]) => `<numFmt numFmtId="${163 + id}" formatCode="${escapeXml(pattern)}"/>`,
    );
    return `<styleSheet xmlns="${namespace}">${list("numFmts", formats)}${list("fonts", [...this.fonts.keys()])}${list("fills", [DEFAULT_FILLS[0], DEFAULT_FILLS[1], ...this.fills.keys()])}${list("borders", [...this.borders.keys()])}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list("cellXfs", [DEFAULT_XF, ...this.xfs.keys()])}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${this.dxfs.size ? list("dxfs", [...this.dxfs.keys()]) : ""}</styleSheet>`;
  }
}
