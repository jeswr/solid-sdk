// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { pagesShown } from "../lib/editor/sheets";

/** Which page is on the screen, and how many there are. */
export function PageCount({ editor }: { editor: Editor }) {
  const [shown, setShown] = useState("");
  useEffect(() => {
    const text = editor.view.dom;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pages = pagesShown(text);
        setShown(pages ? `Page ${pages.page} of ${pages.total}` : "");
      });
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(look);
    observer?.observe(text.closest(".docs-page-flow") ?? text);
    // Zoom resizes the frame around the transformed text without reflowing it.
    const scale = text.closest(".docs-page-scale");
    if (scale) observer?.observe(scale);
    addEventListener("resize", look);
    // The part of the app that scrolls is outside the editor, and scrolling doesn't bubble.
    addEventListener("scroll", look, { capture: true, passive: true });
    look();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      removeEventListener("resize", look);
      removeEventListener("scroll", look, { capture: true });
    };
  }, [editor]);
  return shown ? (
    <div className="docs-page-count">
      <span>{shown}</span>
    </div>
  ) : null;
}
