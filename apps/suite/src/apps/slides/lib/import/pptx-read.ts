// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Reads a PowerPoint file (ECMA-376 PresentationML) as a presentation, whoever wrote it:
 * PowerPoint, Google Slides, Keynote, LibreOffice or Slides itself.
 *
 * What comes in: slide order, titles, text with its lists, bold, italic, strikethrough, code and
 * links, tables, the words of diagrams, two columns, speaker notes, hidden slides, the shape of the
 * slides, pictures with their crop and description, and for what is placed freely, its groups and the
 * entrances Slides knows. Everything else is counted in `skipped`, to
 * be told to the person.
 *
 * A slide's words and its one picture are laid out as Slides does it. With several pictures, where
 * each thing is belongs to what the slide says: its pictures, words, shapes and lines then stay
 * where they were, as objects placed freely. What Slides itself placed freely always does. Reading happens in memory: nothing is requested from the network, whatever the file
 * points at, and nothing is written.
 */
import {
  type Deck,
  decodeDeck,
  newDeck,
  newSlide,
  PALETTES,
  type Slide,
  type SlideObject,
} from "@jeswr/solid-slides";
import { type Box, SLIDE_WIDTH, slideHeight } from "../design";
import { withoutLoneGroups } from "../groups";
import { readLookName } from "../look";
import { lineBetween, type Point, SHAPES, type Shape, type ThemeColour, whole } from "../objects";
import { PICTURE_LIMIT } from "../picture-files";
import { ENTRANCE_PRESETS, THEME_SLOTS } from "../pptx";
import {
  type BlockNote,
  blockNote,
  INK_NOTE,
  OWN_PICTURE_NOTE,
  readGroupNote,
  readPlacedNote,
  TABLE_SCALE,
} from "../pptx-text";
import type { Entrance } from "../reveal";
import { UNTITLED } from "../templates";
import { isSlideLink, type TextMark, type TextNode } from "../text/markdown";
import { joinTable, type Span } from "../text/table";
import type { Crop } from "./crop";
import { ImportFileError, type Skipped, type SkippedKind, skip } from "./files";
import {
  damaged,
  type OfficePackage,
  openPackage,
  type Relation,
  resolvePart,
  tooLarge,
} from "./package";
import { type ImportedParagraph, paragraphsToMarkdown, plainText, withoutBold } from "./text";

export const MAX_SLIDES = 500;
/** Letters in all slides together: what a presentation can still be saved with. */
export const MAX_TEXT = 1_000_000;
export const MAX_PICTURE_BYTES = 200 * 1024 * 1024;

export interface ImportedPicture {
  name: string;
  file: Blob;
  /** The edges its author hid. */
  crop?: Crop;
}
export interface ImportedDeck {
  deck: Deck;
  /** The picture for a slide, or for an object on one, by its identifier. They may share one. */
  pictures: Map<string, ImportedPicture>;
  skipped: Skipped;
}

// Transitional and Strict files differ in their namespaces and nothing else read here, so
// elements go by their local names.
const kids = (node: Element | undefined, name: string) =>
  [...(node?.children ?? [])].filter((child) => child.localName === name);
const kid = (node: Element | undefined, ...path: string[]) =>
  path.reduce<Element | undefined>((at, name) => kids(at, name)[0], node);
const all = (node: Element | undefined, name: string) => [
  ...(node?.getElementsByTagNameNS("*", name) ?? []),
];
/** An attribute that refers to a relationship, such as `r:embed`. */
const reference = (node: Element | undefined, name: string) =>
  [...(node?.attributes ?? [])].find(
    (attribute) => attribute.localName === name && attribute.namespaceURI,
  )?.value;
const number = (node: Element | undefined, name: string, otherwise = 0) =>
  Number(node?.getAttribute(name) ?? otherwise) || otherwise;
const isOn = (value: string | null | undefined) => value === "1" || value === "true";

/** How the space inside a group maps to the slide. */
interface Space {
  x: number;
  y: number;
  sx: number;
  sy: number;
}
const SLIDE: Space = { x: 0, y: 0, sx: 1, sy: 1 };
function boxOf(transform: Element | undefined, space: Space): Box | undefined {
  const offset = kid(transform, "off");
  if (!offset) return undefined;
  const extent = kid(transform, "ext");
  return {
    x: space.x + number(offset, "x") * space.sx,
    y: space.y + number(offset, "y") * space.sy,
    w: number(extent, "cx") * space.sx,
    h: number(extent, "cy") * space.sy,
  };
}
function groupSpace(group: Element, space: Space): Space {
  const transform = kid(group, "grpSpPr", "xfrm");
  const box = boxOf(transform, space);
  if (!box) return space;
  const from = kid(transform, "chOff");
  const extent = kid(transform, "chExt");
  const scale = (shown: number, inside: number) => (shown && inside ? shown / inside : 1);
  const sx = scale(box.w, number(extent, "cx"));
  const sy = scale(box.h, number(extent, "cy"));
  return { x: box.x - number(from, "x") * sx, y: box.y - number(from, "y") * sy, sx, sy };
}

/** The entrance a step of PowerPoint's animations gives, if it is one Slides knows. */
function entranceFrom(step: Element): Entrance | undefined {
  if (step.getAttribute("presetClass") !== "entr") return undefined;
  const id = number(step, "presetID");
  // Its other zoom fades as well.
  if (id === 53) return "grow";
  const [name] =
    Object.entries(ENTRANCE_PRESETS).find(
      ([, preset]) =>
        preset.id === id &&
        // Something can fly in from any side, and only one of them is a rise.
        (id !== ENTRANCE_PRESETS.rise.id || preset.subtype === number(step, "presetSubtype")),
    ) ?? [];
  return name as Entrance | undefined;
}
const TITLES = ["title", "ctrTitle"];
/** Placeholders filled in by PowerPoint itself: the date, the slide's number. */
const AUTOMATIC = ["dt", "sldNum", "hdr", "sldImg"];
/** A layout or master: where the placeholders of the slides that use it sit, and their lists. */
interface Sheet {
  type: string;
  placeholders: { mark: Element; shape: Element }[];
  /** A master's own text styles. */
  styles: Element | undefined;
  parent: Sheet | undefined;
}
const markOf = (shape: Element) =>
  [...shape.children]
    .filter((child) => /^nv/.test(child.localName))
    .map((child) => kid(child, "nvPr", "ph"))[0];
/** Turned off in PowerPoint's Selection Pane. */
const isHidden = (shape: Element) =>
  [...shape.children].some(
    (child) => /^nv/.test(child.localName) && isOn(kid(child, "cNvPr")?.getAttribute("hidden")),
  );
const isTitle = (mark: Element) => TITLES.includes(mark.getAttribute("type") ?? "");
/** The shapes a placeholder takes its place and look from, nearest first. */
function inherited(mark: Element, sheet: Sheet | undefined): Element[] {
  if (!sheet) return [];
  const index = mark.getAttribute("idx");
  const own =
    sheet.placeholders.find((entry) => index && entry.mark.getAttribute("idx") === index) ??
    sheet.placeholders.find(
      (entry) => entry.mark.getAttribute("type") === mark.getAttribute("type"),
    ) ??
    sheet.placeholders.find((entry) => isTitle(entry.mark) === isTitle(mark));
  return [...(own ? [own.shape] : []), ...inherited(own?.mark ?? mark, sheet.parent)];
}

