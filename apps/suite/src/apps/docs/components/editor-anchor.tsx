// AUTHORED-BY Claude Opus 5.6
"use client";
import { PopoverAnchor } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useRef } from "react";

/** Places a popover next to the selected text instead of at a fixed spot on the screen. */
export function SelectionAnchor({
  editor,
  range,
}: {
  editor: Editor;
  /** The text to sit beside, when it is not the selection. */
  range?: { from: number; to: number } | undefined;
}) {
  const anchor = useRef({
    getBoundingClientRect(): DOMRect {
      try {
        const { from, to } = range ?? editor.state.selection;
        const size = editor.state.doc.content.size;
        const start = editor.view.coordsAtPos(Math.min(from, size));
        const end = editor.view.coordsAtPos(Math.min(to, size), -1);
        const left = start.top === end.top ? start.left : Math.min(start.left, end.left);
        return new DOMRect(
          left,
          start.top,
          Math.max(1, end.right - left),
          Math.max(1, end.bottom - start.top),
        );
      } catch {
        // A document with no layout yet still gets its popover, near the top of the window.
        return new DOMRect(window.innerWidth / 2, 100, 1, 1);
      }
    },
  });
  return <PopoverAnchor virtualRef={anchor} />;
}
