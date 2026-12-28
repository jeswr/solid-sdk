// AUTHORED-BY Claude Opus 5.6
"use client";
import { PopoverAnchor } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useRef } from "react";

/** Room for a standard popover, including the distance below the selection. */
const FORM_HEIGHT = 380;

/**
 * How much of the selection to sit below. A tall picture can leave no room under it or over it; the
 * form then covers its lower part, so that its buttons stay on the screen.
 */
export function anchorHeight(
  top: number,
  bottom: number,
  windowHeight: number,
  formHeight = FORM_HEIGHT,
): number {
  const fits = windowHeight - bottom >= formHeight || top >= formHeight;
  const room = windowHeight - formHeight - top;
  return Math.max(1, fits || room < 1 ? bottom - top : Math.min(bottom - top, room));
}

/** Places a popover next to the selected text instead of at a fixed spot on the screen. */
export function SelectionAnchor({
  editor,
  range,
  formHeight,
}: {
  editor: Editor;
  formHeight?: number | undefined;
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
          anchorHeight(start.top, end.bottom, window.innerHeight, formHeight),
        );
      } catch {
        // A document with no layout yet still gets its popover, near the top of the window.
        return new DOMRect(window.innerWidth / 2, 100, 1, 1);
      }
    },
  });
  return <PopoverAnchor virtualRef={anchor} />;
}
