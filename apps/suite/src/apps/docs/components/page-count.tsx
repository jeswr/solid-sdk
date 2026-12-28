// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { coveredBelow } from "../editor/bar-cover";
import { pagesShown } from "../lib/editor/sheets";

/** Which page is on the screen, and how many there are. */
export function PageCount({ editor }: { editor: Editor }) {
  const [shown, setShown] = useState("");
  const [cover, setCover] = useState(0);
  useEffect(() => {
    const text = editor.view.dom;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pages = pagesShown(text);
        if (pages) setCover(coveredBelow());
        setShown(pages ? `Page ${pages.page} of ${pages.total}` : "");
      });
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(look);
    observer?.observe(text.closest(".docs-page-flow") ?? text);
    // Zoom resizes the frame around the transformed text without reflowing it.
    const scale = text.closest(".docs-page-scale");
    if (scale) observer?.observe(scale);
    addEventListener("resize", look);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", look);
    viewport?.addEventListener("scroll", look);
    // The part of the app that scrolls is outside the editor, and scrolling doesn't bubble.
    addEventListener("scroll", look, { capture: true, passive: true });
    look();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      removeEventListener("resize", look);
      viewport?.removeEventListener("resize", look);
      viewport?.removeEventListener("scroll", look);
      removeEventListener("scroll", look, { capture: true });
    };
  }, [editor]);
  return shown ? (
    <div className="docs-page-count" style={{ bottom: cover + 12 }}>
      <span>{shown}</span>
    </div>
  ) : null;
}