const CODE_FONT = /courier|consolas|menlo|monaco|mono\b|source code/i;
/** What a paragraph starts with, from its own properties or the nearest style that says. */
function markerFrom(sources: readonly (Element | undefined)[]): ImportedParagraph["marker"] {
  for (const source of sources)
    for (const child of source?.children ?? []) {
      if (child.localName === "buNone") return undefined;
      if (child.localName === "buAutoNum") return { start: number(child, "startAt", 1) };
      if (child.localName === "buChar" || child.localName === "buBlip") return "bullet";
    }
  return undefined;
}

type MarkedParagraph = ImportedParagraph & {
  row?: {
    header: boolean;
    stops: Element[];
    merges: Map<number, { span: number; height: number }>;
  };
};
/** What Slides' own export noted about a paragraph that PowerPoint has no word for. */
function blockOf(
  look: Element | undefined,
): Pick<MarkedParagraph, "heading" | "quote" | "rule" | "row"> {
  const noted = kids(kid(look, "extLst"), "ext").map((note) => note.getAttribute("uri") ?? "");
  const has = (name: BlockNote) => noted.includes(blockNote(name));
  const heading = ([1, 2, 3] as const).find((level) => has(`heading-${level}`));
  const header = has("table-head");
  const merges = new Map<number, { span: number; height: number }>();
  for (const note of noted) {
    const size = /^solid-slides:merge-(\d+)-([1-9]\d*)x([1-9]\d*)$/.exec(note);
    if (size) merges.set(Number(size[1]), { span: Number(size[2]), height: Number(size[3]) });
  }
  return {
    ...(header || has("table-row")
      ? { row: { header, stops: kids(kid(look, "tabLst"), "tab"), merges } }
      : {}),
    ...(heading ? { heading } : {}),
    ...(has("quote") ? { quote: true } : {}),
    ...(has("rule") ? { rule: true } : {}),
  };
}

const PICTURE_TYPES: [type: string, extension: string, signature: RegExp][] = [
  ["image/png", "png", /^\x89PNG/],
  ["image/jpeg", "jpg", /^\xff\xd8\xff/],
  ["image/gif", "gif", /^GIF8/],
  ["image/webp", "webp", /^RIFF[\s\S]{4}WEBP/],
];

/** Some apps describe a picture by its file's name, which tells a listener nothing. */
const FILE_NAME = /^\S+\.(?:png|jpe?g|gif|webp|bmp|tiff?|svg)$/i;

/** The edges hidden by a crop, given in thousandths of a percent; undefined when there are none. */
function cropOf(edges: Element | undefined): Crop | undefined {
  const side = (name: string) => Math.max(0, number(edges, name)) / 100_000;
  const crop = { left: side("l"), top: side("t"), right: side("r"), bottom: side("b") };
  const { left, top, right, bottom } = crop;
  // A crop that leaves nothing is a mistake in the file.
  if (left + right >= 1 || top + bottom >= 1) return undefined;
  return left || top || right || bottom ? crop : undefined;
}

/** Where something is and what it looks like, for when it stays there. */
interface Placed {
  /** Its turn in the pile, the lowest first. */
  order: number;
  /** Missing for what the file gives no place. */
  object?: SlideObject | undefined;
  /** Slides placed it there itself. */
  noted?: boolean;
}
interface TextShape extends Placed {
  mark: Element | undefined;
  box: Box | undefined;
  paragraphs: ImportedParagraph[];
}
interface PictureShape extends Placed {
  path: string;
  alt: string;
  area: number;
  crop: Crop | undefined;
  /** The slide's own picture, moved from where its layout puts it. */
  own?: boolean;
}
/** More than this many things on one slide are arranged as text instead. */
export const MAX_PLACED = 200;
const PRESETS = new Map<string, Shape>([
  ...(Object.entries(SHAPES) as [Shape, { preset: string }][])
    .filter(([shape]) => shape !== "arrow")
    .map(([shape, { preset }]): [string, Shape] => [preset, shape]),
  ["straightConnector1", "line"],
]);
const SLOTS = new Map(
  Object.entries(THEME_SLOTS).map(([name, slot]) => [slot, name as ThemeColour]),
);
/** What a master's colour map says where it says nothing unusual. */
const THEME_NAMES: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
const EMU_PER_POINT = 12700;
const isDark = (colour: string) =>
  [1, 3, 5].reduce(
    (sum, at, index) =>
      sum + Number.parseInt(colour.slice(at, at + 2), 16) * ([0.3, 0.59, 0.11][index] as number),
    0,
  ) < 140;
const identity = (shape: Element) =>
  kid(
    [...shape.children].find(({ localName }) => /^nv/.test(localName)),
    "cNvPr",
  );
const notesOf = (shape: Element) =>
  kids(kid(identity(shape), "extLst"), "ext").map((note) => note.getAttribute("uri") ?? "");
const nameOf = (shape: Element) => identity(shape)?.getAttribute("name") ?? "";
const OBJECT_NAMES = new Set<string>([
  ...Object.values(SHAPES).map(({ label }) => label),
  "Text box",
  "Picture",
  "Table",
]);
const hasText = ({ paragraphs }: Pick<TextShape, "paragraphs">) =>
  paragraphs.some(({ nodes, table }) => table || plainText(nodes).trim());
const plainShape = ({ paragraphs }: TextShape) =>
  paragraphs.map(({ nodes }) => plainText(nodes)).join("\n");

/** The share of a slide below which a picture beside a table is left out. */
const LOGO = 0.08;
/** More cells than this can't be read on a slide, and a file could claim millions. */
export const MAX_CELLS = 2_000;
/** The most points, or lines between them, that a diagram is read with. */
export const MAX_POINTS = 2_000;
interface ReadCell {
  paragraphs: ImportedParagraph[];
  align: "center" | "right" | undefined;
  /** How many columns it covers. */
  span: number;
  height: number;
  /** Covered by a cell to its left or above it. */
  covered: boolean;
}
const saysSomething = ({ paragraphs }: ReadCell) =>
  paragraphs.some(({ nodes }) => plainText(nodes).trim());
/**
 * A table as the slide keeps it: every row as long, each cell its lines of text. Rows merged into
 * one cell at the top or bottom are a caption, and become text above or below.
 */
