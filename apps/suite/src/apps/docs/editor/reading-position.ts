// AUTHORED-BY GPT-6.3 Astra
import type { Editor, EditorEvents } from "@tiptap/react";
import { coveredBelow } from "./bar-cover";
import { activeNoteRange } from "./find-notes";
import { findKey } from "./find-plugin";

export function readingArea(main: Element) {
  const bounds = main.getBoundingClientRect();
  let top = bounds.top;
  for (const control of main.querySelectorAll(".docs-menubar, .docs-toolbar, .docs-find-bar")) {
    if (getComputedStyle(control).position !== "fixed")
      top = Math.max(top, control.getBoundingClientRect().bottom);
  }
  return { top, bottom: bounds.bottom - coveredBelow() };
}

/** The line being read, written or searched for. A caret scrolled out of sight
 * has no say in which page or heading is shown. */
function readingPosition(editor: Editor, main: Element) {
  const { top, bottom } = readingArea(main);
  if (bottom <= top) return;
  const { view, state } = editor;
  const selected = () => {
    const focused = document.activeElement;
    if (focused?.closest(".docs-find-bar")) {
      const text = view.dom.querySelector(".docs-find-active");
      return text?.getClientRects()[0] ?? activeNoteRange()?.getClientRects()[0];
    }
    if (focused?.closest(".docs-footnote-text")) {
      const selection = getSelection();
      if (selection?.rangeCount) return selection.getRangeAt(0).getBoundingClientRect();
    }
    return view.coordsAtPos(state.selection.head);
  };
  const bounds = selected();
  const line = bounds && (bounds.top + bounds.bottom) / 2;
  const visible = line !== undefined && line >= top && line <= bottom;
  return {
    heading: visible ? line : top + Math.min(40, (bottom - top) / 5),
    page: visible ? line : (top + bottom) / 2,
  };
}

/** Coalesce layout and selection events into one measurement per frame.
 * Computing all heading page numbers is only necessary after a reflow. */
export function observeReadingPosition(
  editor: Editor,
  read: (position: ReturnType<typeof readingPosition>, layout: boolean) => void,
) {
  const text = editor.view.dom;
  const main = text.closest("#main-content");
  let frame = 0;
  let layout = true;
  const look = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      read(main ? readingPosition(editor, main) : undefined, layout);
      layout = false;
    });
  };
  const resize = () => {
    layout = true;
    look();
  };
  const changed = ({ transaction }: EditorEvents["transaction"]) => {
    // As the writer types, let the debounced heading scan and ResizeObserver
    // do this work. A deliberate move or search needs an immediate reading.
    if (!transaction.docChanged && (transaction.selectionSet || transaction.getMeta(findKey)))
      look();
  };
  const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
  observer?.observe(text.closest(".docs-page-flow") ?? text);
  const scale = text.closest(".docs-page-scale");
  if (scale) observer?.observe(scale);
  if (main) editor.on("transaction", changed);
  main?.addEventListener("scroll", look, { passive: true });
  window.addEventListener("resize", resize);
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", resize);
  viewport?.addEventListener("scroll", look);
  look();
  return () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    if (main) editor.off("transaction", changed);
    main?.removeEventListener("scroll", look);
    window.removeEventListener("resize", resize);
    viewport?.removeEventListener("resize", resize);
    viewport?.removeEventListener("scroll", look);
  };
}
