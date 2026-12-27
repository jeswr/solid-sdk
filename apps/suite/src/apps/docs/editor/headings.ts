// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { wordsOf } from "../lib/editor/footnote-signs";
import { focusDocument } from "./focus";

export interface DocumentHeading {
  text: string;
  level: number;
  /** Its place among all headings, empty ones included. */
  index: number;
}

/** The headings with something to show, in order. */
export function documentHeadings(doc: Node): DocumentHeading[] {
  const found: DocumentHeading[] = [];
  doc.descendants((node) => {
    if (node.type.name === "heading")
      found.push({
        text: wordsOf(node).trim(),
        level: Number(node.attrs.level),
        index: found.length,
      });
    return !node.isTextblock;
  });
  return found.filter((heading) => heading.text);
}

/** Show a heading and put the caret in it. */
export function goToHeading(editor: Editor, index: number) {
  const element = editor.view.dom.querySelectorAll("h1,h2,h3")[index];
  if (!element) return;
  element.scrollIntoView({ block: "center" });
  editor.commands.setTextSelection(editor.view.posAtDOM(element, 0));
  focusDocument(editor, { scrollIntoView: false });
}
