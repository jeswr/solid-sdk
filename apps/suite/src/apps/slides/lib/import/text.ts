// AUTHORED-BY Claude Opus 5.6
/** PowerPoint paragraphs as the Markdown a slide keeps, written by the editor's own writer. */
import { type TextNode, writeSlideBlock } from "../text/markdown";

export interface ImportedParagraph {
  nodes: TextNode[];
  level: number;
  marker?: "bullet" | { start: number };
}

export const plainText = (nodes: readonly TextNode[]) =>
  nodes.map((node) => node.text ?? "\n").join("");
const isCode = (node: TextNode) => node.marks?.some(({ type }) => type === "code");

/** A paragraph set wholly in a code font over several lines is a block of code. */
function block({ nodes }: ImportedParagraph): TextNode {
  return nodes.some((node) => node.type === "hardBreak") &&
    nodes.every((node) => node.type === "hardBreak" || isCode(node))
    ? { type: "codeBlock", content: [{ type: "text", text: plainText(nodes) }] }
    : { type: "paragraph", content: nodes };
}

/** PowerPoint keeps lists as levels on paragraphs; a slide keeps them inside one another. */
function nest(paragraphs: readonly ImportedParagraph[]): TextNode[] {
  const root: TextNode[] = [];
  let open: { items: TextNode[]; level: number; start: number }[] = [];
  for (const paragraph of paragraphs) {
    const { nodes, level, marker } = paragraph;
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
  return root;
}

export function paragraphsToMarkdown(paragraphs: readonly ImportedParagraph[]): string {
  const written: string[] = [];
  // Only blocks with something in them get this far, and those are always written.
  for (const node of nest(paragraphs))
    written.push(writeSlideBlock(node, written.at(-1)) as string);
  return written.join("\n\n");
}
