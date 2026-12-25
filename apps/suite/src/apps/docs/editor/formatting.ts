// AUTHORED-BY Codex
import type { Editor } from "@tiptap/react";
import { indentLevel } from "../lib/editor/styles";

export function indentDocument(editor: Editor, direction: -1 | 1) {
  const item = editor.isActive("taskItem") ? "taskItem" : "listItem";
  if (editor.isActive(item))
    return direction === 1
      ? editor.chain().focus().sinkListItem(item).run()
      : editor.chain().focus().liftListItem(item).run();
  return editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
        if (node.type.name === "paragraph" || node.type.name === "heading")
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            indent: indentLevel(Math.min(8, (indentLevel(node.attrs.indent) ?? 0) + direction)),
          });
      });
      return true;
    })
    .run();
}

export function paragraphSpacing(editor: Editor, attrs: Record<string, string | null>) {
  editor
    .chain()
    .focus()
    .updateAttributes("paragraph", attrs)
    .updateAttributes("heading", attrs)
    .run();
}

export function clearFormatting(editor: Editor) {
  editor
    .chain()
    .focus()
    .unsetAllMarks()
    .resetAttributes("paragraph", [
      "lineHeight",
      "spaceBefore",
      "spaceAfter",
      "indent",
      "textAlign",
    ])
    .resetAttributes("heading", ["lineHeight", "spaceBefore", "spaceAfter", "indent", "textAlign"])
    .clearNodes()
    .run();
}

/** The sizes docs.css draws text without a size of its own at. */
const BODY_PT = 11;
const HEADING_PT: Record<number, number> = { 1: 24, 2: 18, 3: 14 };
export const MIN_PT = 6;
export const MAX_PT = 96;

/** The size of the text at the caret, in points. */
export function currentFontSize(editor: Editor): number {
  return (
    Number.parseFloat(editor.getAttributes("textStyle").fontSize) ||
    HEADING_PT[editor.getAttributes("heading").level] ||
    BODY_PT
  );
}

export function stepFontSize(editor: Editor, by: -1 | 1): boolean {
  const size = Math.min(MAX_PT, Math.max(MIN_PT, currentFontSize(editor) + by));
  return editor.chain().focus().setFontSize(`${size}pt`).run();
}
