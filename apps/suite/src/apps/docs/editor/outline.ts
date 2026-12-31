// AUTHORED-BY GPT-6.3 Astra
import type { Editor } from "@tiptap/react";
import { focusDocument } from "./focus";
import type { DocumentHeading } from "./headings";
import { readingArea } from "./reading-position";

export interface OutlineRow extends DocumentHeading {
  parent: number | undefined;
  children: OutlineRow[];
}

/** Nest by level, including documents that start at level two or skip a level. */
export function outlineRows(headings: readonly DocumentHeading[], filter: string) {
  const roots: OutlineRow[] = [];
  const ancestors: OutlineRow[] = [];
  for (const heading of headings) {
    if (filter && !heading.text.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) continue;
    while (ancestors.length && (ancestors.at(-1) as OutlineRow).level >= heading.level)
      ancestors.pop();
    // Search all sections, including those which are currently folded.
    const parent = filter ? undefined : ancestors.at(-1);
    const row: OutlineRow = { ...heading, parent: parent?.index, children: [] };
    (parent?.children ?? roots).push(row);
    ancestors.push(row);
  }
  return roots;
}

/** Find the last heading above a line. Keep the cost of a scroll logarithmic. */
export function headingAt(places: readonly Element[], line: number) {
  let start = 0;
  let end = places.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if ((places[middle] as Element).getBoundingClientRect().top <= line) start = middle + 1;
    else end = middle;
  }
  return start - 1;
}

/** A paragraph can itself cross a page. Find its first line on this sheet,
 * even in a right-to-left paragraph or in the middle of a table. */
function firstPosition(editor: Editor, sheet: DOMRect) {
  const { view, state } = editor;
  for (const element of view.dom.querySelectorAll("p,h1,h2,h3,pre")) {
    if (element.closest(".docs-contents")) continue;
    const box = element.getBoundingClientRect();
    if (box.bottom <= sheet.top || box.top >= sheet.bottom) continue;
    let from = view.posAtDOM(element, 0);
    const start = state.doc.resolve(from);
    if (!start.parent.isTextblock) continue;
    let end = start.end();
    while (from < end) {
      const middle = (from + end) >>> 1;
      if (view.coordsAtPos(middle).bottom <= sheet.top) from = middle + 1;
      else end = middle;
    }
    const caret = view.coordsAtPos(from);
    if (caret.bottom > sheet.top && caret.top < sheet.bottom) return from;
  }
  return undefined;
}

export function goToPage(editor: Editor, page: number) {
  const text = editor.view.dom;
  const main = text.closest<HTMLElement>("#main-content");
  const sheet = text.closest(".docs-page-scale")?.querySelectorAll(".docs-sheet")[page - 1];
  if (!main || !sheet) return;
  main.scrollTop += sheet.getBoundingClientRect().top - readingArea(main).top - 8;
  const position = firstPosition(editor, sheet.getBoundingClientRect());
  if (position === undefined) {
    // A sheet can contain just a picture or notes. Leave focus on the page,
    // so typing cannot change the text at the old caret.
    main.focus({ preventScroll: true });
    return;
  }
  editor.commands.setTextSelection(position);
  focusDocument(editor, { scrollIntoView: false });
}
