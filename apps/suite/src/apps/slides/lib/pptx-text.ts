// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Slide text as the paragraphs a PowerPoint text box holds, read with the editor's own parser. */
import { BODY_SIZE, type Box, fitScale } from "./design";
import { parseSlideMarkdown, shownTable, type TextNode } from "./text/markdown";
import { tableGrid } from "./text/table";

export interface PptxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
  textColour?: `#${string}`;
  highlight?: `#${string}`;
  /** A line break inside the paragraph; it has no text. */
  lineBreak?: boolean;
}
export interface PptxParagraph {
  runs: PptxRun[];
  /** How deep in lists the paragraph sits; 0 outside them. */
  level: number;
  /** A bullet, or a number: PowerPoint counts on from `start` while a run of items lasts. */
  marker?: "bullet" | { start: number };
  /** Text size against ordinary body text. */
  scale: number;
  heading?: 1 | 2 | 3;
  quote?: boolean;
  /** A line across the slide; it has no text. */
  rule?: boolean;
  /** A block of code, already set at its own scale. */
  code?: boolean;
  /** A table inside a shape uses one tab stop per cell, including empty cells. */
  row?: { header: boolean; stops: { pos: number; align: string }[]; merges: BlockNote[] };
}

export type BlockNote =
  | "heading-1"
  | "heading-2"
  | "heading-3"
  | "quote"
  | "rule"
  | "table-head"
  | "table-row"
  | `merge-${number}-${number}x${number}`;
/**
 * PowerPoint has no headings, quotes or rules inside a text box. Export notes them beside the
 * paragraph, in the place the format keeps for an app's own notes, so that import finds them again.
 */
export const blockNote = (name: BlockNote) => `solid-slides:${name}`;
/** The same for something placed on a slide: PowerPoint keeps the size its text was fitted to. */
export const placedNote = (textSize: number) => `solid-slides:placed-${textSize}`;
/** Neighbours that need separate PowerPoint animation targets. Local to this slide. */
export const groupNote = (first: number, index: number) => `solid-slides:group-${first}-${index}`;
export function readGroupNote(uri: string) {
  const match = /^solid-slides:group-(\d{1,10})-(\d{1,10})$/.exec(uri);
  if (match) return { first: Number(match[1]), index: Number(match[2]) };
}
/** Beside it, on the slide's own picture once that was moved from where its layout puts it. */
export const OWN_PICTURE_NOTE = "solid-slides:own-picture";
/** Distinguish an explicit word colour from automatic ink or a box's own colour. */
export const INK_NOTE = "solid-slides:ink";
export const readPlacedNote = (uri: string): number | undefined => {
  const size = /^solid-slides:placed-(\d{1,3})$/.exec(uri)?.[1];
  return size === undefined ? undefined : Number(size);
};

const HEADING_SCALE = { 1: 1.45, 2: 1.25, 3: 1.08 } as const;
const QUOTE_SCALE = 1.2;
export const CODE_SCALE = 0.86;
/** PowerPoint numbers up to here. */
const LAST_START = 32767;
/** PowerPoint has nine levels of indent. */
const DEEPEST = 8;

function runs(nodes: readonly TextNode[] = []): PptxRun[] {
  return nodes.map((node) => {
    if (node.type === "hardBreak") return { text: "", lineBreak: true };
    const run: PptxRun = { text: node.text as string };
    for (const { type, attrs } of node.marks ?? []) {
      if (type === "link") run.href = attrs?.href as string;
      else if (type === "textColour" || type === "highlight")
        run[type] = attrs?.colour as `#${string}`;
      else run[type as "bold" | "italic" | "strike" | "code"] = true;
    }
    return run;
  });
}
const lines = (text: string, run: Partial<PptxRun> = {}): PptxRun[] =>
  text
    .split("\n")
    .flatMap((line, index) => [
      ...(index ? [{ text: "", lineBreak: true }] : []),
      { ...run, text: line },
    ]);

