// AUTHORED-BY Claude Opus 5.6
/**
 * Reads a PowerPoint file (ECMA-376 PresentationML) as a presentation, whoever wrote it:
 * PowerPoint, Google Slides, Keynote, LibreOffice or Slides itself.
 *
 * What comes in: slide order, titles, text with its lists, bold, italic, strikethrough, code and
 * links, two columns, speaker notes, hidden slides, the shape of the slides, and one picture for
 * each slide with its description. Everything else is counted in `skipped`, to be told to the
 * person. Reading happens in memory: nothing is requested from the network, whatever the file
 * points at, and nothing is written.
 */
import { type Deck, decodeDeck, newDeck, newSlide, type Slide, THEMES } from "@jeswr/solid-slides";
import type { Box } from "../design";
import { PICTURE_LIMIT } from "../picture-files";
import { UNTITLED } from "../templates";
import { isSlideLink, type TextMark, type TextNode } from "../text/markdown";
import { ImportFileError, type Skipped, type SkippedKind, skip } from "./files";
import {
  damaged,
  type OfficePackage,
  openPackage,
  type Relation,
  resolvePart,
  tooLarge,
} from "./package";
import { type ImportedParagraph, paragraphsToMarkdown, plainText } from "./text";

export const MAX_SLIDES = 500;
/** Letters in all slides together: what a presentation can still be saved with. */
export const MAX_TEXT = 1_000_000;
export const MAX_PICTURE_BYTES = 200 * 1024 * 1024;

export interface ImportedPicture {
  name: string;
  file: Blob;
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

const PICTURE_TYPES: [type: string, extension: string, signature: RegExp][] = [
  ["image/png", "png", /^\x89PNG/],
  ["image/jpeg", "jpg", /^\xff\xd8\xff/],
  ["image/gif", "gif", /^GIF8/],
  ["image/webp", "webp", /^RIFF[\s\S]{4}WEBP/],
];

/** Some apps describe a picture by its file's name, which tells a listener nothing. */
const FILE_NAME = /^\S+\.(?:png|jpe?g|gif|webp|bmp|tiff?|svg)$/i;

interface TextShape {
  mark: Element | undefined;
  box: Box | undefined;
  paragraphs: ImportedParagraph[];
}
interface PictureShape {
  path: string;
  alt: string;
  area: number;
  cropped: boolean;
}
const hasText = ({ paragraphs }: TextShape) =>
  paragraphs.some(({ nodes }) => plainText(nodes).trim());
const plainShape = ({ paragraphs }: TextShape) =>
  paragraphs.map(({ nodes }) => plainText(nodes)).join("\n");

class PresentationReader {
  readonly skipped: Skipped = new Map();
  readonly pictures = new Map<string, ImportedPicture>();
  private sheets = new Map<string, Sheet>();
  private media = new Map<string, ImportedPicture | SkippedKind>();
  private pictureBytes = 0;
  private letters = 0;
  constructor(private file: OfficePackage) {}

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
        cropped: [...(kid(fill, "srcRect")?.attributes ?? [])].some(({ value }) => Number(value)),
      });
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
      const paragraphs = kids(body, "p").map((paragraph): ImportedParagraph => {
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
        };
      });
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
            const kinds = ["table", "chart", "diagram"] as const;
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

    let picture: ImportedPicture | undefined;
    let alt = "";
    for (const shape of shown.sort((a, b) => b.area - a.area)) {
      const loaded = picture ? "extraPicture" : this.picture(shape.path);
      if (typeof loaded === "string") {
        note(loaded);
        continue;
      }
      picture = loaded;
      alt = shape.alt;
      if (shape.cropped) note("crop");
    }

    const { title, columns } = arrange(texts, size);
    const [body = "", second = ""] = columns.map((column) =>
      paragraphsToMarkdown(column.flatMap(({ paragraphs }) => paragraphs)),
    );
    const kind = layout?.type ?? "";
    const opening =
      kind === "secHead"
        ? "section"
        : kind === "title" ||
            texts.some(({ mark }) =>
              /^(?:ctrTitle|subTitle)$/.test(mark?.getAttribute("type") ?? ""),
            )
          ? "title"
          : undefined;
    // A column left empty still makes two, if the slide was laid out that way.
    const twoColumns = columns.length > 1 && ((body && second) || /^two/.test(kind));
    const both = [body, second].filter(Boolean).join("\n\n");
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
    const reader = new PresentationReader(file);
    const slides = listed.map((entry, position) => {
      const relation = relations.get(String(reference(entry, "id")));
      if (!relation) throw damaged();
      return reader.slide(resolvePart(path, relation.target), position, size);
    });
    const theme = [...relations.values()].find(({ type }) => type === "theme");
    const own = theme && file.xml(resolvePart(path, theme.target)).getAttribute("name");
    const deck: Deck = {
      ...newDeck(
        name
          .replace(/\.pptx$/i, "")
          .trim()
          .slice(0, 200) || UNTITLED,
        now,
      ),
      theme: THEMES.find((value) => own === `Suite ${value}`) ?? "light",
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
