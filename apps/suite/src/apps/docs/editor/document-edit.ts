// AUTHORED-BY GPT-6.3 Astra
import type { Editor, JSONContent } from "@tiptap/react";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import type { Doc } from "yjs";
import { footnotesOf, withFootnotes, writeFootnotes } from "../lib/editor/footnotes";
import { type PageSetup, pageMap, readPageSetup, writePageSetup } from "../lib/editor/page-setup";
import { suggestionAction } from "../lib/editor/suggestions";
import type { DocumentPersistence } from "./persistence";

/** One collaborative edit and one undo step, even when a change spans several shared types. */
export function documentEdit<T>(doc: Doc, editor: Editor | null | undefined, change: () => T): T {
  const history = editor && yUndoPluginKey.getState(editor.state)?.undoManager;
  history?.addToScope(pageMap(doc));
  history?.stopCapturing();
  try {
    return doc.transact(change, ySyncPluginKey);
  } finally {
    history?.stopCapturing();
  }
}

/** Remember what the person chose to replace before reading a file or saving a version. */
export function prepareReplacement(runtime: DocumentPersistence, editor: Editor) {
  const doc = runtime.doc;
  const body = editor.state.doc;
  const beside = () =>
    JSON.stringify([
      runtime.blankPaper ?? readPageSetup(doc),
      footnotesOf(withFootnotes(body.toJSON(), doc)),
    ]);
  const previous = beside();
  return (content: JSONContent, page?: PageSetup) => {
    if (editor.isDestroyed || runtime.session.active?.() === false || runtime.readOnly)
      throw new Error("Reopen this document with edit access to replace its contents.");
    if (doc !== runtime.doc || !body.eq(editor.state.doc) || beside() !== previous)
      throw new Error("The document changed. Check the latest changes and try again.");
    // Validate the incoming body before writing anything beside it.
    editor.schema.nodeFromJSON(content).check();
    documentEdit(doc, editor, () => {
      if (page) writePageSetup(doc, page);
      writeFootnotes(doc, footnotesOf(content));
      editor
        .chain()
        .setMeta(suggestionAction, true)
        .setMeta("suiteChipImport", true)
        .setContent(content)
        .run();
    });
  };
}
