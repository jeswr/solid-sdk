// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
import { chipIri } from "@jeswr/suite-sdk/chips/core";
import type { JSONContent } from "@tiptap/react";
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  HeadingLevel,
  ImageRun,
  ImportedXmlComponent,
  InternalHyperlink,
  type IParagraphOptions,
  type IParagraphStyleOptions,
  type IRunOptions,
  LevelFormat,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  type ParagraphChild,
  SimpleField,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
} from "docx";
import { EMPTY_NOTE, footnotesOf, jsonFootnote, noteIn, tidySigns } from "../editor/footnotes";
import { imageAlignment, imageCaption } from "../editor/image-figure";
import { validLink } from "../editor/logic";
import type { PageSetup } from "../editor/page-setup";
import { type Sheet, sheetOf } from "../editor/paper";
import {
  colourHex,
  fontFamily,
  fontSize,
  indentLevel,
  lineHeight,
  paragraphSpace,
} from "../editor/styles";
import { DOCX_CONTENTS } from "./docx-inspect";
import { wordListFormat } from "./docx-list-format";
import { type QuoteAncestor, quoteStyleName } from "./docx-quotes";

export interface ExportImage {
  data: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  type: "png" | "jpg" | "gif" | "bmp";
}
export type ReadExportImage = (src: string) => Promise<ExportImage>;
type DocxBlock = Paragraph | Table | TableOfContents;
const children = (node: JSONContent) => node.content ?? [];
/** Word measures borders in eighths of a point. */
const border = (size: number) => ({ style: BorderStyle.SINGLE, size, color: "808080" });
const HAIRLINE = border(4);
const codeFont = "Source Code Pro";
const A4 = { width: 11906, height: 16838 };
/** A4 minus two 1in margins, in CSS pixels (docx converts pixels to EMUs). */
export const PAGE_WIDTH = (A4.width - 2880) / 15;
const twips = (mm: number) => Math.round((mm / 25.4) * 1440);
/** The sheet in twentieths of a point. Without paper settings, what these files always had. */
function wordPage(page: PageSetup) {
  if (!page.paper)
    return { ...A4, room: { width: PAGE_WIDTH, height: Number.POSITIVE_INFINITY }, margin: {} };
  const sheet: Sheet = sheetOf(page);
  const [width, height, top, right, bottom, left] = [
    sheet.width,
    sheet.height,
    sheet.marginTop,
    sheet.marginRight,
    sheet.marginBottom,
    sheet.marginLeft,
  ].map(twips) as [number, number, number, number, number, number];
  // In the middle of the margin, as the browser prints them, and never pushing the words down.
  const middle = (margin: number) => Math.max(0, Math.round((margin - LINE) / 2));
  return {
    width,
    height,
    room: { width: (width - left - right) / 15, height: (height - top - bottom) / 15 },
    margin: { top, right, bottom, left, header: middle(top), footer: middle(bottom) },
  };
}
/** The height of a line in a header or footer. */
const LINE = 230;

/**
 * The widths of a table's columns in twentieths of a point, when somebody has set any. Columns
 * nobody set share what is left of the page, and a table wider than the page is made to fit.
 */
function columnWidths(table: JSONContent, room: number): number[] | undefined {
  const set = children(children(table)[0] ?? {}).flatMap((cell) =>
    Array.from({ length: Number(cell.attrs?.colspan ?? 1) }, (_, i) =>
      Math.max(0, Number(cell.attrs?.colwidth?.[i]) || 0),
    ),
  );
  const total = (widths: number[]) => widths.reduce((sum, width) => sum + width, 0);
  if (total(set) === 0) return undefined;
  const share = Math.max(
    80,
    (room - total(set)) / Math.max(1, set.filter((width) => width === 0).length),
  );
  const widths = set.map((width) => width || share);
  const scale = Math.min(1, room / total(widths)) * 15;
  return widths.map((width) => Math.round(width * scale));
}