function tableOf(
  read: readonly ReadCell[][],
  width: number,
  stops?: Element[],
  explicitHeader = true,
): ImportedParagraph[] {
  // With an explicit heading row or joins across rows the whole grid matters.
  // Otherwise keep the established treatment of captions and redundant columns.
  const whole = explicitHeader || read.some((row) => row.some((cell) => cell.height > 1));
  const caption = (row: readonly ReadCell[] | undefined) =>
    !whole &&
    width > 1 &&
    row?.[0]?.span === width &&
    row.slice(1).every((cell) => cell.covered && !saysSomething(cell));
  let first = 0;
  let last = read.length;
  while (caption(read[first])) first++;
  while (last > first && caption(read[last - 1])) last--;
  const words = (rows: readonly ReadCell[][]) =>
    rows.flatMap((cells) => (cells[0] as ReadCell).paragraphs);
  const rows = read.slice(first, last);
  // Merging the same cells in every row makes them one column.
  const columns = Array.from({ length: width }, (_, x) => x).filter(
    (x) =>
      whole || rows.some((cells) => cells[x] && (!cells[x].covered || saysSomething(cells[x]))),
  );
  const aligned =
    stops?.map((stop) => ALIGNED[stop.getAttribute("algn") ?? ""]) ??
    columns.map((x) => {
      const filled = rows.slice(1).flatMap((cells) => {
        const cell = cells[x];
        return cell && saysSomething(cell) ? [cell.align] : [];
      });
      return (["center", "right"] as const).find(
        (side) => filled.filter((align) => align === side).length * 2 > filled.length,
      );
    });
  const spans: Span[] = [];
  const grid = rows.map((cells, y) =>
    columns.map((x, column) => {
      const cell = cells[x];
      if (cell && !cell.covered && (cell.span > 1 || cell.height > 1)) {
        const colspan =
          columns.length === width
            ? cell.span
            : columns.filter((at) => at >= x && at < x + cell.span).length;
        if (colspan > 1 || cell.height > 1)
          spans.push({ x: column, y, colspan, rowspan: cell.height });
      }
      const lines = (cells[x]?.paragraphs ?? []).filter(({ nodes }) => plainText(nodes).trim());
      const align = aligned[column];
      /** The last number given at each level of the cell's lists. */
      const numbers: (number | undefined)[] = [];
      // A cell can't hold a list, so a bullet or number becomes part of its line.
      const sign = ({ marker, level }: ImportedParagraph) => {
        numbers.length = level + 1;
        const last = numbers[level];
        numbers[level] =
          typeof marker === "object" ? (last === undefined ? marker.start : last + 1) : undefined;
        return typeof marker === "object"
          ? `${numbers[level]}. `
          : marker && lines.length > 1
            ? "• "
            : "";
      };
      return {
        type: y ? "tableCell" : "tableHeader",
        ...(align ? { attrs: { align } } : {}),
        content: lines.map((line) => {
          const text = sign(line);
          return {
            type: "paragraph",
            content: [
              ...(text ? [{ type: "text", text }] : []),
              ...(y ? line.nodes : line.nodes.map(withoutBold)),
            ],
          };
        }),
      };
    }),
  );
  // The physical cells win over metadata if a covered position has acquired words.
  const table = joinTable(grid, spans) ?? (joinTable(grid, []) as TextNode);
  return [
    ...words(read.slice(0, first)),
    ...(rows.length ? [{ nodes: [], level: 0, table }] : []),
    ...words(read.slice(last)),
  ];
}
const ALIGNED: Record<string, "center" | "right"> = { ctr: "center", r: "right" };

/** Read the actual runs, even when a PowerPoint edit has joined several into one. */
function tabCells({ nodes, row }: MarkedParagraph, width: number): ReadCell[] {
  const cells: TextNode[][] = [];
  let cell: TextNode[] = [];
  for (const node of nodes) {
    if (!node.text?.includes("\t")) cell.push(node);
    else {
      for (const [index, text] of node.text.split("\t", width + 2).entries()) {
        if (index) {
          if ((!cells.length && cell.length) || cells.length >= width) return [];
          cell = [];
          cells.push(cell);
        }
        if (text) cell.push({ ...node, text });
      }
    }
  }
  return cells.map((nodes, x) => ({
    paragraphs: [{ nodes, level: 0 }],
    align: undefined,
    ...((row as NonNullable<MarkedParagraph["row"]>).merges.get(x) ?? { span: 1, height: 1 }),
    covered: false,
  }));
}

/** Only put cells back together when the marked rows and the visible columns agree. */
function readRows(
  lines: MarkedParagraph[],
  note: (kind: SkippedKind) => void,
): ImportedParagraph[] {
  const result: ImportedParagraph[] = [];
  for (let at = 0; at < lines.length; ) {
    const first = lines[at] as MarkedParagraph;
    if (!first.row) {
      result.push(first);
      at++;
      continue;
    }
    let end = at + 1;
    while (lines[end]?.row?.header === false) end++;
    const rows = lines.slice(at, end);
    const { stops, header } = first.row;
    const width = stops.length;
    const cells =
      header && width && rows.length * width <= MAX_CELLS
        ? rows.map((row) => tabCells(row, width))
        : [];
    if (cells.length && cells.every((row) => row.length === width))
      result.push(...tableOf(cells, width, stops));
    else {
      note("table");
      for (const row of rows) {
        for (const node of row.nodes) if (node.text) node.text = node.text.replaceAll("\t", " ");
        result.push(row);
      }
    }
    at = end;
  }
  return result;
}

class PresentationReader {
  readonly skipped: Skipped = new Map();
  readonly pictures = new Map<string, ImportedPicture>();
  private sheets = new Map<string, Sheet>();
  private media = new Map<string, ImportedPicture | SkippedKind>();
  private cuts = new Map<string, ImportedPicture>();
  private pictureBytes = 0;
  private letters = 0;
  constructor(
    private file: OfficePackage,
    /** Whether Slides made the file, whose layouts are then taken at their word. */
    private own: boolean,
  ) {}

  /** A theme's colours by their names, such as `accent1`. */
  private palette = new Map<string, Map<string, string>>();
  private themeColour(master: string | undefined, name: string): string | undefined {
    const path = master && this.related(master, "theme");
    if (!path || this.file.size(path) === undefined) return undefined;
    let colours = this.palette.get(path);
    if (!colours) {
      const scheme = all(this.file.xml(path), "clrScheme")[0];
      colours = new Map(
        [...(scheme?.children ?? [])].map((entry) => {
          const [colour] = entry.children;
          return [
            entry.localName,
            colour?.getAttribute("lastClr") ?? colour?.getAttribute("val") ?? "",
          ];
        }),
      );
      this.palette.set(path, colours);
    }
    return colours.get(THEME_NAMES[name] ?? name);
  }

  private sheet(path: string): Sheet {
    const known = this.sheets.get(path);
    if (known) return known;
    const root = this.file.xml(path);
    const master = this.related(path, "slideMaster");
    const sheet: Sheet = {
      type: root.getAttribute("type") ?? "",
      placeholders: all(root, "sp").flatMap((shape) => {
        const mark = markOf(shape);
        return mark ? [{ mark, shape }] : [];
      }),
      styles: kid(root, "txStyles"),
      parent: master ? this.sheet(master) : undefined,
    };
    this.sheets.set(path, sheet);
    return sheet;
  }
  /** The part of one type that another part refers to. */
  private related(path: string, type: string): string | undefined {
    for (const relation of this.file.relations(path).values())
      if (relation.type === type && !relation.external) return resolvePart(path, relation.target);
  }

