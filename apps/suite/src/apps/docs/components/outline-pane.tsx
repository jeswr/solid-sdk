// AUTHORED-BY Codex
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { documentHeadings, goToHeading } from "../editor/headings";
import { useDocumentChanges } from "../hooks/use-editor-changes";
export function OutlinePane({
  editor,
  close,
  picked,
}: {
  editor: Editor | null;
  close?: () => void;
  /** Called after a heading is chosen, so a pane that covers the page can step aside. */
  picked?: () => void;
}) {
  const revision = useDocumentChanges(editor, 250);
  const [active, setActive] = useState(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision re-reads the changed document
  const headings = useMemo(
    () => (editor ? documentHeadings(editor.state.doc) : []),
    [editor, revision],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision re-reads heading elements
  useEffect(() => {
    if (!editor) return;
    const elements = [...editor.view.dom.querySelectorAll("h1,h2,h3")];
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries.find((entry) => entry.isIntersecting);
        if (first) setActive(elements.indexOf(first.target));
      },
      { root: editor.view.dom.closest("#main-content"), rootMargin: "-10% 0px -60% 0px" },
    );
    elements.forEach((element) => {
      observer.observe(element);
    });
    return () => observer.disconnect();
  }, [editor, revision]);
  return (
    <div className="docs-outline">
      <div className="docs-outline-heading">
        <h2>Outline</h2>
        {close && (
          <IconButton variant="ghost" label="Hide outline" onClick={close}>
            <X aria-hidden="true" size={16} />
          </IconButton>
        )}
      </div>
      <nav aria-label="Document outline">
        {headings.length ? (
          headings.map(({ text, level, index }) => (
            <Button
              key={index}
              variant="ghost"
              style={{ paddingInlineStart: 12 + (level - 1) * 12 }}
              aria-current={active === index ? "location" : undefined}
              onClick={() => {
                if (editor) goToHeading(editor, index);
                picked?.();
              }}
            >
              {text}
            </Button>
          ))
        ) : (
          <p>Headings you add to the document appear here.</p>
        )}
      </nav>
    </div>
  );
}
