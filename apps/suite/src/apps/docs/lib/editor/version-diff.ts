// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { Node } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { JSONContent } from "@tiptap/react";
import { type BlockChange, type DocumentNode, diffDocuments } from "../diff";
import { jsonFootnotes, SIGN } from "./footnote-signs";

/** Positions are absolute in the compared ("before") ProseMirror document. */
export type VersionDiffMark =
  | { kind: "deleted" | "formatted"; from: number; to: number }
  | { kind: "inserted"; at: number; text: string }
  | { kind: "deleted-block"; from: number; to: number }
  | { kind: "inserted-block"; at: number; text: string };

/** The diff counts these as one position; every other leaf as an open/close pair. */
const DIFF_ATOMS = new Set(["image", "hardBreak", "horizontalRule"]);

/** Map a block-relative diff position to a block-relative ProseMirror position. */
function blockOffset(block: Node, position: number) {
  let wide = 0;
  block.descendants((node, offset) => {
    // offset is relative to the block's content; +1 for the block's opening token.
    if (
      node.isLeaf &&
      !node.isText &&
      !DIFF_ATOMS.has(node.type.name) &&
      offset + 1 + wide < position
    )
      wide++;
  });
  return position - wide;
}

/** Nodes arrive normalised by the diff: text is a string, content an array. */
function plainText(node: DocumentNode): string {
  if (node.type === "text") return node.text as string;
  if (node.type === "hardBreak") return "\n";
  const children = node.content as readonly DocumentNode[];
  const parts = children.map(plainText);
  return children.some((child) => child.type === "text" || child.type === "hardBreak")
    ? parts.join("")
    : parts.filter(Boolean).join("\n");
}

/**
 * Changes from `before` (the previewed version) to `after` (the current document),
 * as marks on `before`: text only in the version is deleted, text only in the
 * current document is inserted. Throws the diff library's RangeError/TypeError.
 */
export function versionDiffMarks(before: Node, after: DocumentNode): VersionDiffMark[] {
  // A sign alone would say nothing about what was added.
  const signed = jsonFootnotes(after as JSONContent).length > 0;
  const readable = (text: string) => (signed ? text.replaceAll(SIGN, "[footnote]") : text);
  const changes: BlockChange[] = diffDocuments(before.toJSON() as DocumentNode, after);
  const starts: number[] = [];
  before.forEach((_node, offset) => {
    starts.push(offset);
  });
  const block = (index: number) => before.child(index);
  const end = (index: number) => (starts[index] as number) + block(index).nodeSize;
  const removed = new Set<number>();
  const insertedBefore: number[] = [];
  for (const change of changes) {
    if (change.kind === "deleted") removed.add(change.beforeIndex);
    else if (change.kind === "inserted") insertedBefore.push(change.afterIndex);
  }
  const kept = starts.map((_start, index) => index).filter((index) => !removed.has(index));
  const marks: VersionDiffMark[] = [];
  for (const change of changes) {
    if (change.kind === "deleted") {
      marks.push({
        kind: "deleted-block",
        from: starts[change.beforeIndex] as number,
        to: end(change.beforeIndex),
      });
    } else if (change.kind === "inserted") {
      // Blocks of the current document that precede this one and exist in the version.
      const paired =
        change.afterIndex - insertedBefore.filter((index) => index < change.afterIndex).length;
      let anchor = paired === 0 ? -1 : (kept[paired - 1] as number);
      // Show a replacement after the blocks it replaced.
      while (removed.has(anchor + 1)) anchor++;
      marks.push({
        kind: "inserted-block",
        at: anchor < 0 ? 0 : end(anchor),
        text: readable(plainText(change.after)),
      });
    } else {
      const node = block(change.beforeIndex);
      const start = starts[change.beforeIndex] as number;
      const at = (position: number) => start + blockOffset(node, position);
      for (const inline of change.inline) {
        if (inline.kind === "inserted")
          marks.push({ kind: "inserted", at: at(inline.before.from), text: readable(inline.text) });
        else
          marks.push({
            kind: inline.kind === "deleted" ? "deleted" : "formatted",
            from: at(inline.before.from),
            to: at(inline.before.to),
          });
      }
      // Attribute-only and structural edits have no inline ranges to show.
      if (!change.inline.length)
        marks.push({ kind: "formatted", from: start + 1, to: start + node.nodeSize - 1 });
    }
  }
  return marks;
}

/** Visually hidden words a screen reader speaks; ins/del roles alone go unannounced. */
export const DIFF_ADDED = "Added:";
export const DIFF_REMOVED = "Removed:";
export const DIFF_REMOVED_END = "End of removed text.";
function hidden(text: string): HTMLElement {
  const element = document.createElement("span");
  element.className = "su-sr-only";
  element.textContent = text;
  return element;
}
function widget(tag: "ins" | "div", text: string) {
  return () => {
    const element = document.createElement(tag);
    element.className = tag === "ins" ? "docs-diff-inserted" : "docs-diff-inserted-block";
    // Text only: version content never reaches the DOM as markup.
    element.append(hidden(`${DIFF_ADDED} `), text || "Content added");
    element.contentEditable = "false";
    return element;
  };
}
function marker(text: string) {
  return () => hidden(text);
}

export function versionDiffDecorations(doc: Node, marks: readonly VersionDiffMark[]) {
  const decorations: Decoration[] = [];
  marks.forEach((mark, index) => {
    if (mark.kind === "deleted" && mark.to > mark.from)
      decorations.push(
        Decoration.widget(mark.from, marker(`${DIFF_REMOVED} `), {
          side: -1,
          key: `docs-diff-${index}-removed`,
        }),
        Decoration.inline(mark.from, mark.to, { nodeName: "del", class: "docs-diff-deleted" }),
        Decoration.widget(mark.to, marker(` ${DIFF_REMOVED_END}`), {
          side: 1,
          key: `docs-diff-${index}-removed-end`,
        }),
      );
    else if (mark.kind === "formatted" && mark.to > mark.from)
      decorations.push(
        Decoration.inline(mark.from, mark.to, {
          class: "docs-diff-formatted",
          title: "Formatting changed",
        }),
      );
    else if (mark.kind === "deleted-block")
      decorations.push(
        Decoration.node(mark.from, mark.to, { class: "docs-diff-deleted-block" }),
        // Inside the block, so it is read with the removed text.
        Decoration.widget(mark.from + 1, marker(`${DIFF_REMOVED} `), {
          side: -1,
          key: `docs-diff-${index}-removed-block`,
        }),
      );
    else if (mark.kind === "inserted" || mark.kind === "inserted-block")
      decorations.push(
        Decoration.widget(mark.at, widget(mark.kind === "inserted" ? "ins" : "div", mark.text), {
          side: 1,
          key: `docs-diff-${index}-${mark.text}`,
        }),
      );
  });
  return DecorationSet.create(doc, decorations);
}