/** Markdown the editor doesn't model, such as raw HTML: its words, line by line. */
function verbatim(source: string): PptxParagraph[] {
  return source.split("\n").flatMap((line) => {
    const item = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    const text = (item?.[2] ?? line)
      .replace(/^\s*(?:#{1,6}\s+|>\s?)/, "")
      .replace(/<[^>]*>/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .trim();
    // The dashes under a table's heading are not text.
    if (!text || /^[|:\s-]+$/.test(text)) return [];
    return [
      {
        runs: [{ text }],
        level: item ? Math.min(DEEPEST, Math.floor((item[1] as string).length / 2)) : 0,
        scale: 1,
        ...(item ? { marker: "bullet" as const } : {}),
      },
    ];
  });
}

function paragraphs(node: TextNode, level: number, quote: boolean): PptxParagraph[] {
  const base = {
    level,
    scale: quote ? QUOTE_SCALE : 1,
    ...(quote ? { quote } : {}),
  };
  switch (node.type) {
    case "paragraph":
      return [{ ...base, runs: runs(node.content) }];
    case "heading": {
      const heading = node.attrs?.level as 1 | 2 | 3;
      return [
        { ...base, heading, scale: base.scale * HEADING_SCALE[heading], runs: runs(node.content) },
      ];
    }
    case "codeBlock":
      return [
        {
          ...base,
          code: true,
          scale: base.scale * CODE_SCALE,
          runs: lines(node.content?.[0]?.text ?? "", { code: true }),
        },
      ];
    case "blockquote":
      return children(node, level, true);
    case "bulletList":
    case "orderedList": {
      const marker =
        node.type === "bulletList"
          ? ("bullet" as const)
          : { start: Math.min(LAST_START, Math.max(1, node.attrs?.start as number)) };
      return (node.content as TextNode[]).flatMap((item) => {
        const [first, ...rest] = children(item, level, quote, level + 1);
        return [{ ...(first as PptxParagraph), marker }, ...rest];
      });
    }
    case "horizontalRule":
      return [{ ...base, rule: true, runs: [] }];
    default:
      return verbatim(node.attrs?.source as string);
  }
}
/** `nested` is the level of lists inside, which sit one deeper than the text they follow. */
const children = (node: TextNode, level: number, quote: boolean, nested = level) =>
  (node.content as TextNode[]).flatMap((child) =>
    paragraphs(
      child,
      Math.min(
        DEEPEST,
        child.type === "bulletList" || child.type === "orderedList" ? nested : level,
      ),
      quote,
    ),
  );

export interface PptxCell {
  paragraph: PptxParagraph;
  colspan?: number;
  rowspan?: number;
  horizontal?: true;
  vertical?: true;
  align?: "center" | "right";
}
/** Rows of cells, the first of them the heading. */
export interface PptxTable {
  rows: PptxCell[][];
}
/** Text and the tables between it, in order: a text box in PowerPoint can't hold a table. */
export type PptxPart = PptxParagraph[] | PptxTable;
export const isPptxTable = (part: PptxPart): part is PptxTable => "rows" in part;
function pptxTable(node: TextNode): PptxTable {
  return {
    rows: tableGrid(node.content as TextNode[]).map((row, at) =>
      row.map(({ cell: { content, attrs }, dx, dy, colspan, rowspan }) => ({
        ...(dx ? { horizontal: true as const } : colspan > 1 ? { colspan } : {}),
        ...(dy ? { vertical: true as const } : rowspan > 1 ? { rowspan } : {}),
        paragraph: {
          runs:
            dx || dy
              ? []
              : runs(content?.[0]?.content).map((run) => (at ? run : { ...run, bold: true })),
          level: 0,
          scale: TABLE_SCALE,
        },
        ...(attrs?.align ? { align: attrs.align as "center" | "right" } : {}),
      })),
    ),
  };
}
/** Record point boundaries before several paragraphs are flattened into one PowerPoint shape. */
export function markdownParts(markdown: string, starts?: Set<PptxParagraph>): PptxPart[] {
  const parts: PptxPart[] = [];
  for (const { node, raw } of parseSlideMarkdown(markdown).blocks) {
    const last = parts.at(-1);
    const table = node.type === "table" ? node : shownTable(raw);
    if (table) parts.push(pptxTable(table));
    else {
      const lines = paragraphs(node, 0, false);
      const list = node.type === "bulletList" || node.type === "orderedList";
      lines.forEach((line, at) => {
        if (at === 0 || (list && line.marker && !line.level)) starts?.add(line);
      });
      if (last && !isPptxTable(last)) last.push(...lines);
      else parts.push(lines);
    }
  }
  return parts;
}
/** Text with no formatting of its own: a title, or speaker notes. */
export function plainParagraphs(text: string): PptxParagraph[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => ({ runs: [{ text: line }], level: 0, scale: 1 }));
}

/** Space above a paragraph, as a share of the text size. */
export const paragraphGap = ({ marker }: PptxParagraph) => (marker ? 0.42 : 0.62);
/** How far a list level is indented, as a share of the text size. */
export const INDENT = 1.35;
export const LINE_HEIGHT = 1.4;
// Arial's letters average about half their size in width, and East Asian ones the whole of it.
const letterWidth = (text: string) =>
  [...text].reduce((total, char) => total + (char > "\u2e7f" ? 1 : 0.53), 0);

/** How a table is set, as on the slide: the size of its text, and the space around it in a cell. */
export const TABLE_SCALE = 0.84;
export const TABLE_LINE = 1.35;
export const CELL_X = 0.6 * TABLE_SCALE;
export const CELL_Y = 0.36 * TABLE_SCALE;
/** The gap between a table and the text beside it, as a share of the text size. */
export const PART_GAP = 0.62;
/** Each column's share of the width, by its longest text, so that short ones don't waste any. */
export function columnShares({ rows }: PptxTable): number[] {
  const lengths = (rows[0] as PptxCell[]).map((_, column) =>
    Math.min(
      32,
      Math.max(
        5,
        ...rows.map((cells) => {
          const { paragraph, colspan = 1 } = cells[column] as PptxCell;
          return letterWidth(words(paragraph)) / colspan;
        }),
      ),
    ),
  );
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return lengths.map((length) => length / total);
}
const words = ({ runs }: PptxParagraph) => runs.map(({ text }) => text).join("");
/** The height of some paragraphs in a box of one width, at a text size of `size`. */
function textHeight(
  paragraphs: readonly PptxParagraph[],
  width: number,
  size: number,
  lineHeight: number,
): number {
  let height = 0;
  paragraphs.forEach((paragraph, index) => {
    const em = size * paragraph.scale;
    const room = width - (paragraph.level + (paragraph.marker ? 1 : 0)) * INDENT * size;
    const rows = [0];
    for (const { text, lineBreak } of paragraph.runs)
      if (lineBreak) rows.push(0);
      else rows[rows.length - 1] = (rows.at(-1) as number) + letterWidth(text) * em;
    for (const row of rows)
      height += Math.max(1, Math.ceil(row / Math.max(room, em))) * em * lineHeight;
    if (index) height += paragraphGap(paragraph) * em;
  });
  return height;
}
/** How high each row of a table is, at a text size of `size`. */
export function rowHeights(table: PptxTable, width: number, size: number): number[] {
  const shares = columnShares(table);
  return table.rows.map(
    (cells) =>
      2 * CELL_Y * size +
      Math.max(
        ...cells.map(
          ({ paragraph, colspan = 1, rowspan = 1 }, at) =>
            textHeight(
              [paragraph],
              width * shares.slice(at, at + colspan).reduce((a, b) => a + b) - 2 * CELL_X * size,
              size,
              TABLE_LINE,
            ) / rowspan,
        ),
      ),
  );
}
/** The height of each part, one under the other, at a text size of `size`. */
export const partHeights = (parts: readonly PptxPart[], width: number, size: number) =>
  parts.map((part) =>
    isPptxTable(part)
      ? rowHeights(part, width, size).reduce((sum, height) => sum + height, 0)
      : textHeight(part, width, size, LINE_HEIGHT),
  );
/** As `pptxFit`, for text with tables in it. */
export const partsFit = (
  parts: readonly PptxPart[],
  box: Pick<Box, "w" | "h">,
  size: number,
): number =>
  fitScale(
    (scale) =>
      partHeights(parts, box.w, size * scale).reduce((sum, height) => sum + height, 0) +
        (parts.length - 1) * PART_GAP * size * scale <=
      box.h,
  );

/**
 * How much smaller text must be set to stay inside its box, estimated from its length: a file
 * can't be measured, and PowerPoint only fits text to its box again once someone edits it.
 */
export function pptxFit(
  paragraphs: readonly PptxParagraph[],
  box: Pick<Box, "w" | "h">,
  size: number = BODY_SIZE.content,
  lineHeight: number = LINE_HEIGHT,
): number {
  return fitScale((scale) => textHeight(paragraphs, box.w, size * scale, lineHeight) <= box.h);
}
