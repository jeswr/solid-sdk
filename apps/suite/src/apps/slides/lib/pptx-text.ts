// AUTHORED-BY Claude Opus 5.6
/** Slide text as the paragraphs a PowerPoint text box holds, read with the editor's own parser. */
import { BODY_SIZE, type Box, fitScale } from "./design";
import { parseSlideMarkdown, type TextNode } from "./text/markdown";

export interface PptxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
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
  /** A block of code, already set at its own scale. */
  code?: boolean;
}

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

/** Markdown the editor doesn't model, such as a table: its words, line by line. */
function verbatim(source: string): PptxParagraph[] {
  return source.split("\n").flatMap((line) => {
    const item = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    const text = (item?.[2] ?? line)
      .replace(/^\s*(?:#{1,6}\s+|>\s?)/, "")
      .replace(/<[^>]*>/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .trim();
    // The dashes between a table's heading and its rows are not text.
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
      return [{ ...base, runs: [] }];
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

export function markdownParagraphs(markdown: string): PptxParagraph[] {
  return parseSlideMarkdown(markdown).blocks.flatMap(({ node }) => paragraphs(node, 0, false));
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
  return fitScale((scale) => {
    let height = 0;
    paragraphs.forEach((paragraph, index) => {
      const em = size * scale * paragraph.scale;
      const width = box.w - (paragraph.level + (paragraph.marker ? 1 : 0)) * INDENT * size * scale;
      const rows = [0];
      for (const { text, lineBreak } of paragraph.runs)
        if (lineBreak) rows.push(0);
        else rows[rows.length - 1] = (rows.at(-1) as number) + letterWidth(text) * em;
      for (const row of rows)
        height += Math.max(1, Math.ceil(row / Math.max(width, em))) * em * lineHeight;
      if (index) height += paragraphGap(paragraph) * em;
    });
    return height <= box.h;
  });
}
