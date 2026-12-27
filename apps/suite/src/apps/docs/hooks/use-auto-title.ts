// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor, EditorEvents } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { useCallback, useEffect, useRef } from "react";
import type { DocumentPersistence } from "../editor/persistence";
import { wordsOf } from "../lib/editor/footnote-signs";
import { deriveTitle } from "../lib/editor/logic";

/** The title the first line with words in it gives, and whether that line is finished. */
export function firstLine(editor: Editor): { title: string; finished: boolean } {
  let lines = 0;
  let title = deriveTitle({ type: "doc", content: [] });
  editor.state.doc.descendants((node) => {
    if (node.type.name === "table") return false;
    if (node.isTextblock && wordsOf(node).trim()) {
      if (!lines) title = deriveTitle({ type: "doc", content: [node.toJSON()] });
      lines++;
    }
    return lines < 2 && !node.isTextblock;
  });
  return { title, finished: lines > 1 };
}

/**
 * A new document takes its title from its first line. It is saved from the first letter typed,
 * which used to leave documents called "S": the title now follows the line until the line is
 * finished or the person gives the document a name of their own.
 *
 * Call the returned function with what the person types as the title: it is never replaced.
 */
export function useAutoTitle(
  runtime: DocumentPersistence,
  editor: Editor | null,
): (title: string) => void {
  const named = useRef(false);
  useEffect(() => {
    if (!editor || runtime.stored || runtime.title) return;
    let followed: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      followed = undefined;
      clearTimeout(timer);
      editor.off("update", update);
      editor.off("blur", follow);
    };
    const follow = () => {
      clearTimeout(timer);
      if (followed === undefined || named.current) return;
      if (runtime.readOnly || runtime.title !== followed) return stop();
      const { title } = firstLine(editor);
      if (title === followed) return;
      followed = title;
      runtime.stageTitle(title);
    };
    function update({ transaction }: EditorEvents["update"]) {
      if (!editor || named.current) return;
      // A shared first line belongs to both writers. Its edits must not
      // start a rename in this tab, including on blur or when leaving.
      const sync = transaction.getMeta(ySyncPluginKey);
      if (
        sync?.isChangeOrigin &&
        !sync.isUndoRedoOperation &&
        !transaction.before.eq(transaction.doc)
      )
        return stop();
      // The first save names the document; whatever it chose is what we carry on from.
      followed ??= runtime.title || undefined;
      if (firstLine(editor).finished) {
        // Enter ends the line: take its last letters, then leave the title alone.
        follow();
        stop();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(follow, 400);
    }
    editor.on("update", update);
    editor.on("blur", follow);
    return () => {
      if (!editor.isDestroyed) follow();
      stop();
    };
  }, [runtime, editor]);
  return useCallback((title) => {
    named.current = !!title.trim();
  }, []);
}
