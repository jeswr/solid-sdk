// AUTHORED-BY Claude Opus 5.6
/** Putting text side by side, and what can be done with it from the toolbar. */
import { Fragment, type Node, type ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { MAX_SIDE_BY_SIDE } from "./schema";

/** The columns the caret is in: where they start, and which of them it is. */
function here({ selection: { $from } }: EditorState) {
  const layout = $from.node(1);
  return layout?.type.name === "columns"
    ? { layout, at: $from.before(1), index: $from.index(1) }
    : undefined;
}
/** How many columns the caret is among: none, two or more. */
export const columnsHere = (state: EditorState) => here(state)?.layout.childCount ?? 0;

const emptyColumn = ({ schema }: EditorState) => schema.nodes.column?.createAndFill() as Node;
function finish(editor: Editor, tr: Transaction, caret: number) {
  tr.setSelection(TextSelection.near(tr.doc.resolve(caret))).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
}
/** After the block at a place, which inside columns is a block of that column. */
export function afterBlock(place: ResolvedPos): number {
  const depth = place.node(1)?.type.name === "columns" ? 3 : 1;
  return place.depth >= depth ? place.after(depth) : place.pos;
}
/** Two empty columns after the block the caret is in, or in its place when it is empty. */
export function insertColumns(editor: Editor) {
  const { state } = editor;
  const { $to, to } = state.selection;
  const block = $to.node(1);
  const start = block && !block.content.size ? $to.before(1) : block ? $to.after(1) : to;
  const layout = state.schema.nodes.columns?.create(null, [
    emptyColumn(state),
    emptyColumn(state),
  ]) as Node;
  finish(editor, state.tr.replaceWith(start, block?.content.size ? start : to, layout), start + 3);
}
/**
 * `add` puts an empty column after this one. `remove` takes this one and what is in it away, and
 * a column left on its own is ordinary text again, as everything is after `apart`.
 */
export function changeColumns(editor: Editor, change: "add" | "remove" | "apart") {
  const { state } = editor;
  const found = here(state);
  if (!found) return;
  const { layout, at, index } = found;
  const columns = [...layout.children];
  if (change === "add") {
    if (columns.length === MAX_SIDE_BY_SIDE) return;
    columns.splice(index + 1, 0, emptyColumn(state));
  }
  if (change === "remove") columns.splice(index, 1);
  const together = change !== "apart" && columns.length > 1;
  const content = together
    ? Fragment.from(layout.copy(Fragment.from(columns)))
    : Fragment.from(columns.flatMap((column) => [...column.children]));
  // The caret stays where it was, or goes to the new column or the nearest one that is left.
  const target = Math.min(change === "add" ? index + 1 : index, columns.length - 1);
  const before = columns
    .slice(0, target)
    .reduce((size, column) => size + (together ? column.nodeSize : column.content.size), 0);
  finish(
    editor,
    state.tr.replaceWith(at, at + layout.nodeSize, content),
    at + before + (together ? 3 : 1),
  );
}
