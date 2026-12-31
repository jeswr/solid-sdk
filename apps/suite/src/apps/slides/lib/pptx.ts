// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * PowerPoint export: hand-written OOXML (ECMA-376 PresentationML), zipped with fflate.
 *
 * What is exported: each slide's title, body text (both columns) with its headings, lists, tables,
 * bold, italic, strikethrough, code and links, its speaker notes, pictures, text boxes, shapes and
 * hidden flag, which of them belong together and how they come in, plus the deck's name, aspect
 * ratio and colours. Positions and sizes come from `design.ts`, so a slide looks as
 * it does here. Linked drawings are not exported: `pptxExportWarning` says which slides lose one.
 * Every string passes through `xmlText` before it reaches a part.
 */
import {
  type Deck,
  type DeckLook,
  EXTRA_ACCENTS,
  inkOnHighlight,
  mixColours,
  type Slide,
  type SlideObject,
  slidePictures,
  type Typeface,
} from "@jeswr/solid-slides";
import { strToU8, zipSync } from "fflate";
import { createConcurrentMapper } from "@/lib/parallel";
import {
  BODY_SIZE,
  type Box,
  deckFonts,
  deckPalette,
  isOpening,
  isPlaced,
  regions,
  SLIDE_WIDTH,
  slideRegions,
  TITLE_SIZE,
} from "./design";
import { groupsOf } from "./groups";
import { lookName } from "./look";
import {
  flips,
  isLine,
  isTextBox,
  knownColour,
  objectName,
  PADDING,
  SHAPES,
  shapeOf,
  strokeOf,
  type ThemeColour,
  textRoom,
  textSizeOf,
} from "./objects";
import {
  type BlockNote,
  blockNote,
  CELL_X,
  CELL_Y,
  CODE_SCALE,
  columnShares,
  groupNote,
  INDENT,
  INK_NOTE,
  isPptxTable,
  LINE_HEIGHT,
  markdownParts,
  OWN_PICTURE_NOTE,
  PART_GAP,
  type PptxParagraph,
  type PptxPart,
  type PptxRun,
  type PptxTable,
  paragraphGap,
  partHeights,
  partsFit,
  placedNote,
  plainParagraphs,
  pptxFit,
  rowHeights,
  TABLE_LINE,
  TABLE_SCALE,
} from "./pptx-text";
import { type Entrance, entranceOf } from "./reveal";

export interface PptxImage {
  bytes: Uint8Array;
  /** PowerPoint has no dependable WebP support, so only these three are embedded. */
  type: "image/png" | "image/jpeg" | "image/gif";
}
export const PPTX_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const IMAGE_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif" } as const;
export function isPptxImageType(type: string): type is PptxImage["type"] {
  return type in IMAGE_EXTENSIONS;
}

/**
 * Escapes text for XML content and attribute values, and replaces what XML 1.0 cannot carry
 * at all (control characters, unpaired surrogates, U+FFFE and U+FFFF) with U+FFFD.
 */
export function xmlText(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (
      (code < 0x20 && code !== 0x9 && code !== 0xa && code !== 0xd) ||
      (code >= 0xd800 && code <= 0xdfff) ||
      code === 0xfffe ||
      code === 0xffff
    )
      out += "�";
    else if (char === "&") out += "&amp;";
    else if (char === "<") out += "&lt;";
    else if (char === ">") out += "&gt;";
    else if (char === '"') out += "&quot;";
    else if (char === "'") out += "&apos;";
    else out += char;
  }
  return out;
}

/** Pixel size from a PNG, GIF or JPEG header; undefined when the bytes are not such an image. */
export function imageSize(image: PptxImage): { width: number; height: number } | undefined {
  const { bytes: b } = image;
  const be16 = (at: number) => ((b[at] as number) << 8) | (b[at + 1] as number);
  let size: { width: number; height: number } | undefined;
  if (image.type === "image/png") {
    if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50)
      size = { width: be16(16) * 65536 + be16(18), height: be16(20) * 65536 + be16(22) };
  } else if (image.type === "image/gif") {
    if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49)
      size = {
        width: (b[6] as number) | ((b[7] as number) << 8),
        height: (b[8] as number) | ((b[9] as number) << 8),
      };
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    // Walk the JPEG segments to the first start-of-frame, which carries the dimensions.
    for (let at = 2; at + 9 <= b.length && b[at] === 0xff; at += 2 + be16(at + 2)) {
      const marker = b[at + 1] as number;
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        size = { width: be16(at + 7), height: be16(at + 5) };
        break;
      }
    }
  }
  return size && size.width > 0 && size.height > 0 ? size : undefined;
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PML = "application/vnd.openxmlformats-officedocument.presentationml";
const HEIGHT = 6858000;
const xfrm = (box: Box) =>
  `<a:xfrm><a:off x="${Math.round(box.x)}" y="${Math.round(box.y)}"/><a:ext cx="${Math.round(box.w)}" cy="${Math.round(box.h)}"/></a:xfrm>`;
const GROUP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const COLOUR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
/** A section slide has the accent as its paper, and everything on it in the paper's colour. */
const SECTION_COLOURS =
  '<p:clrMapOvr><a:overrideClrMapping bg1="accent1" tx1="lt1" bg2="accent1" tx2="lt1" accent1="lt1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="lt1" folHlink="lt1"/></p:clrMapOvr>';
const SAME_COLOURS = "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>";
const BACKGROUND =
  '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
type Colour = "tx1" | "tx2" | "bg1" | "bg2" | "accent1" | `#${string}`;
const fill = (colour: Colour) =>
  `<a:solidFill>${colour.startsWith("#") ? `<a:srgbClr val="${colour.slice(1).toUpperCase()}"/>` : `<a:schemeClr val="${colour}"/>`}</a:solidFill>`;