/** Text and image links must both create native Word hyperlink relationships. */
function hyperlink(href: unknown, runs: ParagraphChild[]): ParagraphChild[] {
  const link = validLink(String(href ?? ""));
  return link ? [new ExternalHyperlink({ link, children: runs })] : runs;
}

function inline(node: JSONContent, footnote: (id: string) => ParagraphChild): ParagraphChild[] {
  if (node.type === "hardBreak") return [new TextRun({ break: 1 })];
  if (node.type === "chip") {
    // Word has no chip: keep the label and the IRI as a native hyperlink (the kind is lost, so
    // a re-import yields linked text). An unsafe IRI exports as plain label text, as in Markdown.
    const iri = String(node.attrs?.iri ?? "");
    const href = chipIri(iri) ? validLink(iri) : null;
    const label = String(node.attrs?.label ?? "") || (href ?? "");
    if (!label) return [];
    return hyperlink(href, [new TextRun({ text: label, ...(href ? { style: "Hyperlink" } : {}) })]);
  }
  if (node.type !== "text") return children(node).flatMap((child) => inline(child, footnote));
  const note = jsonFootnote(node);
  if (note) return [footnote(note)];
  const marks = new Set((node.marks ?? []).map((mark) => mark.type));
  const link = node.marks?.find((mark) => mark.type === "link");
  const href = validLink(String(link?.attrs?.href ?? ""));
  const style = node.marks?.find((mark) => mark.type === "textStyle")?.attrs;
  const family = fontFamily(style?.fontFamily);
  const size = fontSize(style?.fontSize);
  const color = colourHex(style?.color);
  const fill = colourHex(style?.backgroundColor);
  const options: IRunOptions = {
    text: node.text ?? "",
    ...(marks.has("bold") ? { bold: true } : {}),
    ...(marks.has("italic") ? { italics: true } : {}),
    ...(marks.has("strike") ? { strike: true } : {}),
    ...(marks.has("subscript") ? { subScript: true } : {}),
    ...(marks.has("superscript") ? { superScript: true } : {}),
    ...(marks.has("underline") ? { underline: {} } : {}),
    ...(marks.has("highlight") ? { highlight: "yellow" } : {}),
    ...(marks.has("code")
      ? { style: "InlineCode", font: codeFont, shading: { fill: "F2F2F2" } }
      : {}),
    ...(href && !marks.has("code") ? { style: "Hyperlink" } : {}),
    ...(family
      ? {
          font:
            family === "var(--font-ui)"
              ? "Onest"
              : (family.split(",")[0] as string).replaceAll('"', ""),
        }
      : {}),
    ...(size ? { size: Number.parseFloat(size) * 2 } : {}),
    ...(color ? { color } : {}),
    ...(fill ? { shading: { fill } } : {}),
  };
  const run = new TextRun(options);
  return hyperlink(href, [run]);
}

/** The page setup as Word has it: a line with the words, then the number at a tab stop. */
function margins({ header, footer, numbers, total }: PageSetup, room: number) {
  const line = (text: string | undefined, tabs: number) =>
    new Paragraph({
      tabStops: [
        { type: TabStopType.CENTER, position: room / 2 },
        { type: TabStopType.RIGHT, position: room },
      ],
      spacing: { after: 0 },
      children: [
        new TextRun({
          font: "Onest",
          size: 18,
          color: "696969",
          children: [
            text ?? "",
            ...Array.from({ length: tabs }, () => new Tab()),
            ...(tabs ? [PageNumber.CURRENT] : []),
            ...(tabs && total ? [" of ", PageNumber.TOTAL_PAGES] : []),
          ],
        }),
      ],
    });
  const above = numbers === "top-right" ? 2 : 0;
  const below = numbers === "bottom-right" ? 2 : numbers === "bottom-center" ? 1 : 0;
  return {
    ...(header || above
      ? { headers: { default: new Header({ children: [line(header, above)] }) } }
      : {}),
    ...(footer || below
      ? { footers: { default: new Footer({ children: [line(footer, below)] }) } }
      : {}),
  };
}

