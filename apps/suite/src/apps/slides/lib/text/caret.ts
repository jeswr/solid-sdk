// AUTHORED-BY Claude Opus 5.6
/** Keeps the cursor beside the same words when someone else's words arrive in the text around it. */
import type { Node } from "@tiptap/pm/model";
import { type EditorState, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { movedPlace } from "../merge-text";

/** A picture or a line break counts as one letter, and so does the step from block to block. */
const textTo = (doc: Node, place: number) => doc.textBetween(0, place, "\n", "\ufffc");
function placeOf(doc: Node, length: number): number {
  let [low, high] = [0, doc.content.size];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (textTo(doc, middle).length < length) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** `change`, with the selection of the text it starts from beside the words it was beside. */
export function keepSelection({ doc, selection }: EditorState, change: Transaction): Transaction {
  const [before, after] = [doc, change.doc].map((text) => textTo(text, text.content.size)) as [
    string,
    string,
  ];
  const [anchor, head] = [selection.anchor, selection.head].map((place) => {
    const moved = movedPlace(before, after, textTo(doc, place).length);
    return Selection.near(change.doc.resolve(placeOf(change.doc, moved))).$head;
  }) as [Selection["$anchor"], Selection["$head"]];
  return change.setSelection(TextSelection.between(anchor, head));
}
