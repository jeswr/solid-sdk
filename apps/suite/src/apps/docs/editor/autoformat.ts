// AUTHORED-BY Claude Fable 5.2
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { type AutoformatReplacement, autoformatInput } from "../lib/autoformat";

export const autoformatKey = new PluginKey("docsAutoformat");

/** One UTF-16 unit per inline leaf keeps text offsets equal to document offsets. */
const LEAF = "￼";
const PROTECTED_MARKS = new Set(["code", "suggestionDelete"]);

function protectedText(node: Node) {
  return node.marks.some((mark) => PROTECTED_MARKS.has(mark.type.name));
}

function replacementFor(textBefore: string, typed: string): AutoformatReplacement | null {
  try {
    return autoformatInput(textBefore, typed, { inCode: false });
  } catch {
    // Lone surrogates near the caret: leave the keystroke to the default handler.
    return null;
  }
}

/**
 * Typographic replacements while typing (DOC-L6). The keystroke is applied as
 * typed, then replaced in a second transaction that starts its own undo item,
 * so one undo restores exactly what was typed.
 */
export function handleAutoformatInput(view: EditorView, from: number, to: number, text: string) {
  if (view.composing || Array.from(text).length !== 1) return false;
  const { state } = view;
  const $from = state.doc.resolve(from);
  const block = $from.parent;
  if (!block.isTextblock || block.type.spec.code || !$from.sameParent(state.doc.resolve(to)))
    return false;
  if ((state.storedMarks ?? $from.marks()).some((mark) => mark.type.name === "code")) return false;
  const textBefore = block.textBetween(0, $from.parentOffset, undefined, LEAF);
  const edit = replacementFor(textBefore, text);
  if (!edit) return false;
  // Three hyphens at the start of a block are the horizontal rule shortcut.
  if (edit.rule === "em-dash" && edit.from === 0) return false;
  const start = $from.start();
  let blocked = false;
  state.doc.nodesBetween(start + edit.from, from, (node) => {
    if (node.isInline && protectedText(node)) blocked = true;
  });
  if (blocked) return false;
  view.dispatch(state.tr.insertText(text, from, to).scrollIntoView());
  const typedEnd = from + text.length;
  const typed = view.state.doc.textBetween(start + edit.from, typedEnd, undefined, LEAF);
  // Another plugin (suggestion mode) may have rewritten the keystroke.
  if (typed !== edit.original) return true;
  yUndoPluginKey.getState(view.state)?.undoManager.stopCapturing();
  view.dispatch(
    view.state.tr
      .insertText(edit.insert, start + edit.from, typedEnd)
      .setMeta(autoformatKey, edit.rule),
  );
  return true;
}

export const Autoformat = Extension.create({
  name: "docsAutoformat",
  addProseMirrorPlugins: () => [
    new Plugin({ key: autoformatKey, props: { handleTextInput: handleAutoformatInput } }),
  ],
});