  private count(text: string) {
    this.letters += text.length;
    if (this.letters > MAX_TEXT) throw tooLarge();
  }
  private nodes(
    paragraph: Element,
    relations: Map<string, Relation>,
    note: (kind: SkippedKind) => void,
    tabs = false,
  ): TextNode[] {
    return [...paragraph.children].flatMap((run): TextNode[] => {
      if (run.localName === "br") return [{ type: "hardBreak" }];
      if (run.localName !== "r" && run.localName !== "fld") return [];
      const text = (kid(run, "t")?.textContent ?? "").replace(/\s/g, (space) =>
        space === "\u00a0" || (tabs && space === "\t") ? space : " ",
      );
      if (!text) return [];
      this.count(text);
      const look = kid(run, "rPr");
      const marks: TextMark[] = [];
      const id = reference(kid(look, "hlinkClick"), "id");
      if (id !== undefined) {
        const target = relations.get(id);
        if (target?.external && isSlideLink(target.target) && URL.canParse(target.target))
          marks.push({ type: "link", attrs: { href: target.target, title: null } });
        else note("link");
      }
      const fixed = (kind: string) => {
        const value = kid(look, kind, "srgbClr")?.getAttribute("val") ?? "";
        return /^[a-f0-9]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
      };
      const highlight = fixed("highlight");
      const ink = fixed("solidFill");
      if (highlight) marks.push({ type: "highlight", attrs: { colour: highlight } });
      if (
        ink &&
        (!this.own ||
          kids(kid(look, "extLst"), "ext").some((entry) => entry.getAttribute("uri") === INK_NOTE))
      )
        marks.push({ type: "textColour", attrs: { colour: ink } });
      if (isOn(look?.getAttribute("b"))) marks.push({ type: "bold" });
      if (isOn(look?.getAttribute("i"))) marks.push({ type: "italic" });
      if (/^(?:sng|dbl)Strike$/.test(look?.getAttribute("strike") ?? ""))
        marks.push({ type: "strike" });
      if (CODE_FONT.test(kid(look, "latin")?.getAttribute("typeface") ?? ""))
        marks.push({ type: "code" });
      return [{ type: "text", text, ...(marks.length ? { marks } : {}) }];
    });
  }
  /** The points of a diagram, each one level below the point it belongs to. */
  private diagram(path: string, note: (kind: SkippedKind) => void): ImportedParagraph[] {
    const model = this.file.size(path) === undefined ? undefined : this.file.xml(path);
    const listed = kids(kid(model, "ptLst"), "pt");
    const joined = kids(kid(model, "cxnLst"), "cxn");
    if (Math.max(listed.length, joined.length) > MAX_POINTS) return [];
    const points = new Map(listed.map((point) => [point.getAttribute("modelId"), point]));
    const below = new Map<string | null, Element[]>();
    for (const line of joined) {
      if (!/^(?:parOf)?$/.test(line.getAttribute("type") ?? "")) continue;
      const from = line.getAttribute("srcId");
      const others = below.get(from);
      if (others) others.push(line);
      else below.set(from, [line]);
    }
    const found: ImportedParagraph[] = [];
    const visit = (id: string | null, level: number) => {
      const lines = below.get(id) ?? [];
      // Each point is taken once, so a file that goes round in circles still ends.
      below.delete(id);
      for (const line of lines.sort((a, b) => number(a, "srcOrd") - number(b, "srcOrd"))) {
        const next = line.getAttribute("destId");
        const nodes = kids(kid(points.get(next), "t"), "p").flatMap((paragraph, at): TextNode[] => [
          ...(at ? [{ type: "text", text: " " }] : []),
          ...this.nodes(paragraph, new Map(), note),
        ]);
        const said = plainText(nodes).trim() !== "";
        if (said) found.push({ nodes, level, marker: "bullet" });
        visit(next, said ? Math.min(8, level + 1) : level);
      }
    };
    for (const [id, point] of points) if (point.getAttribute("type") === "doc") visit(id, 0);
    return found;
  }
  private notes(path: string): string {
    const notes = this.related(path, "notesSlide");
    if (!notes) return "";
    const body = all(this.file.xml(notes), "sp").find(
      (shape) => markOf(shape)?.getAttribute("type") === "body",
    );
    return kids(kid(body, "txBody"), "p")
      .map((paragraph) => plainText(this.nodes(paragraph, new Map(), () => {})))
      .join("\n");
  }
  /** A picture's bytes, read once however many slides show it, or why it can't be used. */
  private picture(path: string): ImportedPicture | SkippedKind {
    const known = this.media.get(path);
    if (known) return known;
    const load = (): ImportedPicture | SkippedKind => {
      const size = this.file.size(path);
      if (size === undefined) return "missingPicture";
      if (size > PICTURE_LIMIT || this.pictureBytes + size > MAX_PICTURE_BYTES)
        return "largePicture";
      const bytes = this.file.bytes(path);
      const start = String.fromCharCode(...bytes.subarray(0, 12));
      const found = PICTURE_TYPES.find(([, , signature]) => signature.test(start));
      if (!found) return "pictureType";
      this.pictureBytes += size;
      const [type, extension] = found;
      const name = path.replace(/^.*\//, "").replace(/\.[^.]*$/, "");
      return { name: `${name}.${extension}`, file: new Blob([bytes], { type }) };
    };
    const picture = load();
    this.media.set(path, picture);
    return picture;
  }

  /** One picture for each way it is cropped, so slides that show the same part share it. */
  private cropped(path: string, picture: ImportedPicture, crop: Crop): ImportedPicture {
    const key = `${path}|${Object.values(crop).join()}`;
    const known = this.cuts.get(key) ?? { ...picture, crop };
    this.cuts.set(key, known);
    return known;
  }

  slide(path: string, position: number, size: { w: number; h: number }): Slide {
    const root = this.file.xml(path);
    const relations = this.file.relations(path);
    const layoutPath = this.related(path, "slideLayout");
    const layout = layoutPath ? this.sheet(layoutPath) : undefined;
    const note = (kind: SkippedKind) => skip(this.skipped, kind, position + 1);
    const texts: TextShape[] = [];
    const shown: PictureShape[] = [];
    /** Shapes and lines without words. */
    const drawn: Placed[] = [];
    let order = 0;
    // Some editors keep the theme and the standard shape names, but discard extensions and
    // renumber the shapes. Only movable objects get a numbered name (e.g. "Table 100").
    const namedObject = (shape: Element) =>
      this.own && OBJECT_NAMES.has(/^(.+) [1-9]\d{2,}$/.exec(nameOf(shape))?.[1] ?? "");

    const master = layoutPath && this.related(layoutPath, "slideMaster");
    /** A colour from a fill, an outline or a style: the theme's by name in a file of our own. */
    const colourIn = (node: Element | undefined): string | undefined => {
      const [scheme] = all(node, "schemeClr");
      const [fixed] = all(node, "srgbClr");
      const name = scheme?.getAttribute("val") ?? "";
      const slot = this.own && scheme ? SLOTS.get(name as never) : undefined;
      if (slot) return slot;
      const value = fixed?.getAttribute("val") ?? (scheme && this.themeColour(master, name)) ?? "";
      return /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
    };
    /** What fills a shape, or colours its outline, unless the file says that nothing does. */
    const paint = (own: Element | undefined, style: Element | undefined): string | undefined => {
      if (kid(own, "noFill")) return undefined;
      const filled = kid(own, "solidFill") ?? kid(own, "gradFill");
      if (filled) return colourIn(filled);
      return number(style, "idx") ? colourIn(style) : undefined;
    };
    // The slide as large as it fits on one of ours, in the middle.
    const height = slideHeight(aspectOf(size));
    const scale = Math.min(SLIDE_WIDTH / size.w, height / size.h);
    const limit = (value: number) => Math.max(-20_000, Math.min(20_000, value || 0));
    const placeOf = ({ x, y, w, h }: Box) =>
      whole({
        x: limit(x * scale + (SLIDE_WIDTH - size.w * scale) / 2),
        y: limit(y * scale + (height - size.h * scale) / 2),
        width: limit(w * scale),
        height: limit(h * scale),
      });
    const placed = (
      shape: Element,
      transform: Element | undefined,
      box: Box | undefined,
    ): SlideObject | undefined => {
      if (!box) return undefined;
      const turn = Math.round(number(transform, "rot") / 60000) % 360;
      const flip = [isOn(transform?.getAttribute("flipH")), isOn(transform?.getAttribute("flipV"))];
      const properties = kid(shape, "spPr");
      const style = kid(shape, "style");
      const outline = kid(properties, "ln");
      const stroke = paint(outline, kid(style, "lnRef"));
      const width = number(outline, "w", EMU_PER_POINT) * scale;
      // Pictures have their own descriptions even when they become the slide's main picture.
      const alt = shape.localName !== "pic" && identity(shape)?.getAttribute("descr");
      if (alt) this.count(alt);
      return {
        id: crypto.randomUUID(),
        ...placeOf(box),
        ...(alt ? { alt } : {}),
        ...(turn ? { rotation: (turn + 360) % 360 } : {}),
        ...(flip[0] || flip[1]
          ? { flip: flip[0] && flip[1] ? "both" : flip[0] ? "horizontal" : "vertical" }
          : {}),
        ...(stroke ? { stroke, strokeWidth: Math.max(1, Math.min(60, Math.round(width))) } : {}),
      };
    };
    /** A shape's outline and fill, or undefined for one Slides has no drawing of. */
    const shaped = (shape: Element, object: SlideObject, box: boolean): SlideObject | undefined => {
      const properties = kid(shape, "spPr");
      const name = kid(properties, "prstGeom")?.getAttribute("prst") ?? "";
      const known = PRESETS.get(name);
      const fill = paint(properties, kid(shape, "style", "fillRef"));
      if (known === "line") return lineOf(shape, object);
      if (box && (!known || known === "rectangle") && !object.stroke)
        return { ...object, ...(fill ? { fill } : {}) };
      return known && { ...object, shape: known, ...(fill ? { fill } : {}) };
    };
    const lineOf = (shape: Element, object: SlideObject): SlideObject => {
      const outline = kid(shape, "spPr", "ln");
      const head = (end: string) => {
        const type = kid(outline, end)?.getAttribute("type") ?? "none";
        return type !== "none";
      };
      const { rotation = 0, flip, ...rest } = object;
      const angle = (rotation * Math.PI) / 180;
      const middle = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
      // A line keeps its two ends and no turn.
      const end = (far: boolean): Point => {
        const across = flip === "horizontal" || flip === "both" ? !far : far;
        const down = flip === "vertical" || flip === "both" ? !far : far;
        const x = (across ? 0.5 : -0.5) * object.width;
        const y = (down ? 0.5 : -0.5) * object.height;
        return {
          x: middle.x + x * Math.cos(angle) - y * Math.sin(angle),
          y: middle.y + x * Math.sin(angle) + y * Math.cos(angle),
        };
      };
      const back = head("headEnd") && !head("tailEnd");
      return {
        ...rest,
        ...lineBetween(end(back), end(!back)),
        shape: head("headEnd") || head("tailEnd") ? "arrow" : "line",
        stroke: rest.stroke ?? "ink",
      };
    };

    const addPicture = (
      shape: Element,
      fill: Element | undefined,
      box: Box | undefined,
      transform: Element | undefined,
    ) => {
      const blip = kid(fill, "blip");
      const id = reference(blip, "embed");
      const relation = id === undefined ? undefined : relations.get(id);
      if (!relation || relation.external) {
        note("missingPicture");
        return;
      }
      const name = all(shape, "cNvPr")[0];
      const alt = name?.getAttribute("descr") || name?.getAttribute("title") || "";
      this.count(alt);
      const notes = notesOf(shape);
      const object = placed(shape, transform, box);
      shown.push({
        order: order++,
        object,
        noted:
          !!object &&
          (notes.some((uri) => readPlacedNote(uri) !== undefined) || namedObject(shape)),
        own: notes.includes(OWN_PICTURE_NOTE),
        path: resolvePart(path, relation.target),
        alt: this.own ? alt : alt.replace(FILE_NAME, ""),
        area: box ? box.w * box.h : 0,
        crop: cropOf(kid(fill, "srcRect")),
      });
    };
    /** Paragraphs with their lists, from their own look or the nearest style that says. */
    const paragraphsOf = (
      body: Element | undefined,
      styles: readonly (Element | undefined)[],
    ): ImportedParagraph[] => {
      const lines = kids(body, "p").map((paragraph) => {
        const look = kid(paragraph, "pPr");
        const block = blockOf(look);
        const level = Math.min(8, Math.max(0, number(look, "lvl")));
        const marker = markerFrom([
          look,
          ...styles.map((style) => kid(style, `lvl${level + 1}pPr`)),
        ]);
        return {
          nodes: this.nodes(paragraph, relations, note, !!block.row),
          level,
          ...(marker ? { marker } : {}),
          ...block,
        };
      });
      return readRows(lines, note);
    };
    const addTable = (frame: Element, space: Space) => {
      const table = kid(frame, "graphic", "graphicData", "tbl");
      const rows = kids(table, "tr").map((row) => kids(row, "tc"));
      const width = Math.max(0, ...rows.map((cells) => cells.length));
      if (!width || rows.length * width > MAX_CELLS) {
        note("table");
        return;
      }
      const box = boxOf(kid(frame, "xfrm"), space);
      const read = rows.map((cells) =>
        cells.map((cell): ReadCell => {
          const body = kid(cell, "txBody");
          for (const _ of all(body, "oMath")) note("equation");
          return {
            paragraphs: paragraphsOf(body, [kid(body, "lstStyle")]),
            align: ALIGNED[kid(body, "p", "pPr")?.getAttribute("algn") ?? ""],
            span: number(cell, "gridSpan", 1),
            height: number(cell, "rowSpan", 1),
            covered: isOn(cell.getAttribute("hMerge")) || isOn(cell.getAttribute("vMerge")),
          };
        }),
      );
      const size = notesOf(frame)
        .map(readPlacedNote)
        .find((value) => value !== undefined);
      const object = placed(frame, undefined, box);
      const noted = size !== undefined || namedObject(frame);
      if (object && noted) {
        const points = number(all(frame, "rPr")[0], "sz", 1800) / 100;
        object.textSize =
          size ??
          Math.max(4, Math.min(400, Math.round((points * EMU_PER_POINT * scale) / TABLE_SCALE)));
      }
      // A table of one cell is commonly a box around some text. Keep a known table intact.
      const paragraphs =
        rows.length * width === 1 && !noted
          ? read.flat().flatMap(({ paragraphs }) => paragraphs)
          : tableOf(read, width, undefined, isOn(kid(table, "tblPr")?.getAttribute("firstRow")));
      texts.push({
        order: order++,
        object,
        noted,
        mark: undefined,
        box,
        paragraphs,
      });
    };
    /** A diagram's words as the list its author typed, or false when it can't be read. */
    const addDiagram = (frame: Element, space: Space): boolean => {
      const ids = kid(frame, "graphic", "graphicData", "relIds");
      const target = relations.get(String(reference(ids, "dm")));
      if (!target || target.external) return false;
      const paragraphs = this.diagram(resolvePart(path, target.target), note);
      if (!paragraphs.length) return false;
      note("diagramText");
      const box = boxOf(kid(frame, "xfrm"), space);
      texts.push({
        order: order++,
        object: placed(frame, undefined, box),
        mark: undefined,
        box,
        paragraphs,
      });
      return true;
    };
    /** Size, colour and direction of the words in a box, from its first line. */
    const textLook = (
      body: Element | undefined,
      styles: readonly (Element | undefined)[],
      noted: number | undefined,
      ground: string | undefined,
    ): Partial<SlideObject> => {
      const lines = kids(body, "p");
      const run = lines
        .flatMap((line) => kids(line, "r"))
        .find((run) => kid(run, "t")?.textContent?.trim());
      const look = kid(run, "rPr");
      const levels = styles.map((style) => kid(style, "lvl1pPr"));
      const points =
        [look, ...levels.map((level) => kid(level, "defRPr"))]
          .map((source) => number(source, "sz") / 100)
          .find(Boolean) ?? 18;
      const shrunk = number(kid(body, "bodyPr", "normAutofit"), "fontScale", 100_000) / 100_000;
      const size = noted ?? Math.round(points * shrunk * EMU_PER_POINT * scale);
      const side = [kid(lines[0], "pPr"), ...levels]
        .map((source) => ALIGNED[source?.getAttribute("algn") ?? ""])
        .find(Boolean);
      const plain = lines
        .filter((line) => !blockOf(kid(line, "pPr")).heading)
        .flatMap((line) => kids(line, "r"))
        .find((run) => !kid(run, "rPr", "hlinkClick"));
      // Another app's colours are for its own background, so what can be read goes first.
      const colour = this.own
        ? colourIn(
            kid(body, "lstStyle", "lvl1pPr", "defRPr", "solidFill") ??
              kid(plain, "rPr", "solidFill"),
          )
        : ground && isDark(ground)
          ? PALETTES.contrast.ink
          : ground && PALETTES.contrast.paper;
      return {
        textSize: Math.max(4, Math.min(400, size)),
        ...(colour && colour !== "ink" ? { textColour: colour } : {}),
        ...(side ? { textAlign: side === "right" ? "end" : "center" } : {}),
      };
    };
    const addShape = (shape: Element, space: Space) => {
      const own = kid(shape, "nvSpPr", "nvPr");
      const mark = kid(own, "ph");
      const type = mark?.getAttribute("type") ?? "";
      if (AUTOMATIC.includes(type)) return;
      const sources = mark ? inherited(mark, layout) : [];
      const properties = kid(shape, "spPr");
      const box = [
        boxOf(kid(properties, "xfrm"), space),
        ...sources.map((source) => boxOf(kid(source, "spPr", "xfrm"), SLIDE)),
      ].find(Boolean);
      const body = kid(shape, "txBody");
      const master = layout?.parent?.styles;
      const styles = [
        ...[shape, ...sources].map((source) => kid(source, "txBody", "lstStyle")),
        mark && !TITLES.includes(type) ? kid(master, "bodyStyle") : undefined,
      ];
      const paragraphs = paragraphsOf(body, styles);
      const textBox = isOn(kid(shape, "nvSpPr", "cNvSpPr")?.getAttribute("txBox"));
      const transform = kid(properties, "xfrm");
      const base = placed(shape, transform, box);
      const look = base && shaped(shape, base, textBox || !!mark);
      const noted = notesOf(shape)
        .map(readPlacedNote)
        .find((size) => size !== undefined);
      const words = hasText({ paragraphs });
      const text: TextShape = {
        order: order++,
        // Words keep their place even in a shape that can't be drawn.
        object: (look ?? base) && {
          ...((look ?? base) as SlideObject),
          ...(words ? textLook(body, styles, noted, look?.fill) : {}),
        },
        noted: noted !== undefined || namedObject(shape),
        mark,
        box,
        paragraphs,
      };
      const equations = all(body, "oMath");
      for (const _ of equations) note("equation");
      if (type === "ftr") {
        if (hasText(text)) note("footer");
        return;
      }
      const fill = kid(properties, "blipFill");
      if (fill) addPicture(shape, fill, box, transform);
      if (
        this.own &&
        !words &&
        look?.shape === "rectangle" &&
        /^(?:Accent|Rule)$/.test(nameOf(shape))
      )
        return;
      if (text.noted && !words) drawn.push(text);
      else if (mark || textBox || hasText(text)) texts.push(text);
      else if (look && !fill && !equations.length && !isOn(own?.getAttribute("userDrawn")))
        drawn.push({ order: text.order, object: look });
      // Decorations that Slides' own export draws are marked as not part of the slide's content.
      else if (!fill && !equations.length && !isOn(own?.getAttribute("userDrawn"))) note("shape");
    };
    /** What each shape of the file became: the orders given out while it was read. */
    type Span = { from: number; to: number };
    const spans = new Map<string, Span>();
    const groups: (Span & { group: string; first?: number })[] = [];
    const within = ({ from, to }: Span, at: number) => at >= from && at < to;
    const walk = (parent: Element | undefined, space: Space, inGroup = false) => {
      for (const child of parent?.children ?? []) {
        const from = order;
        // Hidden by its author, so it must not turn up on the slide.
        if (isHidden(child)) {
          note("hidden");
          continue;
        }
        switch (child.localName) {
          case "sp":
            addShape(child, space);
            break;
          case "pic": {
            const own = kid(child, "nvPicPr", "nvPr");
            if (kid(own, "videoFile") || kid(own, "quickTimeFile")) note("video");
            else if (kid(own, "audioFile") || kid(own, "wavAudioFile")) note("sound");
            else
              addPicture(
                child,
                kid(child, "blipFill"),
                boxOf(kid(child, "spPr", "xfrm"), space) ??
                  inherited(kid(own, "ph") ?? child, layout)
                    .map((source) => boxOf(kid(source, "spPr", "xfrm"), SLIDE))
                    .find(Boolean),
                kid(child, "spPr", "xfrm"),
              );
            break;
          }
          case "graphicFrame": {
            const uri = kid(child, "graphic", "graphicData")?.getAttribute("uri") ?? "";
            const kinds = ["chart", "diagram"] as const;
            if (uri.endsWith("/table")) addTable(child, space);
            else if (!uri.endsWith("/diagram") || !addDiagram(child, space))
              note(kinds.find((kind) => uri.includes(`/${kind}`)) ?? "object");
            break;
          }
          case "grpSp":
            walk(child, groupSpace(child, space), true);
            // Slides has groups of one level.
            if (!inGroup) groups.push({ from, to: order, group: crypto.randomUUID() });
            break;
          case "cxnSp": {
            const transform = kid(child, "spPr", "xfrm");
            const object = placed(child, transform, boxOf(transform, space));
            if (object)
              drawn.push({
                order: order++,
                object: lineOf(child, object),
                noted:
                  notesOf(child).some((uri) => readPlacedNote(uri) !== undefined) ||
                  namedObject(child),
              });
            else note("shape");
            break;
          }
          case "contentPart":
            note("ink");
            break;
          case "AlternateContent":
            // The first choice is the real thing; the fallback is a picture of it.
            walk(kid(child, "Choice"), space, inGroup);
            break;
        }
        const id = identity(child)?.getAttribute("id");
        if (id) spans.set(id, { from, to: order });
        // Keep native groups authoritative. For separate animation targets, join only
        // adjacent, individually marked members in order. A copy starts its own group.
        if (!inGroup && order === from + 1 && child.localName !== "grpSp") {
          const mark = notesOf(child).map(readGroupNote).find(Boolean);
          if (mark) {
            const last = groups.at(-1);
            if (!mark.index)
              groups.push({ from, to: order, group: crypto.randomUUID(), first: mark.first });
            else if (
              last?.first === mark.first &&
              last.to === from &&
              from - last.from === mark.index
            )
              last.to = order;
            else note("group");
          }
        }
      }
    };
    walk(kid(root, "cSld", "spTree"), SLIDE);
    if (groups.some((group) => group.first !== undefined && group.to === group.from + 1))
      note("group");
    if (all(kid(root, "cSld", "bg"), "blip").length) note("background");
    if (all(root, "transition").some((effect) => effect.children.length)) note("transition");
    if ([...relations.values()].some(({ type }) => type === "comments")) note("comment");

    const tabled = texts.some(({ paragraphs }) => paragraphs.some(({ table }) => table));
    const isLogo = ({ area }: PictureShape) => tabled && area < LOGO * size.w * size.h;
    // Several pictures: what is where says something, so everything stays there.
    const several = shown.filter(
      ({ object, noted, path }) =>
        // Too small to see is no picture to its author.
        !noted &&
        Math.min(object?.width ?? 0, object?.height ?? 0) > 3 &&
        typeof this.picture(path) !== "string",
    );
    const fits = texts.length + shown.length + drawn.length <= MAX_PLACED;
    const stays = several.length > 1 && !several.every(isLogo) && fits;
    const effects = all(kid(root, "timing"), "cTn")
      .filter((step) => step.hasAttribute("presetClass"))
      .map((step) => {
        const [target] = all(step, "spTgt");
        return {
          step,
          target,
          span: spans.get(target?.getAttribute("spid") ?? ""),
          entrance: entranceFrom(step),
          main: step.closest('[nodeType="mainSeq"]'),
        };
      });
    // Keeping a group's members and an entrance's target in place matters even with no pictures.
    const grouped = (at: number) =>
      groups.find((group) => group.to - group.from > 1 && within(group, at));
    const animatedObject = (at: number) =>
      !this.own &&
      effects.some(
        ({ entrance, main, span, target }) =>
          entrance && main && span && !kid(target, "txEl") && within(span, at),
      );
    const heading = stays
      ? arrange(
          texts.filter(({ noted, order }) => !noted && !grouped(order)),
          size,
        ).heading
      : undefined;
    const opens = stays && /^(?:title|secHead)$/.test(layout?.type ?? "");
    const free = ({ object, noted, order }: Placed) =>
      !!object && (noted || stays || (fits && (grouped(order) || animatedObject(order))));
    /** The last of the slide's own words: what comes before them is behind them. */
    const own = Math.max(-1, ...texts.filter(({ mark }) => mark).map((text) => text.order));
    const objects: (SlideObject & { order: number })[] = [];
    const keep = ({ object, order, noted }: Placed, more: Partial<SlideObject>) =>
      objects.push({
        ...(object as SlideObject),
        ...more,
        ...(noted && order < own ? { behindText: true } : {}),
        order,
      });
    const flowing = texts.filter((text) => {
      if (
        !free(text) ||
        text === heading ||
        (text.mark && (opens || isTitle(text.mark))) ||
        !hasText(text)
      )
        return true;
      keep(text, { text: paragraphsToMarkdown(text.paragraphs) });
      return false;
    });
    for (const shape of drawn) {
      if (free(shape)) keep(shape, {});
      else note("shape");
    }

    // A picture takes half the slide, which a table needs more than a logo does.
    let picture: ImportedPicture | undefined;
    let alt = "";
    for (const shape of shown.sort((a, b) => b.area - a.area)) {
      const apart = free(shape);
      const loaded =
        picture && !apart
          ? "extraPicture"
          : isLogo(shape) && !apart
            ? "tablePicture"
            : this.picture(shape.path);
      if (typeof loaded === "string") {
        note(loaded);
        continue;
      }
      const shownPart = shape.crop ? this.cropped(shape.path, loaded, shape.crop) : loaded;
      if (apart) {
        keep(shape, shape.alt ? { alt: shape.alt } : {});
        this.pictures.set((shape.object as SlideObject).id, shownPart);
        if (!shape.own) continue;
      }
      picture = shownPart;
      alt = shape.alt;
    }

    for (const object of objects) {
      const found = grouped(object.order);
      if (found) object.group = found.group;
    }
    // Entrances of what kept its own place; only steps that show something are counted as clicks.
    let click = 0;
    let shows = true;
    let animated = false;
    let pointByPoint = false;
    for (const { step, target, span, entrance, main } of effects) {
      if (step.getAttribute("nodeType") === "clickEffect") {
        if (shows) click++;
        shows = false;
      }
      // A paragraph range or a whole table from our own point-by-point text is a step too.
      if (
        this.own &&
        entrance &&
        main &&
        span &&
        flowing.some(
          (text) =>
            within(span, text.order) &&
            (kid(target, "txEl", "pRg") || text.paragraphs.some(({ table }) => table)),
        )
      ) {
        pointByPoint = true;
        shows = true;
        continue;
      }
      // Words that come in line by line have a target inside the shape.
      const coming =
        entrance && main && span && !kid(target, "txEl")
          ? objects.filter(
              (object) => within(span, object.order) && object.entranceClick === undefined,
            )
          : [];
      for (const object of coming) Object.assign(object, { entrance, entranceClick: click });
      if (coming.length) shows = true;
      else animated = true;
    }
    if (animated) note("animation");

    const { title, columns } = arrange(flowing, size);
    const [body = "", second = ""] = columns.map((column) =>
      paragraphsToMarkdown(column.flatMap(({ paragraphs }) => paragraphs)),
    );
    const kind = layout?.type ?? "";
    const both = [body, second].filter(Boolean).join("\n\n");
    // Some decks put every slide on the title layout. An opening has room for a few lines only.
    const said = flowing.flatMap(({ paragraphs }) => paragraphs);
    const brief =
      this.own ||
      (both.length <= OPENING_LETTERS &&
        !tabled &&
        said.filter(({ nodes }) => plainText(nodes).trim()).length <= OPENING_LINES);
    const opening = !brief
      ? undefined
      : kind === "secHead"
        ? "section"
        : kind === "title" ||
            texts.some(({ mark }) =>
              /^(?:ctrTitle|subTitle)$/.test(mark?.getAttribute("type") ?? ""),
            )
          ? "title"
          : undefined;
    // A column left empty still makes two, if the slide was laid out that way.
    const twoColumns = columns.length > 1 && ((body && second) || /^two/.test(kind));
    const slide: Slide = {
      ...newSlide(),
      position,
      title,
      body: both,
      notes: this.notes(path),
      ...(pointByPoint ? { pointByPoint } : {}),
      hidden: /^(?:0|false)$/.test(root.getAttribute("show") ?? ""),
      ...(objects.length
        ? {
            objects: withoutLoneGroups(
              objects.sort((a, b) => a.order - b.order).map(({ order: _, ...object }) => object),
            ),
          }
        : {}),
    };
    if (picture) {
      this.pictures.set(slide.id, picture);
      return { ...slide, layout: "image", imageAlt: alt };
    }
    if (opening && (title || !both)) return { ...slide, layout: opening };
    if (twoColumns) return { ...slide, layout: "two-column", body, secondBody: second };
    return kind === "blank" && !title && !both ? { ...slide, layout: "blank" } : slide;
  }
}

/** The most an opening's subtitle holds before it has to be set small; its title counts as a line. */
const OPENING_LETTERS = 240;
const OPENING_LINES = 5;
const NOWHERE: Box = { x: 0, y: Number.MAX_SAFE_INTEGER, w: 0, h: 0 };
const LONGEST_HEADING = 120;
/** Sorts a slide's text into its title and one or two columns, in reading order. */
function arrange(
  texts: readonly TextShape[],
  size: { w: number; h: number },
): { title: string; heading: TextShape | undefined; columns: TextShape[][] } {
  // Shapes that start within a twentieth of the slide's height of each other share a row.
  const row = ({ box = NOWHERE }: TextShape) => Math.round(box.y / (size.h / 20));
  const left = ({ box = NOWHERE }: TextShape) => box.x;
  const right = (shape: TextShape) => left(shape) + (shape.box as Box).w;
  const sorted = [...texts].sort((a, b) => row(a) - row(b) || left(a) - left(b));
  const titled = sorted.filter(({ mark }) => mark && isTitle(mark));
  let heading = titled.find(hasText);
  let rest = sorted.filter(
    (shape) => shape !== heading && (hasText(shape) || !titled.includes(shape)),
  );
  // Many slides are made of plain text boxes. A short line above all else is then the title.
  const [first, next] = rest;
  if (
    !heading &&
    first &&
    !first.mark &&
    first.paragraphs.length === 1 &&
    !first.paragraphs[0]?.marker &&
    !first.paragraphs[0]?.table &&
    hasText(first) &&
    plainShape(first).length <= LONGEST_HEADING &&
    (!next || row(first) < row(next))
  ) {
    heading = first;
    rest = rest.slice(1);
  }
  const title = heading ? plainShape(heading).trim() : "";
  const middle = size.w / 2;
  const slack = size.w / 20;
  const lefts = rest.filter((shape) => shape.box && right(shape) <= middle + slack);
  const rights = rest.filter((shape) => shape.box && left(shape) >= middle - slack);
  const top = (shapes: TextShape[]) => Math.min(...shapes.map(({ box }) => (box as Box).y));
  const bottom = (shapes: TextShape[]) =>
    Math.max(...shapes.map(({ box }) => (box as Box).y + (box as Box).h));
  const beside =
    lefts.length > 0 &&
    rights.length > 0 &&
    rest.every((shape) => lefts.includes(shape) !== rights.includes(shape)) &&
    top(lefts) < bottom(rights) &&
    top(rights) < bottom(lefts);
  return { title, heading, columns: beside ? [lefts, rights] : [rest] };
}

// Halfway between 4:3 and 16:9.
const aspectOf = ({ w, h }: { w: number; h: number }): Deck["aspectRatio"] =>
  w / h < 1.55 ? "4:3" : "16:9";
/** `name` is the file's: people know a presentation by that, not by a title kept inside it. */
export function readPptx(data: Uint8Array, name: string, now = new Date()): ImportedDeck {
  try {
    const file = openPackage(data);
    const main = [...file.relations("").values()].find(({ type }) => type === "officeDocument");
    if (!main) throw damaged();
    const path = resolvePart("", main.target);
    const root = file.xml(path);
    if (root.localName !== "presentation")
      throw new ImportFileError("This isn't a presentation. Choose a PowerPoint file (.pptx).");
    const relations = file.relations(path);
    const listed = kids(kid(root, "sldIdLst"), "sldId");
    if (!listed.length) throw new ImportFileError("This presentation has no slides to import.");
    if (listed.length > MAX_SLIDES)
      throw new ImportFileError(
        `This presentation has more than ${MAX_SLIDES} slides. Split it into smaller files.`,
      );
    const sizes = kid(root, "sldSz");
    const size = { w: number(sizes, "cx", 12192000), h: number(sizes, "cy", 6858000) };
    const theme = [...relations.values()].find(({ type }) => type === "theme");
    const own = theme && file.xml(resolvePart(path, theme.target)).getAttribute("name");
    const look = readLookName(own || "");
    const reader = new PresentationReader(file, look !== undefined);
    const slides = listed.map((entry, position) => {
      const relation = relations.get(String(reference(entry, "id")));
      if (!relation) throw damaged();
      return reader.slide(resolvePart(path, relation.target), position, size);
    });
    const deck: Deck = {
      ...newDeck(
        name
          .replace(/\.pptx$/i, "")
          .trim()
          .slice(0, 200) || UNTITLED,
        now,
      ),
      ...look,
      aspectRatio: aspectOf(size),
      slides,
    };
    return {
      deck: decodeDeck(JSON.stringify(deck)),
      pictures: reader.pictures,
      skipped: reader.skipped,
    };
  } catch (error) {
    throw error instanceof ImportFileError ? error : damaged();
  }
}