const noteBookmark = (number: number) => `_Footnote${number}`;

/** Word numbers each native reference. Later signs use its cross-reference
 * field, with a linked number for readers that show only the saved result. */
class NoteReference extends SimpleField {
  constructor(number: number) {
    const anchor = noteBookmark(number);
    super(`NOTEREF ${anchor} \\f \\h`);
    this.root.push(
      new InternalHyperlink({
        anchor,
        children: [new TextRun({ text: String(number), superScript: true })],
      }),
    );
  }
}

/** Convert PM JSON directly: no HTML, editor, pod writes or remote snapshot needed. */
export async function toDocx(
  json: JSONContent,
  readImage: ReadExportImage,
  page: PageSetup = {},
): Promise<Document> {
  const footnotes: Record<string, { children: Paragraph[] }> = {};
  const numbers = new Map<string, number>();
  const footnote = (id: string) => {
    const previous = numbers.get(id);
    if (previous) return new NoteReference(previous);
    const number = numbers.size + 1;
    numbers.set(id, number);
    const paragraphs = noteIn(footnotesOf(json), id) ?? EMPTY_NOTE;
    footnotes[number] = {
      children: paragraphs.map(
        (paragraph) =>
          new Paragraph({
            style: "FootnoteText",
            children: children(paragraph).flatMap((child) => inline(child, footnote)),
          }),
      ),
    };
    return new Bookmark({
      id: noteBookmark(number),
      children: [new FootnoteReferenceRun(number)],
    });
  };
  const sheet = wordPage(page);
  let listInstance = 0;
  let quoteInstance = 0;
  const numberingConfig = (
    reference: string,
    start: number,
    listLevel: number,
    format: (typeof LevelFormat)[keyof typeof LevelFormat],
  ) => ({
    reference,
    levels: Array.from({ length: 9 }, (_, level) => ({
      level,
      start: level === listLevel ? start : 1,
      format,
      text: format === LevelFormat.BULLET ? "•" : `%${level + 1}.`,
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
    })),
  });
  const config = [numberingConfig("bullets", 1, 0, LevelFormat.BULLET)];
  const continuationStyles = new Map<string, { id: string; name: string; basedOn: string }>();
  const quoteStyles = new Map<string, IParagraphStyleOptions>();
  const tableStyles = new Map<string, ImportedXmlComponent>();
  const styleName = (style: string) =>
    style.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/Heading(\d)$/, "Heading $1");
  const quotedStyle = (quotes: readonly QuoteAncestor[], style: string, table = false) => {
    const name = quoteStyleName(quotes, styleName(style));
    const styles = table ? tableStyles : quoteStyles;
    if (!styles.has(name)) {
      const id = table
        ? `SuiteQuoteTable${tableStyles.size}`
        : style === "Quote" && ![...quoteStyles.values()].some((style) => style.id === "Quote")
          ? "Quote"
          : `SuiteQuote${quoteStyles.size}`;
      if (table) {
        const tableStyle = new ImportedXmlComponent("w:style", {
          "w:type": "table",
          "w:styleId": id,
        });
        tableStyle.push(new ImportedXmlComponent("w:name", { "w:val": name }));
        tableStyles.set(name, tableStyle);
      } else
        quoteStyles.set(name, {
          id,
          name,
          ...(id === "Quote" ? { run: { italics: true } } : { basedOn: style }),
        });
      return id;
    }
    // IDs are deterministic within each style collection.
    return table
      ? `SuiteQuoteTable${[...tableStyles.keys()].indexOf(name)}`
      : (quoteStyles.get(name) as IParagraphStyleOptions).id;
  };
  async function blocks(
    nodes: JSONContent[],
    depth = -1,
    quotes: readonly QuoteAncestor[] = [],
    marker: {
      numbering: { reference: string; instance: number } | undefined;
      task: string | undefined;
    } = { numbering: undefined, task: undefined },
  ): Promise<DocxBlock[]> {
    const result: DocxBlock[] = [];
    // Every emitted paragraph carries its container context, including images,
    // unavailable-image text, rules and blocks reached through a wrapper.
    const addParagraph = ({ heading, ...options }: IParagraphOptions) => {
      const level = Math.min(Math.max(0, depth), 8);
      // A block's own indent adds to its quote indentation. Inside lists the indent is
      // the nesting level, which import reads back; a block indent there is not kept.
      const own = depth < 0 ? ((options.indent?.left as number | undefined) ?? 0) : 0;
      const left = 720 * ((depth >= 0 ? level + 1 : 0) + quotes.length) + own;
      let style = options.style ?? heading ?? (quotes.length ? "Quote" : undefined);
      if (depth >= 0 && !marker.numbering && !marker.task) {
        if (style) {
          const id = `ListContinuation${style}`;
          continuationStyles.set(id, {
            id,
            name: `List Continuation ${styleName(style)}`,
            basedOn: style,
          });
          style = id;
        } else style = "ListContinuation";
      }
      if (marker.task) style = marker.task === "☑ " ? "TaskChecked" : "TaskUnchecked";
      if (quotes.length) style = quotedStyle(quotes, style as string);
      result.push(
        new Paragraph({
          ...options,
          ...(style ? { style } : {}),
          ...(marker.numbering ? { numbering: { ...marker.numbering, level } } : {}),
          ...(left ? { indent: { left } } : {}),
          ...(quotes.length ? { border: { left: border(24), ...options.border } } : {}),
          children: [
            ...(marker.task ? [new TextRun({ text: marker.task, style: "TaskMarker" })] : []),
            ...(options.children ?? []),
          ],
        }),
      );
      // Exactly one marker per item, regardless of its first block's type.
      marker.numbering = undefined;
      marker.task = undefined;
    };
    for (const node of nodes) {
      const content = children(node);
      switch (node.type) {
        case "paragraph":
        case "heading": {
          const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
          const alignment = {
            left: AlignmentType.LEFT,
            center: AlignmentType.CENTER,
            right: AlignmentType.RIGHT,
            justify: AlignmentType.JUSTIFIED,
          }[String(node.attrs?.textAlign)];
          const indent = indentLevel(node.attrs?.indent);
          addParagraph({
            ...(alignment ? { alignment } : {}),
            spacing: {
              ...(lineHeight(node.attrs?.lineHeight)
                ? { line: Math.round(Number(node.attrs?.lineHeight) * 240) }
                : {}),
              ...(paragraphSpace(node.attrs?.spaceBefore)
                ? { before: Number.parseFloat(node.attrs?.spaceBefore) * 20 }
                : {}),
              ...(paragraphSpace(node.attrs?.spaceAfter)
                ? { after: Number.parseFloat(node.attrs?.spaceAfter) * 20 }
                : {}),
            },
            ...(indent
              ? {
                  indent: { left: indent * 720 },
                  // Word reads an indented paragraph after a list as the list's
                  // continuation; a named style keeps it a separate paragraph.
                  ...(node.type === "paragraph" && depth < 0 && !quotes.length
                    ? { style: "Indented" }
                    : {}),
                }
              : {}),
            ...(node.type === "heading"
              ? { heading: headings[Number(node.attrs?.level) - 1] ?? HeadingLevel.HEADING_3 }
              : {}),
            children: content.flatMap((child) => inline(child, footnote)),
          });
          break;
        }
        case "bulletList":
        case "orderedList":
        case "taskList": {
          const instance = ++listInstance;
          const reference = node.type === "orderedList" ? `numbers-${instance}` : "bullets";
          if (node.type === "orderedList")
            config.push(
              numberingConfig(
                reference,
                Number(node.attrs?.start ?? 1),
                Math.min(depth + 1, 8),
                wordListFormat(node.attrs?.type),
              ),
            );
          for (const item of content) {
            result.push(
              ...(await blocks(children(item), depth + 1, quotes, {
                numbering: node.type === "taskList" ? undefined : { reference, instance },
                task: node.type === "taskList" ? (item.attrs?.checked ? "☑ " : "☐ ") : undefined,
              })),
            );
          }
          break;
        }
        case "blockquote":
          result.push(
            ...(await blocks(
              content,
              depth,
              [...quotes, { id: ++quoteInstance, lists: depth + 1 }],
              marker,
            )),
          );
          break;
        case "codeBlock":
          addParagraph({
            style: "Code",
            keepLines: true,
            shading: { fill: "F2F2F2" },
            children: content
              .map((child) => child.text ?? "")
              .join("")
              .split("\n")
              .flatMap((line, lineIndex) => [
                ...(lineIndex ? [new TextRun({ break: 1 })] : []),
                ...line
                  .split("\t")
                  .flatMap((text, index) => [
                    ...(index ? [new TextRun({ children: [new Tab()] })] : []),
                    new TextRun({ text, font: codeFont, size: 20 }),
                  ]),
              ]),
          });
          break;
        case "horizontalRule":
          if (node.attrs?.kind === "page-break") addParagraph({ children: [new PageBreak()] });
          // Word fills in the page numbers when it updates the table.
          else if (node.attrs?.kind === "contents")
            result.push(
              new TableOfContents(DOCX_CONTENTS, { hyperlink: true, headingStyleRange: "1-3" }),
            );
          else addParagraph({ style: "HorizontalRule", border: { bottom: border(6) } });
          break;
        case "image": {
          const alt = String(node.attrs?.alt ?? "");
          const align = imageAlignment(node.attrs?.textAlign);
          const aligned = align
            ? {
                alignment: {
                  left: AlignmentType.LEFT,
                  center: AlignmentType.CENTER,
                  right: AlignmentType.RIGHT,
                }[align],
              }
            : {};
          try {
            const image = await readImage(String(node.attrs?.src ?? ""));
            const rawWidth = String(node.attrs?.width ?? "100%");
            const wanted = rawWidth.endsWith("%")
              ? (sheet.room.width * Math.min(100, Math.max(1, Number.parseFloat(rawWidth)))) / 100
              : Math.min(sheet.room.width, Math.max(1, Number(rawWidth)));
            const width = Math.min(wanted, (sheet.room.height * image.width) / image.height);
            addParagraph({
              ...aligned,
              children: hyperlink(node.attrs?.link?.href, [
                new ImageRun({
                  data: image.data,
                  type: image.type,
                  transformation: { width, height: (width * image.height) / image.width },
                  altText: { name: alt, title: alt, description: alt },
                }),
              ]),
            });
          } catch {
            addParagraph({
              ...aligned,
              children: [new TextRun(`[Image unavailable: ${alt}]`)],
            });
          }
          // A caption follows its image as an italic paragraph with the same alignment, in
          // Word's built-in Caption style, which import reads back as the image's caption.
          const caption = imageCaption(node.attrs?.caption);
          if (caption)
            addParagraph({
              ...aligned,
              style: "Caption",
              children: [new TextRun({ text: caption, italics: true })],
            });
          break;
        }
        case "table": {
          const rows: TableRow[] = [];
          const widths = columnWidths(node, sheet.room.width);
          for (const row of content) {
            const cells: TableCell[] = [];
            for (const cell of children(row)) {
              cells.push(
                new TableCell({
                  // The table carries its surrounding context; each cell starts its own.
                  children: (await blocks(children(cell))).filter(
                    (block): block is Paragraph | Table => !(block instanceof TableOfContents),
                  ),
                  columnSpan: Number(cell.attrs?.colspan ?? 1),
                  rowSpan: Number(cell.attrs?.rowspan ?? 1),
                  ...(cell.type === "tableHeader" ? { shading: { fill: "F2F2F2" } } : {}),
                  borders: {
                    top: HAIRLINE,
                    bottom: HAIRLINE,
                    left: HAIRLINE,
                    right: HAIRLINE,
                  },
                }),
              );
            }
            rows.push(
              new TableRow({
                ...(children(row).every((cell) => cell.type === "tableHeader")
                  ? { tableHeader: true }
                  : {}),
                children: cells,
              }),
            );
          }
          result.push(
            new Table({
              ...(widths
                ? {
                    columnWidths: widths,
                    layout: TableLayoutType.FIXED,
                    width: {
                      size: widths.reduce((sum, width) => sum + width, 0),
                      type: WidthType.DXA,
                    },
                  }
                : { width: { size: 100, type: WidthType.PERCENTAGE } }),
              ...(quotes.length ? { style: quotedStyle(quotes, "Table", true) } : {}),
              ...(depth >= 0 || quotes.length
                ? {
                    indent: {
                      size: 720 * ((depth >= 0 ? Math.min(depth, 8) + 1 : 0) + quotes.length),
                      type: WidthType.DXA,
                    },
                  }
                : {}),
              rows,
            }),
          );
          break;
        }
        default:
          result.push(...(await blocks(content, depth, quotes, marker)));
      }
    }
    return result;
  }
  const content = await blocks(children(tidySigns(json)));
  const document = new Document({
    footnotes,
    numbering: { config },
    styles: {
      paragraphStyles: [
        { id: "Code", name: "Code", run: { font: codeFont, size: 20 } },
        ...(![...quoteStyles.values()].some((style) => style.id === "Quote")
          ? [{ id: "Quote", name: "Quote", run: { italics: true } }]
          : []),
        { id: "ListContinuation", name: "List Continuation" },
        { id: "Indented", name: "Indented", basedOn: "Normal" },
        { id: "TaskChecked", name: "Task Checked" },
        { id: "TaskUnchecked", name: "Task Unchecked" },
        { id: "HorizontalRule", name: "Horizontal Rule" },
        { id: "Caption", name: "Caption", basedOn: "Normal", run: { italics: true } },
        ...continuationStyles.values(),
        ...quoteStyles.values(),
      ],
      characterStyles: [
        { id: "InlineCode", name: "Inline Code", run: { font: codeFont } },
        { id: "TaskMarker", name: "Task Marker" },
      ],
      default: {
        // Without this gap Word sets every paragraph of the document as one solid block.
        document: {
          run: { font: "Source Serif 4", size: 22 },
          paragraph: { spacing: { after: 120, line: 276 } },
        },
        heading1: { run: { font: "Onest", size: 48, bold: true } },
        heading2: { run: { font: "Onest", size: 36, bold: true } },
        heading3: { run: { font: "Onest", size: 28, bold: true } },
      },
    },
    sections: [
      {
        properties: {
          page: {
            // The library turns the sides round itself, from the paper as it stands upright.
            size: {
              width: Math.min(sheet.width, sheet.height),
              height: Math.max(sheet.width, sheet.height),
              ...(sheet.width > sheet.height ? { orientation: PageOrientation.LANDSCAPE } : {}),
            },
            margin: { top: 1440, bottom: 1440, left: 1440, right: 1440, ...sheet.margin },
          },
        },
        ...margins(page, Math.round(sheet.room.width * 15)),
        children: content,
      },
    ],
  });
  // Append table styles without replacing docx's document/heading defaults.
  for (const style of tableStyles.values()) document.Styles.addChildElement(style);
  // WordprocessingML specifies font substitution through the font table's alternate name.
  for (const [name, fallback] of [
    ["Source Serif 4", "Georgia"],
    ["Onest", "Arial"],
    [codeFont, "Courier New"],
  ]) {
    document.FontTable.View.addChildElement(
      ImportedXmlComponent.fromXmlString(
        `<w:font w:name="${name}"><w:altName w:val="${fallback}"/></w:font>`,
      ),
    );
  }
  // Keep content solely in native Word parts. A custom-property JSON snapshot
  // survives deletions in external editors and leaks the deleted content.
  return document;
}
