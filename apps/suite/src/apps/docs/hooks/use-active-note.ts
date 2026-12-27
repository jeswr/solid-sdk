// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { formattingState } from "./use-editor-changes";

/**
 * The footnote that is being written, until the caret is in the text again: the menus and the
 * bar are about it, also while one of them has the focus.
 */
export function useActiveNote(editor: Editor | null, off: boolean) {
  const [note, setNote] = useState<Editor | null>(null);
  const [formatting, setFormatting] = useState("");
  useEffect(() => {
    if (!editor) return;
    const back = () => setNote(null);
    editor.on("focus", back);
    return () => {
      editor.off("focus", back);
    };
  }, [editor]);
  useEffect(() => {
    if (off) setNote(null);
  }, [off]);
  useEffect(() => {
    if (!note) return;
    const update = () => setFormatting(formattingState(note));
    const gone = () => setNote(null);
    update();
    note.on("transaction", update);
    note.on("destroy", gone);
    return () => {
      note.off("transaction", update);
      note.off("destroy", gone);
    };
  }, [note]);
  return { note, setNote, noteFormatting: note ? formatting : "" };
}
