// AUTHORED-BY Claude Opus 5.6
import type { Schema, Node as TextDocument } from "@tiptap/pm/model";
import { parseSlideMarkdown, type TextNode, writeSlideBlock } from "./markdown";

interface Written {
  raw: string;
  gap: string;
  /** The block that followed in the text this one was read from. */
  next?: TextDocument;
}
/**
 * One field's text between the deck's Markdown and the editor's document. Editor blocks are
 * immutable and keep their identity until they are edited, so every block that was not touched is
 * written back exactly as it was read, whatever style of Markdown it uses.
 */
export class SlideText {
  private written = new WeakMap<TextDocument, Written>();
  private original: { markdown: string; blocks: readonly TextDocument[] } | undefined;
  constructor(private schema: Schema) {}
  read(markdown: string): TextDocument[] {
    const { blocks } = parseSlideMarkdown(markdown);
    const nodes = blocks.map(({ node }) => this.schema.nodeFromJSON(node));
    nodes.forEach((node, index) => {
      const { raw, gap } = blocks[index] as (typeof blocks)[number];
      const next = nodes[index + 1];
      this.written.set(node, { raw, gap, ...(next ? { next } : {}) });
    });
    this.original = { markdown, blocks: nodes };
    return nodes.length ? nodes : [this.schema.node("paragraph")];
  }
  /**
   * Call after putting the blocks last read into a document that kept some equal ones of its own:
   * those then stand for the text just read as well.
   */
  settle(document: TextDocument) {
    const original = this.original;
    if (original?.blocks.length !== document.childCount) return;
    const blocks = document.children;
    original.blocks.forEach((node, index) => {
      const { raw, gap } = this.written.get(node) as Written;
      const next = blocks[index + 1];
      this.written.set(blocks[index] as TextDocument, { raw, gap, ...(next ? { next } : {}) });
    });
    this.original = { markdown: original.markdown, blocks };
  }
  write(document: TextDocument): string {
    const original = this.original;
    const children = document.children;
    if (
      original?.blocks.length === children.length &&
      children.every((child, index) => child === original.blocks[index])
    )
      return original.markdown;
    let text = "";
    let last: { node: TextDocument; written: Written } | undefined;
    for (const node of children) {
      let written = this.written.get(node);
      const adjoining = last !== undefined && last.written.next === node;
      if (!written || (last && !adjoining && sameList(last.node, node))) {
        const raw = writeSlideBlock(node.toJSON() as TextNode, last?.written.raw);
        if (raw === undefined) continue;
        written = { raw, gap: "" };
        if (!last || !sameList(last.node, node)) this.written.set(node, written);
      }
      if (last) text += adjoining ? last.written.gap : "\n\n";
      text += written.raw;
      last = { node, written };
    }
    return text;
  }
}
const sameList = (a: TextDocument, b: TextDocument) =>
  a.type === b.type && (a.type.name === "bulletList" || a.type.name === "orderedList");

/**
 * The top-level blocks that differ between two documents, as positions in the current one and the
 * blocks to put there. An undo then moves only what it changed, and the cursor stays elsewhere.
 */
export function changedBlocks(
  current: TextDocument,
  next: readonly TextDocument[],
): { from: number; to: number; blocks: TextDocument[] } | undefined {
  const before = current.children;
  let start = 0;
  while (
    start < before.length &&
    start < next.length &&
    (before[start] as TextDocument).eq(next[start] as TextDocument)
  )
    start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < next.length - start &&
    (before[before.length - 1 - end] as TextDocument).eq(
      next[next.length - 1 - end] as TextDocument,
    )
  )
    end++;
  if (start === before.length && start === next.length) return undefined;
  const size = (nodes: readonly TextDocument[]) =>
    nodes.reduce((total, node) => total + node.nodeSize, 0);
  return {
    from: size(before.slice(0, start)),
    to: size(before.slice(0, before.length - end)),
    blocks: next.slice(start, next.length - end),
  };
}
