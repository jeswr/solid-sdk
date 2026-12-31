// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { coveredBelow } from "../editor/bar-cover";
import { observeReadingPosition } from "../editor/reading-position";
import { pagesShown } from "../lib/editor/sheets";

/** Which page is on the screen, and how many there are. */
export function PageCount({ editor }: { editor: Editor }) {
  const [shown, setShown] = useState("");
  const [cover, setCover] = useState(0);
  useEffect(
    () =>
      observeReadingPosition(editor, (position) => {
        const pages = pagesShown(editor.view.dom, position?.page);
        if (pages) setCover(coveredBelow());
        setShown(pages ? `Page ${pages.page} of ${pages.total}` : "");
      }),
    [editor],
  );
  return shown ? (
    <div className="docs-page-count" style={{ bottom: cover + 12 }}>
      <span>{shown}</span>
    </div>
  ) : null;
}
