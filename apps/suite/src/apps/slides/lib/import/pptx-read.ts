// AUTHORED-BY Claude Opus 5.6
/**
 * Reads a PowerPoint file (ECMA-376 PresentationML) as a presentation, whoever wrote it:
 * PowerPoint, Google Slides, Keynote, LibreOffice or Slides itself.
 *
 * What comes in: slide order, titles, text with its lists, bold, italic, strikethrough, code and
 * links, tables, the words of diagrams, two columns, speaker notes, hidden slides, the shape of the
 * slides, and one picture for each slide with its crop and description. Everything else is counted in `skipped`, to be told to the
 * person. Reading happens in memory: nothing is requested from the network, whatever the file
 * points at, and nothing is written.
 */
import { type Deck, decodeDeck, newDeck, newSlide, type Slide, THEMES } from "@jeswr/solid-slides";
import type { Box } from "../design";
import { PICTURE_LIMIT } from "../picture-files";
import { type BlockNote, blockNote } from "../pptx-text";
import { UNTITLED } from "../templates";
import { isSlideLink, type TextMark, type TextNode } from "../text/markdown";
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
  /** The picture for a slide, by the slide's identifier. Slides may share one. */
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

/** What Slides' own export noted about a paragraph that PowerPoint has no word for. */
function blockOf(look: Element | undefined): Pick<ImportedParagraph, "heading" | "quote" | "rule"> {
  const noted = kids(kid(look, "extLst"), "ext").map((note) => note.getAttribute("uri") ?? "");
  const has = (name: BlockNote) => noted.includes(blockNote(name));
  const heading = ([1, 2, 3] as const).find((level) => has(`heading-${level}`));
  return {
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

interface TextShape {
  mark: Element | undefined;
  box: Box | undefined;
  paragraphs: ImportedParagraph[];
}
interface PictureShape {
  path: string;
  alt: string;
  area: number;
  crop: Crop | undefined;
}
const hasText = ({ paragraphs }: TextShape) =>
  paragraphs.some(({ nodes, table }) => table || plainText(nodes).trim());
const plainShape = ({ paragraphs }: TextShape) =>
  paragraphs.map(({ nodes }) => plainText(nodes)).join("\n");

/** The share of a slide below which a picture beside a table is left out. */
const LOGO = 0.08;
/** More cells than this can't be read on a slide, and a file could claim millions. */
export const MAX_CELLS = 2_000;
interface ReadCell {
  paragraphs: ImportedParagraph[];
  align: "center" | "right" | undefined;
  /** How many columns it covers. */
  span: number;
  /** Covered by the cell to its left. */
  covered: boolean;
}
const saysSomething = ({ paragraphs }: ReadCell) =>
  paragraphs.some(({ nodes }) => plainText(nodes).trim());
/**
 * A table as the slide keeps it: every row as long, each cell its lines of text. Rows merged into
 * one cell at the top or bottom are a caption, and become text above or below.
 */
function tableOf(read: readonly ReadCell[][], width: number): ImportedParagraph[] {
  const caption = (row: readonly ReadCell[] | undefined) =>
    width > 1 && row !== undefined && (row[0]?.span ?? 1) >= width;
  let first = 0;
  let last = read.length;
  while (caption(read[first])) first++;
  while (last > first && caption(read[last - 1])) last--;
  const words = (rows: readonly ReadCell[][]) =>
    rows.flatMap((cells) => (cells[0] as ReadCell).paragraphs);
  const rows = read.slice(first, last);
  // Merging the same cells in every row makes them one column.
  const columns = Array.from({ length: width }, (_, x) => x).filter((x) =>
    rows.some((cells) => cells[x] && !cells[x].covered),
  );
  const aligned = columns.map((x) => {
    const filled = rows.slice(1).flatMap((cells) => {
      const cell = cells[x];
      return cell && saysSomething(cell) ? [cell.align] : [];
    });
    return (["center", "right"] as const).find(
      (side) => filled.filter((align) => align === side).length * 2 > filled.length,
    );
  });
  const table: TextNode = {
    type: "table",
    content: rows.map((cells, y) => ({
      type: "tableRow",
      content: columns.map((x, column) => {
        const lines = (cells[x]?.paragraphs ?? []).filter(({ nodes }) => plainText(nodes).trim());
        const align = aligned[column];
        return {
          type: y ? "tableCell" : "tableHeader",
          ...(align ? { attrs: { align } } : {}),
          content: lines.map(({ nodes, marker }) => ({
            type: "paragraph",
            content: [
              // A cell can't hold a list, so a bullet becomes part of its line.
              ...(marker === "bullet" && lines.length > 1 ? [{ type: "text", text: "• " }] : []),
              ...(y ? nodes : nodes.map(withoutBold)),
            ],
          })),
        };
      }),
    })),
  };
  return [
    ...words(read.slice(0, first)),
    ...(rows.length ? [{ nodes: [], level: 0, table }] : []),
    ...words(read.slice(last)),
  ];
}
const ALIGNED: Record<string, "center" | "right"> = { ctr: "center", r: "right" };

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
  ): TextNode[] {
    return [...paragraph.children].flatMap((run): TextNode[] => {
      if (run.localName === "br") return [{ type: "hardBreak" }];
      if (run.localName !== "r" && run.localName !== "fld") return [];
      const text = (kid(run, "t")?.textContent ?? "").replace(/\s/g, (space) =>
        space === "\u00a0" ? space : " ",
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
    const points = new Map(
      kids(kid(model, "ptLst"), "pt").map((point) => [point.getAttribute("modelId"), point]),
    );
    const below = new Map<string | null, Element[]>();
    for (const line of kids(kid(model, "cxnLst"), "cxn")) {
      if (!/^(?:parOf)?$/.test(line.getAttribute("type") ?? "")) continue;
      const from = line.getAttribute("srcId");
      below.set(from, [...(below.get(from) ?? []), line]);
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

    const addPicture = (shape: Element, fill: Element | undefined, box: Box | undefined) => {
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
      shown.push({
        path: resolvePart(path, relation.target),
        alt: alt.replace(FILE_NAME, ""),
        area: box ? box.w * box.h : 0,
        crop: cropOf(kid(fill, "srcRect")),
      });
    };
    /** Paragraphs with their lists, from their own look or the nearest style that says. */
    const paragraphsOf = (
      body: Element | undefined,
      styles: readonly (Element | undefined)[],
    ): ImportedParagraph[] =>
      kids(body, "p").map((paragraph) => {
        const look = kid(paragraph, "pPr");
        const level = Math.min(8, Math.max(0, number(look, "lvl")));
        const marker = markerFrom([
          look,
          ...styles.map((style) => kid(style, `lvl${level + 1}pPr`)),
        ]);
        return {
          nodes: this.nodes(paragraph, relations, note),
          level,
          ...(marker ? { marker } : {}),
          ...blockOf(look),
        };
      });
    const addTable = (frame: Element, space: Space) => {
      const rows = kids(kid(frame, "graphic", "graphicData", "tbl"), "tr").map((row) =>
        kids(row, "tc"),
      );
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
            covered: isOn(cell.getAttribute("hMerge")),
          };
        }),
      );
      // A table of one cell is a box around some text.
      const paragraphs =
        rows.length * width === 1
          ? read.flat().flatMap(({ paragraphs }) => paragraphs)
          : tableOf(read, width);
      texts.push({ mark: undefined, box, paragraphs });
    };
    /** A diagram's words as the list its author typed, or false when it can't be read. */
    const addDiagram = (frame: Element, space: Space): boolean => {
      const ids = kid(frame, "graphic", "graphicData", "relIds");
      const target = relations.get(String(reference(ids, "dm")));
      if (!target || target.external) return false;
      const paragraphs = this.diagram(resolvePart(path, target.target), note);
      if (!paragraphs.length) return false;
      note("diagramText");
      texts.push({ mark: undefined, box: boxOf(kid(frame, "xfrm"), space), paragraphs });
      return true;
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
      const text = { mark, box, paragraphs };
      const equations = all(body, "oMath");
      for (const _ of equations) note("equation");
      if (type === "ftr") {
        if (hasText(text)) note("footer");
        return;
      }
      const fill = kid(properties, "blipFill");
      if (fill) addPicture(shape, fill, box);
      const textBox = isOn(kid(shape, "nvSpPr", "cNvSpPr")?.getAttribute("txBox"));
      if (mark || textBox || hasText(text)) texts.push(text);
      // Decorations that Slides' own export draws are marked as not part of the slide's content.
      else if (!fill && !equations.length && !isOn(own?.getAttribute("userDrawn"))) note("shape");
    };
    const walk = (parent: Element | undefined, space: Space) => {
      for (const child of parent?.children ?? []) {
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
            walk(child, groupSpace(child, space));
            break;
          case "cxnSp":
            note("shape");
            break;
          case "contentPart":
            note("ink");
            break;
          case "AlternateContent":
            // The first choice is the real thing; the fallback is a picture of it.
            walk(kid(child, "Choice"), space);
            break;
        }
      }
    };
    walk(kid(root, "cSld", "spTree"), SLIDE);
    if (all(kid(root, "cSld", "bg"), "blip").length) note("background");
    if (all(root, "transition").some((effect) => effect.children.length)) note("transition");
    if (all(kid(root, "timing"), "cTn").some((step) => step.hasAttribute("presetClass")))
      note("animation");
    if ([...relations.values()].some(({ type }) => type === "comments")) note("comment");

    // A picture takes half the slide, which a table needs more than a logo does.
    const tabled = texts.some(({ paragraphs }) => paragraphs.some(({ table }) => table));
    let picture: ImportedPicture | undefined;
    let alt = "";
    for (const shape of shown.sort((a, b) => b.area - a.area)) {
      const loaded = picture
        ? "extraPicture"
        : tabled && shape.area < LOGO * size.w * size.h
          ? "tablePicture"
          : this.picture(shape.path);
      if (typeof loaded === "string") {
        note(loaded);
        continue;
      }
      picture = shape.crop ? this.cropped(shape.path, loaded, shape.crop) : loaded;
      alt = shape.alt;
    }

    const { title, columns } = arrange(texts, size);
    const [body = "", second = ""] = columns.map((column) =>
      paragraphsToMarkdown(column.flatMap(({ paragraphs }) => paragraphs)),
    );
    const kind = layout?.type ?? "";
    const both = [body, second].filter(Boolean).join("\n\n");
    // Some decks put every slide on the title layout. An opening has room for a few lines only.
    const said = texts.flatMap(({ paragraphs }) => paragraphs);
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
      hidden: /^(?:0|false)$/.test(root.getAttribute("show") ?? ""),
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
): { title: string; columns: TextShape[][] } {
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
  return { title, columns: beside ? [lefts, rights] : [rest] };
}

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
    const look = THEMES.find((value) => own === `Suite ${value}`);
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
      theme: look ?? "light",
      // Halfway between 4:3 and 16:9.
      aspectRatio: size.w / size.h < 1.55 ? "4:3" : "16:9",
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