/** What a presentation in PowerPoint calls each of the theme's colours. */
export const THEME_SLOTS: Record<ThemeColour, Colour> = {
  accent: "accent1",
  ink: "tx1",
  muted: "tx2",
  soft: "bg2",
  paper: "bg1",
};
const slotOf = (colour: string | undefined): Colour | undefined => {
  const known = knownColour(colour);
  return known?.startsWith("#")
    ? (known as `#${string}`)
    : known && THEME_SLOTS[known as ThemeColour];
};
/** One unit of slide layout, in English Metric Units. */
const unit = (deck: Pick<Deck, "aspectRatio">) =>
  (deck.aspectRatio === "4:3" ? 9144000 : 12192000) / SLIDE_WIDTH;
const EMU_PER_POINT = 12700;

interface TextStyle {
  /** Text size in points. */
  size: number;
  colour?: Colour;
  bold?: boolean;
  lineHeight?: number;
  anchor?: "t" | "ctr" | "b";
  font?: "+mj-lt" | "+mn-lt";
  /** Gives a link its relationship in the slide's part. */
  link?: (href: string) => string;
  align?: "center" | "right";
  /** How wide the box is, in EMU: a rule goes all the way across it. */
  width?: number;
}
function runXml(run: PptxRun, paragraph: PptxParagraph, style: TextStyle): string {
  if (run.lineBreak) return "<a:br/>";
  const flags = [
    `sz="${Math.round(style.size * paragraph.scale * (run.code && !paragraph.code ? CODE_SCALE : 1) * 100)}"`,
    ...(style.bold || paragraph.heading || run.bold ? ['b="1"'] : []),
    ...(run.italic ? ['i="1"'] : []),
    ...(run.strike ? ['strike="sngStrike"'] : []),
  ];
  const plain = run.href || paragraph.heading === 3 ? "accent1" : (style.colour ?? "tx1");
  const colour = run.textColour ?? (run.highlight ? inkOnHighlight(run.highlight) : plain);
  const highlight = run.highlight
    ? `<a:highlight><a:srgbClr val="${run.highlight.slice(1).toUpperCase()}"/></a:highlight>`
    : "";
  const ink = run.textColour ? `<a:extLst><a:ext uri="${INK_NOTE}"/></a:extLst>` : "";
  const font = run.code ? "Courier New" : (style.font ?? "+mn-lt");
  const link = run.href ? `<a:hlinkClick r:id="${style.link?.(run.href)}"/>` : "";
  return `<a:r><a:rPr lang="en-GB" ${flags.join(" ")} dirty="0">${fill(colour)}${highlight}<a:latin typeface="${font}"/>${link}${ink}</a:rPr><a:t>${xmlText(run.text)}</a:t></a:r>`;
}
function paragraphXml(paragraph: PptxParagraph, index: number, style: TextStyle): string {
  const { marker, level, quote, row } = paragraph;
  const indent = Math.round(INDENT * style.size * EMU_PER_POINT);
  const left = indent * (level + (marker ? 1 : 0)) + (quote ? Math.round(indent * 0.7) : 0);
  const gap = index ? paragraphGap(paragraph) * style.size * paragraph.scale : 0;
  const bullet =
    marker === undefined
      ? "<a:buNone/>"
      : `<a:buClr><a:schemeClr val="accent1"/></a:buClr>${
          marker === "bullet"
            ? '<a:buFont typeface="Arial"/><a:buChar char="&#x2022;"/>'
            : `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${marker.start === 1 ? "" : ` startAt="${marker.start}"`}/>`
        }`;
  const notes: BlockNote[] = [
    ...(paragraph.heading ? [`heading-${paragraph.heading}` as const] : []),
    ...(quote ? ["quote" as const] : []),
    ...(paragraph.rule ? ["rule" as const] : []),
  ];
  if (row) notes.push(row.header ? "table-head" : "table-row", ...row.merges);
  // PowerPoint has no line across a text box, but an underlined tab to its far side is one.
  const rule = paragraph.rule && style.width;
  const across = row
    ? `<a:tabLst>${row.stops.map(({ pos, align }) => `<a:tab pos="${pos}" algn="${align}"/>`).join("")}</a:tabLst>`
    : rule
      ? `<a:tabLst><a:tab pos="${Math.round(rule - left)}" algn="r"/></a:tabLst>`
      : "";
  const drawn = rule
    ? `<a:r><a:rPr lang="en-GB" sz="${Math.round(style.size * 50)}" u="sng" dirty="0">${fill("tx2")}</a:rPr><a:t>\t</a:t></a:r>`
    : "";
  const extensions = notes.map((name) => `<a:ext uri="${blockNote(name)}"/>`).join("");
  return `<a:p><a:pPr marL="${left}" indent="${marker ? -indent : 0}"${style.align ? ` algn="${style.align === "right" ? "r" : "ctr"}"` : ""}${level ? ` lvl="${level}"` : ""}><a:lnSpc><a:spcPct val="${Math.round(((style.lineHeight ?? LINE_HEIGHT) / 1.17) * 100) * 1000}"/></a:lnSpc><a:spcBef><a:spcPts val="${Math.round(gap * 100)}"/></a:spcBef>${bullet}${across}${extensions && `<a:extLst>${extensions}</a:extLst>`}</a:pPr>${drawn}${paragraph.runs.map((run) => runXml(run, paragraph, style)).join("")}</a:p>`;
}
function textShape(
  id: number,
  name: string,
  placeholder: string,
  box: Box,
  paragraphs: PptxParagraph[],
  style: TextStyle,
): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${placeholder ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>'}<p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${style.anchor ?? "t"}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${
    paragraphs
      .map((paragraph, index) => paragraphXml(paragraph, index, { ...style, width: box.w }))
      .join("") || "<a:p/>"
  }</p:txBody></p:sp>`;
}
/** The line under a row: the text's colour, faint on the slide's own. */
function rowLine(look: DeckLook, section: boolean): string {
  const { paper, ink, accent, onAccent } = deckPalette(look);
  const mixed = section ? mixColours(onAccent, accent, 0.28) : mixColours(ink, paper, 0.28);
  return `<a:solidFill><a:srgbClr val="${mixed.slice(1).toUpperCase()}"/></a:solidFill>`;
}
const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
/** A table with the look it has on the slide: a line under each row, the heading's in the accent. */
function tableXml(
  id: number,
  box: Box,
  table: PptxTable,
  heights: readonly number[],
  style: TextStyle,
  line: string,
  identity = `<p:cNvPr id="${id}" name="Table"/>`,
): string {
  const x = Math.round(CELL_X * style.size * EMU_PER_POINT);
  const y = Math.round(CELL_Y * style.size * EMU_PER_POINT);
  const none = ["L", "R", "T"].map((side) => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`);
  const cell = (
    { paragraph, align, colspan, rowspan, horizontal, vertical }: PptxTable["rows"][number][number],
    header: boolean,
  ) => {
    const attrs = [
      colspan ? ` gridSpan="${colspan}"` : "",
      rowspan ? ` rowSpan="${rowspan}"` : "",
      horizontal ? ' hMerge="1"' : "",
      vertical ? ' vMerge="1"' : "",
    ].join("");
    return `<a:tc${attrs}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphXml(paragraph, 0, { ...style, lineHeight: TABLE_LINE, ...(align ? { align } : {}) })}</a:txBody><a:tcPr marL="${x}" marR="${x}" marT="${y}" marB="${y}">${none.join("")}<a:lnB w="${header ? 25400 : 9525}">${header ? fill("accent1") : line}</a:lnB><a:noFill/></a:tcPr></a:tc>`;
  };
  return `<p:graphicFrame><p:nvGraphicFramePr>${identity}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(box).replaceAll("a:xfrm", "p:xfrm")}<a:graphic><a:graphicData uri="${TABLE_URI}"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${columnShares(
    table,
  )
    .map((share) => `<a:gridCol w="${Math.round(box.w * share)}"/>`)
    .join("")}</a:tblGrid>${table.rows
    .map(
      (cells, at) =>
        `<a:tr h="${Math.round(heights[at] as number)}">${cells.map((entry) => cell(entry, at === 0)).join("")}</a:tr>`,
    )
    .join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
const block = (id: number, name: string, box: Box, shape = "rect") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="${shape}"><a:avLst/></a:prstGeom>${fill("accent1")}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;

/** PowerPoint cannot put a table in a shape. Give each column a fixed tab stop, shared
 * by every row. Only the visible runs hold the values, so later edits travel back too. */
function tableLines(table: PptxTable, width: number): PptxParagraph[] {
  let left = 0;
  const shares = columnShares(table);
  const header = table.rows[0] as PptxTable["rows"][number];
  const stops = header.map(({ align: side }, column) => {
    const share = shares[column] as number;
    const align = side === "right" ? "r" : side === "center" ? "ctr" : "l";
    const pos = Math.round(
      width * (left + share * (align === "r" ? 0.95 : align === "ctr" ? 0.5 : 0.05)),
    );
    left += share;
    return { pos, align };
  });
  return table.rows.map((cells, index) => ({
    level: 0,
    scale: TABLE_SCALE,
    row: {
      header: index === 0,
      stops,
      merges: cells.flatMap(({ colspan = 1, rowspan = 1, horizontal, vertical }, x): BlockNote[] =>
        !horizontal && !vertical && (colspan > 1 || rowspan > 1)
          ? [`merge-${x}-${colspan}x${rowspan}`]
          : [],
      ),
    },
    runs: cells.flatMap(({ paragraph }) => [
      { text: "\t" },
      ...paragraph.runs.map((run) => ({ ...run, text: run.text.replaceAll("\t", " ") })),
    ]),
  }));
}
/** A whole table with room for its rows travels as editable cells. A PowerPoint table
 * cannot turn or be grouped, and would grow out of a tight text box. */
function editableTable(object: SlideObject, parts: PptxPart[]): PptxTable | undefined {
  const [only] = parts;
  if (
    isTextBox(object) &&
    !object.rotation &&
    !slotOf(object.fill) &&
    !slotOf(object.stroke) &&
    object.group === undefined &&
    only &&
    parts.length === 1 &&
    isPptxTable(only) &&
    partsFit(parts, textRoom(object), textSizeOf(object)) === 1
  )
    return only;
}
interface ObjectPicture {
  id: string;
  size: { width: number; height: number };
}
/** A picture, text box, shape or line placed on the slide; empty for one with nothing to show. */
function objectXml(
  number: number,
  object: SlideObject,
  emu: number,
  picture: ObjectPicture | undefined,
  link: (href: string) => string,
  own: boolean,
  divider: string,
): string {
  const { x, y, width: w, height: h, rotation = 0, text = "", alt = "" } = object;
  if (object.image && !picture) return "";
  const shape = shapeOf(object);
  const line = isLine(object);
  const flip = flips(object);
  const place = picture ? fitInside({ x, y, w, h }, picture.size) : { x, y, w, h };
  const attributes = [
    ...(rotation && !line ? [` rot="${rotation * 60000}"`] : []),
    ...(flip.x ? [' flipH="1"'] : []),
    ...(flip.y ? [' flipV="1"'] : []),
  ].join("");
  const transform = xfrm({
    x: place.x * emu,
    y: place.y * emu,
    w: place.w * emu,
    h: place.h * emu,
  }).replace("<a:xfrm", `<a:xfrm${attributes}`);
  // A numbered kind also identifies movable objects if a later save strips the extension.
  const identify = (name: string) =>
    `<p:cNvPr id="${number}" name="${xmlText(name)} ${number}" descr="${xmlText(alt)}"><a:extLst><a:ext uri="${placedNote(textSizeOf(object))}"/>${own ? `<a:ext uri="${OWN_PICTURE_NOTE}"/>` : ""}</a:extLst></p:cNvPr>`;
  const identity = identify(objectName({ ...object, alt: "", text: "" }));
  const geometry = (preset: string) =>
    `${transform}<a:prstGeom prst="${preset}"><a:avLst/></a:prstGeom>`;
  if (picture)
    return `<p:pic><p:nvPicPr>${identity}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${picture.id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${geometry("rect")}</p:spPr></p:pic>`;
  const stroke = slotOf(object.stroke) ?? (line ? ("tx1" as const) : undefined);
  const outline = stroke
    ? `<a:ln w="${Math.round(strokeOf(object) * emu)}">${fill(stroke)}${object.shape === "arrow" ? '<a:tailEnd type="triangle"/>' : ""}</a:ln>`
    : "<a:ln><a:noFill/></a:ln>";
  const preset = SHAPES[shape ?? "rectangle"].preset;
  if (line)
    return `<p:cxnSp><p:nvCxnSpPr>${identity}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${geometry(preset)}${outline}</p:spPr></p:cxnSp>`;
  const ground = slotOf(object.fill);
  const box = isTextBox(object);
  if (box && !text.trim() && !ground && !stroke) return "";
  const room = textRoom(object);
  const parts = markdownParts(text);
  const paragraphs = parts.flatMap((part) =>
    isPptxTable(part) ? tableLines(part, room.w * emu) : part,
  );
  const size = textSizeOf(object);
  const align = { center: "center", end: "right" } as const;
  const colour = slotOf(object.textColour) ?? "tx1";
  const style: TextStyle = {
    size: ((size * emu) / EMU_PER_POINT) * (box ? 1 : pptxFit(paragraphs, room, size)),
    colour,
    link,
    width: room.w * emu,
    ...(object.textAlign && object.textAlign in align
      ? { align: align[object.textAlign as keyof typeof align] }
      : {}),
  };
  const only = editableTable(object, parts);
  if (only) {
    const rows = rowHeights(only, w, size);
    const spare = (h - rows.reduce((total, row) => total + row, 0)) / rows.length;
    return tableXml(
      number,
      { x: x * emu, y: y * emu, w: w * emu, h: h * emu },
      only,
      rows.map((row) => (row + spare) * emu),
      style,
      divider,
      identify("Table"),
    );
  }
  const inset = (["l", "t", "r", "b"] as const)
    .map(
      (side) =>
        `${side}Ins="${Math.round((side === "l" || side === "r" ? PADDING.x : PADDING.y) * emu)}"`,
    )
    .join(" ");
  return `<p:sp><p:nvSpPr>${identity}<p:cNvSpPr${box ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr>${geometry(preset)}${ground ? fill(ground) : "<a:noFill/>"}${outline}</p:spPr><p:txBody><a:bodyPr wrap="square" ${inset} anchor="${box ? "t" : "ctr"}">${box ? "<a:spAutoFit/>" : "<a:normAutofit/>"}</a:bodyPr><a:lstStyle><a:lvl1pPr><a:defRPr>${fill(colour)}</a:defRPr></a:lvl1pPr></a:lstStyle>${
    paragraphs.map((paragraph, index) => paragraphXml(paragraph, index, style)).join("") || "<a:p/>"
  }</p:txBody></p:sp>`;
}

/** Something placed on the slide, as its part has it. */
interface PlacedShape {
  id: number;
  object: SlideObject;
  xml: string;
}
/** Shapes that belong together. The space inside the group is the slide's own. */
function groupXml(id: number, members: readonly PlacedShape[], emu: number): string {
  const boxes = members.map(({ object }) => object);
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const w = Math.max(...boxes.map((box) => box.x + box.width)) - x;
  const h = Math.max(...boxes.map((box) => box.y + box.height)) - y;
  const outer = xfrm({ x: x * emu, y: y * emu, w: w * emu, h: h * emu });
  const inner = outer
    .replace(/^<a:xfrm>|<\/a:xfrm>$/g, "")
    .replace("<a:off", "<a:chOff")
    .replace("<a:ext", "<a:chExt");
  return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group ${id}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${outer.replace("</a:xfrm>", `${inner}</a:xfrm>`)}</p:grpSpPr>${members.map(({ xml }) => xml).join("")}</p:grpSp>`;
}
const sameEntrance = (a: SlideObject, b: SlideObject) =>
  a.entranceClick === b.entranceClick && entranceOf(a) === entranceOf(b);
/** PowerPoint can only bring in a group as a whole. Mark the members when each needs
 * its own target, so they can be grouped again without changing their entrances. */
function grouped(placed: readonly PlacedShape[], emu: number, nextId: () => number): PlacedShape[] {
  const found: PlacedShape[] = [];
  for (let at = 0; at < placed.length; ) {
    const first = placed[at] as PlacedShape;
    const { group } = first.object;
    let end = at + 1;
    while (group !== undefined && placed[end]?.object.group === group) end++;
    const members = placed.slice(at, end);
    if (members.length === 1) found.push(first);
    else if (members.every(({ object }) => sameEntrance(object, first.object))) {
      const id = nextId();
      found.push({ id, object: first.object, xml: groupXml(id, members, emu) });
    } else {
      for (const [index, member] of members.entries()) {
        const note = `<a:ext uri="${groupNote(first.id, index)}"/>`;
        found.push({ ...member, xml: member.xml.replace("</a:extLst>", `${note}</a:extLst>`) });
      }
    }
    at = end;
  }
  return found;
}

/** What PowerPoint calls each entrance: Appear, Fade, Fly In from the bottom and Basic Zoom. */
export const ENTRANCE_PRESETS: Record<Entrance, { id: number; subtype: number }> = {
  appear: { id: 1, subtype: 0 },
  fade: { id: 10, subtype: 0 },
  rise: { id: 2, subtype: 4 },
  grow: { id: 23, subtype: 16 },
};
interface TimedShape {
  id: number;
  entrance: Entrance;
  click: number;
  /** A whole shape, a text box, or a paragraph range. Other items need no build list entry. */
  build?: "shape" | "box" | "paragraph";
  range?: { start: number; end: number };
}
/** The slide's animations: one step for each click something waits for, in their order. */
function timingXml(shapes: readonly TimedShape[]): string {
  const clicks = new Map<number, TimedShape[]>();
  const builds = new Map<number, string>();
  for (const shape of shapes) {
    const { click, build, id } = shape;
    const list = clicks.get(click);
    if (list) list.push(shape);
    else clicks.set(click, [shape]);
    if (build) {
      const attributes =
        build === "paragraph" ? ' build="p" bldLvl="1"' : build === "shape" ? ' animBg="1"' : "";
      builds.set(id, `<p:bldP spid="${id}" grpId="0"${attributes}/>`);
    }
  }
  if (!clicks.size) return "";
  // The root and the main sequence have the first two.
  let id = 2;
  const start = '<p:stCondLst><p:cond delay="0"/></p:stCondLst>';
  const effect = ({ id: shape, entrance, build, range }: TimedShape, trigger: string) => {
    const preset = ENTRANCE_PRESETS[entrance];
    const text = range ? `<p:txEl><p:pRg st="${range.start}" end="${range.end}"/></p:txEl>` : "";
    const target = `<p:tgtEl><p:spTgt spid="${shape}">${text}</p:spTgt></p:tgtEl>`;
    const attribute = (name: string) =>
      `<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst>`;
    const own = ++id;
    const shown = `<p:set><p:cBhvr><p:cTn id="${++id}" dur="1" fill="hold">${start}</p:cTn>${target}${attribute("style.visibility")}</p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
    const change = (name: string, from: string, additive = "") =>
      `<p:anim calcmode="lin" valueType="num"><p:cBhvr${additive}><p:cTn id="${++id}" dur="500" fill="hold"/>${target}${attribute(name)}</p:cBhvr><p:tavLst><p:tav tm="0"><p:val>${from}</p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#${name}"/></p:val></p:tav></p:tavLst></p:anim>`;
    const moves = {
      appear: () => "",
      fade: () =>
        `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${++id}" dur="500"/>${target}</p:cBhvr></p:animEffect>`,
      rise: () =>
        change("ppt_x", '<p:strVal val="#ppt_x"/>', ' additive="base"') +
        change("ppt_y", '<p:strVal val="1+#ppt_h/2"/>', ' additive="base"'),
      grow: () => change("ppt_w", '<p:fltVal val="0"/>') + change("ppt_h", '<p:fltVal val="0"/>'),
    };
    return `<p:par><p:cTn id="${own}" presetID="${preset.id}" presetClass="entr" presetSubtype="${preset.subtype}" fill="hold"${build ? ' grpId="0"' : ""} nodeType="${trigger}">${start}<p:childTnLst>${shown}${moves[entrance]()}</p:childTnLst></p:cTn></p:par>`;
  };
  const steps = [...clicks]
    .sort(([a], [b]) => a - b)
    .map(([click, arriving]) => {
      const outer = ++id;
      const inner = ++id;
      // What comes in by itself also starts as the sequence does.
      const opens = click ? "" : '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>';
      return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${opens}</p:stCondLst><p:childTnLst><p:par><p:cTn id="${inner}" fill="hold">${start}<p:childTnLst>${arriving
        .map((shape, at) =>
          effect(shape, at ? "withEffect" : click ? "clickEffect" : "afterEffect"),
        )
        .join("")}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
    });
  const on = (event: "Prev" | "Next") => {
    const list = `p:${event.toLowerCase()}CondLst`;
    return `<${list}><p:cond evt="on${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></${list}>`;
  };
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${steps.join("")}</p:childTnLst></p:cTn>${on("Prev")}${on("Next")}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${builds.size ? `<p:bldLst>${[...builds.values()].join("")}</p:bldLst>` : ""}</p:timing>`;
}

const TITLE_PLACEHOLDER = '<p:ph type="title"/>';
const BODY_PLACEHOLDER = '<p:ph type="body" idx="1"/>';
const TITLE_LINE_HEIGHT = 1.12;
/** The layout part each slide names. PowerPoint offers these for new slides, and import reads them. */
const LAYOUT_PARTS: { layout: Slide["layout"]; type: string; name: string }[] = [
  { layout: "title-and-body", type: "obj", name: "Title and content" },
  { layout: "title", type: "title", name: "Title slide" },
  { layout: "section", type: "secHead", name: "Section" },
  { layout: "two-column", type: "twoObj", name: "Two columns" },
  { layout: "blank", type: "blank", name: "Blank" },
];
/** A picture slide uses the first layout: its picture is placed on the slide itself. */
const layoutPart = (layout: Slide["layout"]) =>
  Math.max(
    0,
    LAYOUT_PARTS.findIndex((part) => part.layout === layout),
  ) + 1;

/** `pictures` are those the file holds, by address; they and `link` come from the caller. */
function slideXml(
  slide: Slide,
  deck: Deck,
  pictures: ReadonlyMap<string, ObjectPicture>,
  link: (href: string) => string,
) {
  const emu = unit(deck);
  const points = emu / EMU_PER_POINT;
  const scaled = ({ x, y, w, h }: Box): Box => ({ x: x * emu, y: y * emu, w: w * emu, h: h * emu });
  const { layout, title = "", body = "", secondBody = "" } = slide;
  const opening = isOpening(layout);
  const own = slide.layout === "image" ? pictures.get(slide.image ?? "") : undefined;
  const { drawing: _drawing, image: _image, ...without } = slide;
  // A picture that isn't in the file leaves its room to the text.
  const boxes = slideRegions(
    own ? { ...without, image: slide.image as string } : without,
    deck.aspectRatio,
  );
  const picture = isPlaced(slide) ? undefined : own;
  const shapes: string[] = [];
  const arriving: TimedShape[] = [];
  let point = 0;
  const divider = rowLine(deck, layout === "section");
  // The first hundred numbers are for the layout, followed by one for each object.
  // Give every group and text part its own number beyond them, including its build target.
  let nextId = 100 + (slide.objects?.length ?? 0);
  const objects = (behind: boolean) => {
    const placed = (slide.objects ?? []).flatMap((object, at): PlacedShape[] => {
      if (!!object.behindText !== behind) return [];
      const id = 100 + at;
      const image = pictures.get(object.image ?? "");
      const xml = objectXml(
        id,
        object,
        emu,
        image,
        link,
        !!own && object.image === slide.image,
        divider,
      );
      return xml ? [{ id, object, xml }] : [];
    });
    const found = grouped(placed, emu, () => nextId++);
    shapes.push(...found.map(({ xml }) => xml));
    for (const { id, object, xml } of found) {
      const entrance = entranceOf(object);
      if (!entrance) continue;
      const entry: TimedShape = { id, entrance, click: object.entranceClick as number };
      if (xml.startsWith("<p:sp>"))
        entry.build = !isTextBox(object) || object.fill || object.stroke ? "shape" : "box";
      arriving.push(entry);
    }
  };
  if (layout === "title") shapes.push(block(6, "Accent", { x: 0, y: 0, w: 20 * emu, h: HEIGHT }));
  else if (!opening && layout !== "blank")
    shapes.push(block(6, "Accent", scaled({ x: 64, y: 0, w: 72, h: 8 })));
  objects(true);
  if (boxes.title && title.trim()) {
    const paragraphs = plainParagraphs(title);
    const size =
      TITLE_SIZE[layout === "title" ? "opening" : layout === "section" ? "section" : "heading"];
    shapes.push(
      textShape(2, "Title", TITLE_PLACEHOLDER, scaled(boxes.title), paragraphs, {
        size: size * points * pptxFit(paragraphs, boxes.title, size, TITLE_LINE_HEIGHT),
        bold: true,
        lineHeight: TITLE_LINE_HEIGHT,
        anchor: opening ? "b" : "ctr",
        font: "+mj-lt",
      }),
    );
    if (boxes.rule) shapes.push(block(7, "Rule", scaled(boxes.rule)));
  }
  const text = (id: number, name: string, placeholder: string, box: Box, markdown: string) => {
    const starts = slide.pointByPoint ? new Set<PptxParagraph>() : undefined;
    const parts = markdownParts(markdown, starts);
    const partStart = Math.max(nextId, id * 1000);
    nextId = partStart + parts.length;
    if (starts) {
      parts.forEach((part, at) => {
        const target = parts.length === 1 && !isPptxTable(part) ? id : partStart + at;
        if (isPptxTable(part)) arriving.push({ id: target, entrance: "fade", click: ++point });
        else {
          let start = 0;
          part.forEach((_, end) => {
            if (end + 1 < part.length && !starts.has(part[end + 1] as PptxParagraph)) return;
            arriving.push({
              id: target,
              entrance: "fade",
              click: ++point,
              build: "paragraph",
              range: { start, end },
            });
            start = end + 1;
          });
        }
      });
    }
    const size = opening ? BODY_SIZE.opening : BODY_SIZE.content;
    const [only = []] = parts;
    const style = (scale: number): TextStyle => ({
      size: size * points * scale,
      colour: opening ? "tx2" : "tx1",
      link,
    });
    if (parts.length < 2 && !isPptxTable(only)) {
      const fit = pptxFit(only, box, size);
      shapes.push(textShape(id, name, placeholder, scaled(box), only, style(fit)));
      return;
    }
    // Text and tables one under the other, each as high as it is thought to be.
    const fit = partsFit(parts, box, size);
    const heights = partHeights(parts, box.w, size * fit);
    let y = box.y;
    let first = true;
    parts.forEach((part, at) => {
      const place = scaled({ ...box, y, h: heights[at] as number });
      const number = partStart + at;
      if (isPptxTable(part)) {
        const rows = rowHeights(part, box.w, size * fit).map((height) => height * emu);
        shapes.push(tableXml(number, place, part, rows, style(fit), divider));
      } else {
        // The slide's first text is its body; the rest are boxes of their own.
        shapes.push(textShape(number, name, first ? placeholder : "", place, part, style(fit)));
        first = false;
      }
      y += (heights[at] as number) + PART_GAP * size * fit;
    });
  };
  if (boxes.body) text(3, "Body", BODY_PLACEHOLDER, boxes.body, body);
  if (boxes.second) text(4, "Second column", "", boxes.second, secondBody);
  if (picture)
    shapes.push(
      `<p:pic><p:nvPicPr><p:cNvPr id="5" name="Image" descr="${xmlText(slide.imageAlt ?? "")}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${picture.id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(scaled(fitInside(boxes.media[0] as Box, picture.size, 1)))}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    );
  objects(false);
  const section = layout === "section";
  return `${DECLARATION}<p:sld ${NS}${slide.hidden ? ' show="0"' : ""}><p:cSld>${section ? BACKGROUND : ""}<p:spTree>${GROUP}${shapes.join("")}</p:spTree></p:cSld>${section ? SECTION_COLOURS : SAME_COLOURS}${timingXml(arriving)}</p:sld>`;
}
function notesXml(notes: string, number: number): string {
  return `${DECLARATION}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>${textShape(3, "Notes", '<p:ph type="body" idx="1"/>', { x: 685800, y: 4400550, w: 5486400, h: 3600450 }, plainParagraphs(notes), { size: 12 })}<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${number}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}
const TYPEFACES: Record<Typeface, string> = {
  sans: "Arial",
  plain: "Arial",
  serif: "Georgia",
  mono: "Courier New",
};
function themeXml(name: string, look: DeckLook): string {
  const { paper, ink, muted, soft, accent } = deckPalette(look);
  const { heading, body } = deckFonts(look);
  const colours = {
    dk1: ink,
    lt1: paper,
    dk2: muted,
    lt2: soft,
    accent1: accent,
    ...Object.fromEntries(EXTRA_ACCENTS.map((value, index) => [`accent${index + 2}`, value])),
    hlink: accent,
    folHlink: accent,
  };
  const font = (typeface: string) =>
    `<a:latin typeface="${typeface}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525">${solid}</a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return `${DECLARATION}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlText(name)}"><a:themeElements><a:clrScheme name="${xmlText(name)}">${Object.entries(
    colours,
  )
    .map(
      ([tag, value]) => `<a:${tag}><a:srgbClr val="${value.slice(1).toUpperCase()}"/></a:${tag}>`,
    )
    .join(
      "",
    )}</a:clrScheme><a:fontScheme name="Suite"><a:majorFont>${font(TYPEFACES[heading])}</a:majorFont><a:minorFont>${font(TYPEFACES[body])}</a:minorFont></a:fontScheme><a:fmtScheme name="Suite"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}
type Relationship = [type: string, target: string, external?: "external"];
const relationships = (entries: Relationship[]) =>
  `${DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(
      ([type, target, external], index) =>
        `<Relationship Id="rId${index + 1}" Type="${type.includes(":") ? type : `${REL}/${type}`}" Target="${xmlText(target)}"${external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;
const LEVEL_STYLE = (size: number, font = "+mn-lt") =>
  `<a:lvl1pPr><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:lvl1pPr>`;

/** The largest box with the picture's proportions that fits an area, in the middle of it. */
function fitInside(
  area: Box,
  size: { width: number; height: number },
  /** A picture beside the text is never enlarged. */
  most = Number.POSITIVE_INFINITY,
): Box {
  const scale = Math.min(most, area.w / size.width, area.h / size.height);
  const w = size.width * scale;
  const h = size.height * scale;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/** The pictures a slide shows; other layouts keep one without showing it. */
const shownPictures = (slide: Slide) =>
  slidePictures(slide.layout === "image" ? slide : { ...slide, image: "" });
/**
 * Builds the .pptx file. `images` maps a picture's URL to its bytes; one that is missing from the
 * map, or is not a readable PNG, JPEG or GIF, is left out.
 */
export function deckToPptx(
  deck: Deck,
  images: ReadonlyMap<string, PptxImage> = new Map(),
): Uint8Array {
  const width = unit(deck) * SLIDE_WIDTH;
  const slides = [...deck.slides].sort((a, b) => a.position - b.position);
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, xml: string) => {
    files[path] = strToU8(xml);
  };
  const media = new Map<string, string>();
  const mediaFiles: Record<string, Uint8Array> = {};
  const extensions = new Set<string>();
  const slideParts = slides.map((slide, index) => {
    const number = index + 1;
    const rels: Relationship[] = [
      ["slideLayout", `../slideLayouts/slideLayout${layoutPart(slide.layout)}.xml`],
      ["notesSlide", `../notesSlides/notesSlide${number}.xml`],
    ];
    const pictures = new Map<string, ObjectPicture>();
    for (const url of shownPictures(slide)) {
      const image = images.get(url);
      const size = image && imageSize(image);
      if (!size) continue;
      let name = media.get(url);
      if (!name) {
        const extension = IMAGE_EXTENSIONS[image.type];
        extensions.add(extension);
        name = `image${media.size + 1}.${extension}`;
        media.set(url, name);
        mediaFiles[`ppt/media/${name}`] = image.bytes;
      }
      pictures.set(url, { id: `rId${rels.push(["image", `../media/${name}`])}`, size });
    }
    const xml = slideXml(slide, deck, pictures, (href) => {
      let at = rels.findIndex(([, target, external]) => external && target === href);
      if (at < 0) at = rels.push(["hyperlink", href, "external"]) - 1;
      return `rId${at + 1}`;
    });
    return { number, slide, rels, xml };
  });
  // The master and its layouts declare the title and body placeholders the slides fill.
  const emu = unit(deck);
  const placeholder = (
    id: number,
    name: string,
    type: string,
    box: Box | undefined,
    size: number,
  ) => {
    if (!box) return "";
    const { x, y, w, h } = box;
    return textShape(id, name, type, { x: x * emu, y: y * emu, w: w * emu, h: h * emu }, [], {
      size,
    });
  };
  const points = emu / EMU_PER_POINT;
  const titleSize = TITLE_SIZE.heading * points;
  const bodySize = BODY_SIZE.content * points;
  const placeholders = (layout: Slide["layout"]) => {
    const { title, body } = regions(layout, deck.aspectRatio, { text: true, media: 0 });
    return (
      placeholder(2, "Title", TITLE_PLACEHOLDER, title, titleSize) +
      placeholder(3, "Body", BODY_PLACEHOLDER, body, bodySize)
    );
  };
  put(
    "[Content_Types].xml",
    `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[
      ...extensions,
    ]
      .map((extension) => `<Default Extension="${extension}" ContentType="image/${extension}"/>`)
      .join(
        "",
      )}<Override PartName="/ppt/presentation.xml" ContentType="${PML}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${PML}.slideMaster+xml"/>${LAYOUT_PARTS.map((_, index) => `<Override PartName="/ppt/slideLayouts/slideLayout${index + 1}.xml" ContentType="${PML}.slideLayout+xml"/>`).join("")}<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${PML}.notesMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slideParts
      .map(
        ({ number }) =>
          `<Override PartName="/ppt/slides/slide${number}.xml" ContentType="${PML}.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${number}.xml" ContentType="${PML}.notesSlide+xml"/>`,
      )
      .join(
        "",
      )}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  put(
    "_rels/.rels",
    relationships([
      ["officeDocument", "ppt/presentation.xml"],
      [
        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
        "docProps/core.xml",
      ],
    ]),
  );
  put(
    "docProps/core.xml",
    `${DECLARATION}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(deck.name)}</dc:title>${deck.description ? `<dc:description>${xmlText(deck.description)}</dc:description>` : ""}<dcterms:created xsi:type="dcterms:W3CDTF">${deck.created.toISOString()}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${deck.modified.toISOString()}</dcterms:modified></cp:coreProperties>`,
  );
  // rId1 master, rId2 notes master, rId3 theme, then one per slide.
  put(
    "ppt/presentation.xml",
    `${DECLARATION}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>${
      slideParts.length
        ? `<p:sldIdLst>${slideParts.map(({ number }) => `<p:sldId id="${255 + number}" r:id="rId${3 + number}"/>`).join("")}</p:sldIdLst>`
        : ""
    }<p:sldSz cx="${width}" cy="${HEIGHT}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    relationships([
      ["slideMaster", "slideMasters/slideMaster1.xml"],
      ["notesMaster", "notesMasters/notesMaster1.xml"],
      ["theme", "theme/theme1.xml"],
      ...slideParts.map(({ number }): [string, string] => ["slide", `slides/slide${number}.xml`]),
    ]),
  );
  put("ppt/theme/theme1.xml", themeXml(lookName(deck), deck));
  put("ppt/theme/theme2.xml", themeXml("Suite notes", { theme: "light" }));
  put(
    "ppt/slideMasters/slideMaster1.xml",
    `${DECLARATION}<p:sldMaster ${NS}><p:cSld>${BACKGROUND}<p:spTree>${GROUP}${placeholders("title-and-body")}</p:spTree></p:cSld>${COLOUR_MAP}<p:sldLayoutIdLst>${LAYOUT_PARTS.map((_, index) => `<p:sldLayoutId id="${2147483649 + index}" r:id="rId${index + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>${LEVEL_STYLE(titleSize * 100, "+mj-lt")}</p:titleStyle><p:bodyStyle>${LEVEL_STYLE(bodySize * 100)}</p:bodyStyle><p:otherStyle>${LEVEL_STYLE(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  put(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relationships([
      ...LAYOUT_PARTS.map(
        (_, index): Relationship => ["slideLayout", `../slideLayouts/slideLayout${index + 1}.xml`],
      ),
      ["theme", "../theme/theme1.xml"],
    ]),
  );
  LAYOUT_PARTS.forEach(({ layout, type, name }, index) => {
    put(
      `ppt/slideLayouts/slideLayout${index + 1}.xml`,
      `${DECLARATION}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}"><p:spTree>${GROUP}${placeholders(layout)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    );
    put(
      `ppt/slideLayouts/_rels/slideLayout${index + 1}.xml.rels`,
      relationships([["slideMaster", "../slideMasters/slideMaster1.xml"]]),
    );
  });
  put(
    "ppt/notesMasters/notesMaster1.xml",
    `${DECLARATION}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>${COLOUR_MAP}<p:notesStyle>${LEVEL_STYLE(1200)}</p:notesStyle></p:notesMaster>`,
  );
  put(
    "ppt/notesMasters/_rels/notesMaster1.xml.rels",
    relationships([["theme", "../theme/theme2.xml"]]),
  );
  for (const { number, slide, rels, xml } of slideParts) {
    put(`ppt/slides/slide${number}.xml`, xml);
    put(`ppt/slides/_rels/slide${number}.xml.rels`, relationships(rels));
    put(`ppt/notesSlides/notesSlide${number}.xml`, notesXml(slide.notes ?? "", number));
    put(
      `ppt/notesSlides/_rels/notesSlide${number}.xml.rels`,
      relationships([
        ["notesMaster", "../notesMasters/notesMaster1.xml"],
        ["slide", `../slides/slide${number}.xml`],
      ]),
    );
  }
  // The content types part leads the archive, as packages conventionally have it.
  return zipSync({ ...files, ...mediaFiles }, { level: 6 });
}

/** The most picture data put into one file; what is over it is left out and counted. */
export const PPTX_IMAGE_BYTES = 200 * 1024 * 1024;
/**
 * Loads the pictures an export needs: one read for each that a slide shows.
 * Images that fail to load or are in a format PowerPoint cannot embed are counted in `skipped`.
 */
export async function collectPptxImages(
  deck: Deck,
  read: (url: string) => Promise<Blob>,
): Promise<{ images: Map<string, PptxImage>; skipped: number }> {
  const urls = new Set(deck.slides.flatMap(shownPictures));
  const images = new Map<string, PptxImage>();
  let bytes = 0;
  // A few at a time, so that reading stops once there is enough.
  await createConcurrentMapper(4)([...urls], async (url) => {
    try {
      if (bytes > PPTX_IMAGE_BYTES) return;
      const blob = await read(url);
      bytes += blob.size;
      if (bytes > PPTX_IMAGE_BYTES) return;
      const image = { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
      if (isPptxImageType(image.type) && imageSize(image as PptxImage))
        images.set(url, image as PptxImage);
    } catch {
      // Counted below: the export goes ahead without this picture.
    }
  });
  return { images, skipped: urls.size - images.size };
}
/** What PowerPoint leaves out or presents differently, for the export toast. */
export function pptxExportWarning(deck: Deck, skippedImages: number): string | undefined {
  const drawings = deck.slides.filter((slide) => slide.drawing).length;
  const parts: string[] = [];
  if (skippedImages)
    parts.push(
      `${skippedImages === 1 ? "1 image couldn't" : `${skippedImages} images couldn't`} be included. PowerPoint export supports PNG, JPEG and GIF images.`,
    );
  if (drawings)
    parts.push(
      `${drawings === 1 ? "1 slide's drawing isn't" : `${drawings} slides' drawings aren't`} included. Linked drawings aren't exported to PowerPoint.`,
    );
  const asText = (object: SlideObject) => {
    if (!object.text?.includes("|") || object.image || isLine(object)) return false;
    const content = markdownParts(object.text);
    return content.some(isPptxTable) && !editableTable(object, content);
  };
  if (deck.slides.some((slide) => slide.objects?.some(asText)))
    parts.push("PowerPoint shows some tables as text in columns.");
  const separated = ({ objects = [] }: Slide) =>
    groupsOf(objects).some((group) =>
      group.some((object) => !sameEntrance(group[0] as SlideObject, object)),
    );
  if (deck.slides.some(separated))
    parts.push("PowerPoint separates grouped objects with different entrances.");
  return parts.length ? parts.join(" ") : undefined;
}
