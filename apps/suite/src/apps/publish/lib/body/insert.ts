// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { afterBlock } from "./columns";

/**
 * Put pictures in the text together, in order and side by side: at a place, or where the caret is.
 * One at a time, each would replace the one before it, which stays selected.
 */
export function insertPictures(editor: Editor, sources: readonly string[], at?: number) {
  const pictures = sources.map((src, index) => ({
    type: "picture",
    attrs: { src, alt: "", title: "", beside: index > 0 },
  }));
  const { doc, selection } = editor.state;
  // A selected picture stays as well. A cell cannot hold a picture:
  // add it after the table without replacing any of the selected words.
  const place =
    at ??
    (editor.isActive("table")
      ? afterBlock(selection.$to)
      : "node" in selection
        ? selection.to
        : undefined);
  const chain = editor.chain();
  if (place === undefined) chain.focus().insertContent(pictures);
  else chain.insertContentAt(Math.min(place, doc.content.size), pictures);
  chain.run();
}

/**
 * A picture stays selected once it is added, so that it can be described. Words written then go
 * under it; the editor would put them in its place.
 */
export function writeBelowPicture({ state, dispatch }: EditorView) {
  const { selection, schema, tr } = state;
  if (!(selection instanceof NodeSelection) || !selection.node.isBlock) return;
  const { nodeAfter } = selection.$to;
  if (!nodeAfter?.isTextblock || nodeAfter.childCount)
    tr.insert(selection.to, schema.node("paragraph"));
  dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)));
}
