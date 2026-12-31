// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** What the toolbar can do to the text being typed, and what applies at the cursor. */

import type { NodeType, Node as TextDocument } from "@tiptap/pm/model";
import { AllSelection, type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection, isInTable, mergeCells, selectedRect, splitCell } from "@tiptap/pm/tables";
import type { Editor } from "@tiptap/react";
import { isSlideLink } from "./markdown";

export const TEXT_STYLES = {
  paragraph: "Normal text",
  h1: "Large heading",
  h2: "Heading",
  h3: "Small heading",
  blockquote: "Quote",
  codeBlock: "Code",
} as const;
export type TextStyle = keyof typeof TEXT_STYLES;

export function textStyle(editor: Editor): TextStyle {
  if (editor.isActive("heading"))
    return `h${editor.getAttributes("heading").level}` as "h1" | "h2" | "h3";
  if (editor.isActive("blockquote")) return "blockquote";
  return editor.isActive("codeBlock") ? "codeBlock" : "paragraph";
}
export function setTextStyle(editor: Editor, style: TextStyle) {
  const current = textStyle(editor);
  if (style === current) return;
  const chain = editor.chain().focus();
  if (current === "blockquote") chain.toggleBlockquote();
  if (style === "paragraph") chain.setParagraph();
  else if (style === "blockquote") chain.setParagraph().toggleBlockquote();
  else if (style === "codeBlock") chain.setCodeBlock();
  else chain.setHeading({ level: Number(style.slice(1)) as 1 | 2 | 3 });
  chain.run();
}
/** Typing over everything keeps the bold or link the text started with, as typing over a word does. */
export function typeOverAll(state: EditorState, typed: string): Transaction | undefined {
  if (!(state.selection instanceof AllSelection)) return;
  const { firstChild } = state.doc;
  const marks = firstChild?.isTextblock ? firstChild.firstChild?.marks : undefined;
  if (!marks?.length) return;
  const { tr, schema } = state;
  return tr.deleteSelection().replaceSelectionWith(schema.text(typed, marks), false);
}
/** The address someone meant: "example.org" and "sam@example.org" are links too. */
export function linkAddress(typed: string): string | undefined {
  const value = typed.trim();
  if (!value || /\s/.test(value)) return;
  const address = isSlideLink(value)
    ? value
    : /^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(value)
      ? `mailto:${value}`
      : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)
        ? undefined
        : `https://${value}`;
  try {
    const { protocol, hostname } = new URL(address ?? "");
    return protocol === "mailto:" || hostname.includes(".") || hostname === "localhost"
      ? address
      : undefined;
  } catch {
    return;
  }
}
/** Links the selected words, or the link under the cursor, or adds the address as typed. */
export function setLink(editor: Editor, href: string, label = href) {
  const { empty, from } = editor.state.selection;
  if (!empty || editor.isActive("link")) {
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    return;
  }
  editor
    .chain()
    .focus()
    .insertContent({ type: "text", text: label, marks: [{ type: "link", attrs: { href } }] })
    .setTextSelection(from + label.length)
    .unsetMark("link")
    .run();
}

/** Adds a table of three rows and columns under the line being typed, or in place of an empty one. */
export function insertTable(editor: Editor) {
  const { doc, schema, selection, tr } = editor.state;
  const type = (name: string) => schema.nodes[name] as NodeType;
  const row = (cell: string) =>
    type("tableRow").create(
      null,
      Array.from({ length: 3 }, () => type(cell).createAndFill() as TextDocument),
    );
  const table = type("table").create(null, [
    row("tableHeader"),
    row("tableCell"),
    row("tableCell"),
  ]);
  // Before anyone has clicked in the text, the table goes under all of it.
  const { $to } = editor.isFocused ? selection : TextSelection.atEnd(doc);
  const line = $to.depth ? $to.node(1) : undefined;
  const empty = line?.type.name === "paragraph" && !line.childCount;
  const end = line ? $to.after(1) : doc.content.size;
  const start = empty ? $to.before(1) : end;
  tr.replaceWith(start, end, table);
  // Past the opening of the table, its first row, the cell and that cell's line.
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start + 4)).scrollIntoView());
  editor.view.focus();
}
export const CELL_EDITS = ["Merge cells", "Merge right", "Merge down", "Split cell"] as const;

/** The same command tests availability and performs the edit. With a single
 * cursor, extend by exactly one row or column. Never take part of another join. */
export function cellEdit(editor: Editor, edit: (typeof CELL_EDITS)[number], apply = false) {
  let state = editor.state;
  if (!isInTable(state)) return false;
  const { map, tableStart, top, left, bottom, right } = selectedRect(state);
  const at = (x: number, y: number) => tableStart + (map.map[y * map.width + x] as number);
  const first = at(left, top);
  if (edit === "Merge right" || edit === "Merge down") {
    if (
      state.selection instanceof CellSelection &&
      state.selection.$headCell.pos !== state.selection.$anchorCell.pos
    )
      return false;
    const x = edit === "Merge right" ? right : right - 1;
    const y = edit === "Merge down" ? bottom : bottom - 1;
    if (x >= map.width || y >= map.height) return false;
    const target = map.findCell(at(x, y) - tableStart);
    if (target.left < left || target.top < top || target.right > x + 1 || target.bottom > y + 1)
      return false;
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, first, at(x, y))));
  }
  const run = edit === "Split cell" ? splitCell : mergeCells;
  if (!apply) return run(state);
  return run(state, (tr) => {
    // Keep typing after the last joined word. Leaving the whole cell selected
    // would replace every line on the next keystroke.
    const end = first + (tr.doc.nodeAt(first) as TextDocument).nodeSize - 2;
    tr.setSelection(TextSelection.create(tr.doc, end));
    editor.view.dispatch(tr.setMeta("sld-step", true).scrollIntoView());
  });
}

/** Deleting the only row or column leaves nothing of the table, so the table goes. */
function deleteFromTable(editor: Editor, part: "deleteRow" | "deleteColumn") {
  if (!editor.chain().focus().setMeta("sld-step", true)[part]().run())
    editor.chain().focus().setMeta("sld-step", true).deleteTable().run();
}
/** What can be done to the table around the cursor, in the words Docs uses. */
export const TABLE_ACTIONS: readonly [label: string, run: (editor: Editor) => void][] = [
  [
    "Add row above",
    (editor) => editor.chain().focus().setMeta("sld-step", true).addRowBefore().run(),
  ],
  [
    "Add row below",
    (editor) => editor.chain().focus().setMeta("sld-step", true).addRowAfter().run(),
  ],
  [
    "Add column left",
    (editor) => editor.chain().focus().setMeta("sld-step", true).addColumnBefore().run(),
  ],
  [
    "Add column right",
    (editor) => editor.chain().focus().setMeta("sld-step", true).addColumnAfter().run(),
  ],
  ["Delete row", (editor) => deleteFromTable(editor, "deleteRow")],
  ["Delete column", (editor) => deleteFromTable(editor, "deleteColumn")],
  [
    "Delete table",
    (editor) => editor.chain().focus().setMeta("sld-step", true).deleteTable().run(),
  ],
];
