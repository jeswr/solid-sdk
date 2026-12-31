// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useState } from "react";
import { documentHeadings } from "../editor/headings";
import { headingAt } from "../editor/outline";
import { observeReadingPosition } from "../editor/reading-position";
import { pageAt, pagesShown } from "../lib/editor/sheets";
import { useDocumentChanges } from "./use-editor-changes";

/** Keep the rows independent of scrolling. Page numbers follow the current
 * layout and never become part of a heading or a shared edit. */
export function useOutline(editor: Editor | null, pages: boolean) {
  const revision = useDocumentChanges(editor, 250);
  const [active, setActive] = useState(-1);
  const [numbers, setNumbers] = useState<{ total: number; byHeading: Map<number, number> }>({
    total: 0,
    byHeading: new Map(),
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision re-reads the changed document
  const headings = useMemo(
    () => (editor ? documentHeadings(editor.state.doc) : []),
    [editor, revision],
  );
  useEffect(() => {
    if (!editor) return;
    const text = editor.view.dom;
    const all = text.querySelectorAll("h1,h2,h3");
    const places = headings.flatMap(({ index }) => all[index] ?? []);
    return observeReadingPosition(editor, (position, layout) => {
      if (position) {
        const at = headingAt(places, position.heading);
        setActive(headings[at]?.index ?? -1);
      }
      if (layout && pages) {
        const byHeading = new Map<number, number>();
        for (const { index } of headings) {
          const page = pageAt(text, all[index]);
          if (page) byHeading.set(index, page);
        }
        setNumbers({ total: pagesShown(text)?.total ?? 0, byHeading });
      }
    });
  }, [editor, headings, pages]);
  return { headings, active, numbers: pages ? numbers : undefined };
}
