// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** PowerPoint paragraphs as the Markdown a slide keeps, written by the editor's own writer. */
import { type TextNode, writeSlideBlock } from "../text/markdown";

export interface ImportedParagraph {
  nodes: TextNode[];
  level: number;
  marker?: "bullet" | { start: number };
  /** A table in place of text; it stands on its own line. */
  table?: TextNode;
  /** Only in files Slides made itself, which note what PowerPoint has no word for. */
  heading?: 1 | 2 | 3;
  quote?: boolean;
  rule?: boolean;
}

export const plainText = (nodes: readonly TextNode[]) =>
  nodes.map((node) => node.text ?? "\n").join("");
/** For a heading, or the heading row of a table, which are bold already. */
export const withoutBold = ({ marks, ...node }: TextNode): TextNode => {
  const others = marks?.filter(({ type }) => type !== "bold");
  return others?.length ? { ...node, marks: others } : node;
};
const isCode = (node: TextNode) => node.marks?.length === 1 && node.marks[0]?.type === "code";

/** A paragraph set wholly in a code font over several lines is a block of code. */
function block({ nodes, heading }: ImportedParagraph): TextNode {
  if (heading)
    return { type: "heading", attrs: { level: heading }, content: nodes.map(withoutBold) };
  return nodes.some((node) => node.type === "hardBreak") &&
    nodes.every((node) => node.type === "hardBreak" || isCode(node))
    ? { type: "codeBlock", content: [{ type: "text", text: plainText(nodes) }] }
    : { type: "paragraph", content: nodes };
}

/** PowerPoint keeps lists as levels on paragraphs; a slide keeps them inside one another. */
function nest(paragraphs: readonly ImportedParagraph[]): TextNode[] {
  const root: TextNode[] = [];
  let open: { items: TextNode[]; level: number; start: number }[] = [];
  let quoted: ImportedParagraph[] = [];
  const endQuote = () => {
    const content = quoted.length ? nest(quoted) : [];
    if (content.length) root.push({ type: "blockquote", content });
    quoted = [];
  };
  for (const paragraph of paragraphs) {
    const { nodes, level, marker, table, quote, rule, ...own } = paragraph;
    if (quote) {
      open = [];
      quoted.push({
        ...own,
        nodes,
        level,
        ...(marker ? { marker } : {}),
        ...(rule ? { rule } : {}),
      });
      continue;
    }
    endQuote();
    if (table || rule) {
      open = [];
      root.push(table ?? { type: "horizontalRule" });
      continue;
    }
    if (!plainText(nodes).trim()) continue;
    if (!marker) {
      open = [];
      root.push(block(paragraph));
      continue;
    }
    const start = marker === "bullet" ? 0 : marker.start;
    open = open.filter(
      (entry) => entry.level < level || (entry.level === level && entry.start === start),
    );
    let last = open.at(-1);
    if (last?.level !== level) {
      const items: TextNode[] = [];
      (last?.items.at(-1)?.content ?? root).push(
        start
          ? { type: "orderedList", attrs: { start }, content: items }
          : { type: "bulletList", content: items },
      );
      last = { items, level, start };
      open.push(last);
    }
    last.items.push({ type: "listItem", content: [{ type: "paragraph", content: nodes }] });
  }
  endQuote();
  return root;
}

export function paragraphsToMarkdown(paragraphs: readonly ImportedParagraph[]): string {
  const written: string[] = [];
  // Only blocks with something in them get this far, and those are always written.
  for (const node of nest(paragraphs))
    written.push(writeSlideBlock(node, written.at(-1)) as string);
  return written.join("\n\n");
}
