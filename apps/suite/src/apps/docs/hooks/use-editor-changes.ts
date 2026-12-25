// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";

const MARKS = [
  "bold",
  "italic",
  "underline",
  "strike",
  "highlight",
  "link",
  "code",
  "subscript",
  "superscript",
];
const NODES = [
  "heading",
  "blockquote",
  "codeBlock",
  "bulletList",
  "orderedList",
  "taskList",
  "table",
  "image",
];

/**
 * Everything the menus and toolbar show about the selection, as one comparable string.
 * Typing a letter leaves it alone, so the controls need no new render for each key.
 */
export function formattingState(editor: Editor): string {
  if (editor.isDestroyed) return "";
  return JSON.stringify([
    editor.isEditable,
    editor.state.selection.empty,
    [...MARKS, ...NODES].filter((name) => editor.isActive(name)),
    editor.getAttributes("heading").level,
    editor.getAttributes("textStyle"),
    editor.getAttributes("link").href,
    // Selecting more cells, or a merged one, changes what the table menu offers.
    editor.isActive("table") && [editor.can().mergeCells(), editor.can().splitCell()],
  ]);
}

/** Render again when the document changes, `delay` ms after the last change. */
export function useDocumentChanges(editor: Editor | null, delay = 0): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (!delay) {
        setRevision((value) => value + 1);
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => setRevision((value) => value + 1), delay);
    };
    editor.on("update", update);
    return () => {
      clearTimeout(timer);
      editor.off("update", update);
    };
  }, [editor, delay]);
  return revision;
}

/** Functions whose identity never changes and which always run their newest version. */
export function useStableHandlers<T extends object>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(latest.current).map((name) => [
          name,
          (...args: unknown[]) =>
            (latest.current as Record<string, (...args: unknown[]) => unknown>)[name]?.(...args),
        ]),
      ) as T,
    [],
  );
}
