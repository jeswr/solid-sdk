// AUTHORED-BY Claude Opus 5.6
import { Slice } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { importMarkdown } from "../lib/convert/markdown";
import { footnotesOf } from "../lib/editor/footnotes";
import { looksLikeMarkdown } from "../lib/editor/markdown-paste";
import { bringFootnotes, type FootnoteStorage, footnoteKey } from "./footnotes";

/**
 * Plain text that is written as Markdown (from a code editor, a chat or a README) keeps its
 * headings, lists and tables. Paste without formatting still pastes the characters as they are.
 */
export function pasteMarkdown(text: string, plain: boolean, view: EditorView): Slice | null {
  if (plain || !looksLikeMarkdown(text)) return null;
  if (view.state.selection.$from.parent.type.spec.code) return null;
  try {
    const storage = footnoteKey.get(view.state)?.spec.storage as FootnoteStorage | undefined;
    const { json } = importMarkdown(text, "", storage?.document ? "editable" : "text");
    const document = view.state.schema.nodeFromJSON(json);
    document.check();
    bringFootnotes(view, footnotesOf(json));
    return Slice.maxOpen(document.content);
  } catch {
    return null;
  }
}
