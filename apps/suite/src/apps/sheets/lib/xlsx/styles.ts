// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { IBorderData, IStyleData } from "@univerjs/core";
import { children } from "./common";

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
 * accents 1–6, hyperlink, followed hyperlink). A workbook's own theme part is not read,
 * so custom themes fall back to these colours.
 */
const THEME =
  "ffffff 000000 e7e6e6 44546a 4472c4 ed7d31 a5a5a5 ffc000 5b9bd5 70ad47 0563c1 954f72".split(" ");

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

type Font = Pick<IStyleData, "bl" | "it" | "ul" | "cl">;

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
 * A `#rrggbb` colour from an Excel colour element. Indexed and theme colours use the
 * standard palettes; automatic, system and unreadable colours are left unset.
 */
function readColor(element: Element | undefined): string | undefined {
  if (!element) return undefined;
  const rgb = element.getAttribute("rgb");
  let hex: string | undefined;
  if (rgb !== null) hex = /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(rgb) ? rgb.slice(-6) : undefined;
  else if (element.hasAttribute("indexed")) hex = INDEXED[Number(element.getAttribute("indexed"))];
  else if (element.hasAttribute("theme")) hex = THEME[Number(element.getAttribute("theme"))];
  if (!hex) return undefined;
  return `#${tinted(hex.toLowerCase(), Number(element.getAttribute("tint") ?? 0))}`;
}

/** `<b/>` and `<b val="1"/>` are on; `val="0"`, `false` and (for underline) `none` are off. */
function flag(parent: Element, name: string): boolean {
  const element = children(parent, name)[0];
  return element !== undefined && !/^(?:0|false|none)$/i.test(element.getAttribute("val") ?? "");
}

function readFont(font: Element): Font {
  const result: Font = {};
  if (flag(font, "b")) result.bl = 1;
  if (flag(font, "i")) result.it = 1;
  if (flag(font, "u")) result.ul = { s: 1 };
  const color = children(font, "color")[0];
  // Dark 1 is the default text colour: leaving it unset keeps text readable in dark mode.
  const defaultText = color?.getAttribute("theme") === "1" && !color.hasAttribute("tint");
  const rgb = defaultText ? undefined : readColor(color);
  if (rgb) result.cl = { rgb };
  return result;
}

/** Only solid fills carry a colour Sheets can show; patterns and gradients are dropped. */
function readFill(fill: Element): string | undefined {
  const pattern = children(fill, "patternFill")[0];
  if (pattern?.getAttribute("patternType") !== "solid") return undefined;
  return readColor(children(pattern, "fgColor")[0]);
}

function readBorder(border: Element): IBorderData | undefined {
  const result: IBorderData = {};
  for (const [name, key] of SIDES) {
    const side = children(border, name)[0];
    const style = BORDER_STYLES.indexOf(side?.getAttribute("style") ?? "") + 1;
    if (!side || style === 0) continue;
    result[key] = { s: style, cl: { rgb: readColor(children(side, "color")[0]) ?? BLACK } };
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Fonts, fills and borders of a styles part, indexed the way `cellXfs` refers to them. */
export interface Looks {
  readonly fonts: Font[];
  readonly fills: (string | undefined)[];
  readonly borders: (IBorderData | undefined)[];
}

export function readLooks(styles: Document): Looks {
  return {
    fonts: children(styles, "fonts", "font").map(readFont),
    fills: children(styles, "fills", "fill").map(readFill),
    borders: children(styles, "borders", "border").map(readBorder),
  };
}

/** A cell format with its size in characters, counted against the import's text limit. */
export interface CellFormat {
  readonly style: IStyleData;
  readonly size: number;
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
  if (!format && !styled) return undefined;
  return {
    style: format ? { n: { pattern: format }, ...look } : look,
    size: (format?.length ?? 0) + (styled ? JSON.stringify(look).length : 0),
  };
}

/** A per-cell copy, so cells never share one mutable style object. */
export function copyStyle(style: IStyleData): IStyleData {
  const copy: IStyleData = { ...style };
  if (style.n) copy.n = { ...style.n };
  if (style.ul) copy.ul = { ...style.ul };
  if (style.cl) copy.cl = { ...style.cl };
  if (style.bg) copy.bg = { ...style.bg };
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
function writeColor(value: unknown): string | undefined {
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
    const underline = style.ul?.s === 1;
    const font = StyleSheetWriter.intern(
      this.fonts,
      `<font>${style.bl === 1 ? "<b/>" : ""}${style.it === 1 ? "<i/>" : ""}${underline ? "<u/>" : ""}<sz val="11"/>${colorXml(writeColor(style.cl?.rgb))}<name val="Calibri"/></font>`,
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
    const border = bordered
      ? StyleSheetWriter.intern(this.borders, `<border>${sides}<diagonal/></border>`, 0)
      : 0;
    const id =
      format === 0 && font === 0 && fill === 0 && border === 0
        ? 0
        : StyleSheetWriter.intern(
            this.xfs,
            `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}/>`,
            1,
          );
    this.cache.set(style, id);
    return id;
  }

  /** The body of `xl/styles.xml` (without the XML declaration). */
  xml(namespace: string, escapeXml: (value: string) => string): string {
    const list = (name: string, items: string[]) =>
      `<${name} count="${items.length}">${items.join("")}</${name}>`;
    const formats = [...this.patterns].map(
      ([pattern, id]) => `<numFmt numFmtId="${163 + id}" formatCode="${escapeXml(pattern)}"/>`,
    );
    return `<styleSheet xmlns="${namespace}">${list("numFmts", formats)}${list("fonts", [...this.fonts.keys()])}${list("fills", [DEFAULT_FILLS[0], DEFAULT_FILLS[1], ...this.fills.keys()])}${list("borders", [...this.borders.keys()])}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list("cellXfs", [DEFAULT_XF, ...this.xfs.keys()])}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}
