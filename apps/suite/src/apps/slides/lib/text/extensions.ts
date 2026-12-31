// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** The editor's schema: exactly what a slide can show, nothing more. */
import { inkOnHighlight, isColour, renderSlideMarkdown } from "@jeswr/solid-slides";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import {
  DOMSerializer,
  Fragment,
  type NodeType,
  Slice,
  type Node as TextDocument,
} from "@tiptap/pm/model";
import { type EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { handlePaste as pasteCells, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { type Extensions, Mark, mergeAttributes, Node } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { cellTable, tabularText } from "../sheet-table";
import { isSlideLink, shownTable } from "./markdown";

/** Copy and paste can carry a Slides colour, never an arbitrary style or class. */
function colourMark(name: "highlight" | "textColour") {
  const background = name === "highlight";
  const tag = background ? "mark" : "span";
  return Mark.create({
    name,
    // Explicit ink sits inside the automatic ink that makes a highlight readable.
    priority: background ? 120 : 110,
    addAttributes: () => ({ colour: { default: null, rendered: false } }),
    parseHTML: () => [
      {
        tag: `${tag}[data-sld-colour]`,
        getAttrs: (element) => {
          const colour = element.dataset.sldColour;
          return isColour(colour) ? { colour } : false;
        },
      },
    ],
    renderHTML: ({ mark }) => {
      const colour = mark.attrs.colour;
      if (typeof colour !== "string" || !isColour(colour)) return ["span", 0];
      return [
        tag,
        {
          "data-sld-colour": colour,
          style: background
            ? `background-color:${colour};color:${inkOnHighlight(colour)}`
            : `color:${colour}`,
        },
        0,
      ];
    },
  });
}

/** A block Slides keeps as it was written: shown as on the slide, moved or deleted as one. */
export const Verbatim = Node.create({
  name: "verbatim",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ source: { default: "", rendered: false } }),
  // Never read from pasted HTML: this is only made by reading a deck.
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-sld-verbatim": "" }),
  ],
  addNodeView:
    () =>
    ({ node }) => {
      const dom = document.createElement("div");
      dom.dataset.sldVerbatim = "";
      dom.contentEditable = "false";
      const source = node.attrs.source as string;
      const table = shownTable(source);
      if (table) {
        const { schema } = node.type;
        dom.append(DOMSerializer.fromSchema(schema).serializeNode(schema.nodeFromJSON(table)));
        return { dom };
      }
      // The model's helper sanitises with a strict allowlist: no images, arbitrary styles or scripts.
      dom.innerHTML = renderSlideMarkdown(source);
      if (!dom.textContent?.trim()) dom.textContent = source;
      return { dom };
    },
});

/** The most rows or columns a pasted cell may cover: the table is laid out before it is tidied. */
const WIDEST_SPAN = 50;
const span = (name: string) => ({
  default: 1,
  parseHTML: (element: HTMLElement) =>
    Math.min(WIDEST_SPAN, Math.max(1, Math.floor(Number(element.getAttribute(name))) || 1)),
});
// Markdown gives a cell lines of text and nothing else.
const cells = {
  content: "paragraph+",
  addAttributes(this: { parent?: (() => object) | undefined }) {
    return { ...this.parent?.(), colspan: span("colspan"), rowspan: span("rowspan") };
  },
};
/**
 * Pasted cells may hold lists, headings or tables of their own, which would fall out of the table
 * and take the cells after them along. Each becomes lines of text, a list's with bullets.
 */
export function linesInCells(html: string): string {
  if (!/<t[dh][\s>]/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, "text/html");
  const blocks = "p,li,h1,h2,h3,h4,h5,h6,pre,div";
  const outer = [...page.querySelectorAll("td,th")].filter(
    (cell) => !(cell.parentElement as Element).closest("td,th"),
  );
  // A table within a cell is being flattened to text. Keep that paste's
  // outer columns independent, as they were before joins were supported.
  if (outer.some((cell) => cell.querySelector("table"))) {
    for (const cell of outer) {
      const columns = Number(span("colspan").parseHTML(cell as HTMLElement));
      cell.removeAttribute("colspan");
      for (let col = 1; col < columns; col++) cell.after(page.createElement(cell.localName));
    }
  }
  // From the inside out, so that a block is only made a line once it holds no other.
  for (const cell of outer)
    for (const element of [...cell.querySelectorAll("*")].reverse()) {
      if (element.localName === "li") {
        // Docs and Word put an item's words in a paragraph of their own.
        const { firstChild: first } = element;
        (first?.nodeName === "P" ? (first as Element) : element).prepend("\u2022 ");
      }
      if (element.matches(`${blocks},td,th`) && !element.querySelector("p")) {
        const line = page.createElement("p");
        line.append(...element.childNodes);
        element.replaceWith(line);
      } else if (element.matches(`${blocks},ul,ol,blockquote,table,thead,tbody,tfoot,tr,td,th`))
        element.replaceWith(...element.childNodes);
    }
  return page.body.innerHTML;
}
/** The same for a list or heading pasted into a cell that is already there. */
function linesForCell(slice: Slice, view: EditorView): Slice {
  if (view.state.selection.$from.node(1)?.type.name !== "table") return slice;
  const { schema } = view.state;
  const lines: TextDocument[] = [];
  let cells = false;
  slice.content.descendants((node, _, parent) => {
    if (node.type.name === "table" || node.type.spec.tableRole) cells = true;
    if (cells || !node.isTextblock) return !cells;
    const bullet = parent?.type.name === "listItem" && parent.firstChild === node;
    lines.push(
      (schema.nodes.paragraph as NodeType).create(
        null,
        bullet ? node.content.addToStart(schema.text("\u2022 ")) : node.content,
      ),
    );
    return false;
  });
  // Whole cells are put in place by the table itself.
  return cells || !lines.length ? slice : new Slice(Fragment.from(lines), 1, 1);
}
/** Puts the cursor on an empty line before the first block or after the last. */
function lineBeside(view: EditorView, end: boolean): true {
  const { doc, schema, tr } = view.state;
  const at = end ? doc.content.size : 0;
  tr.insert(at, (schema.nodes.paragraph as NodeType).create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
}
/**
 * Markdown makes a table's first row its heading and aligns whole columns, so the editor does too
 * as soon as rows and columns come or go: what is typed looks as it will on the slide.
 */
function tidyTables(state: EditorState): Transaction | undefined {
  const { doc, schema, tr } = state;
  doc.forEach((table, offset) => {
    if (table.type.name !== "table") return;
    const map = TableMap.get(table);
    const cells = [...new Set(map.map)].map((at) => {
      const cell = table.nodeAt(at) as TextDocument;
      return { at: offset + 1 + at, cell, ...map.findCell(at) };
    });
    for (const { at, cell, top, left } of cells) {
      const type = schema.nodes[top ? "tableCell" : "tableHeader"] as NodeType;
      const side = cells.find((other) => other.left === left && other.cell.attrs.align)?.cell.attrs
        .align;
      const align = side === "center" || side === "right" ? side : null;
      if (cell.type !== type || cell.attrs.align !== align)
        tr.setNodeMarkup(at, type, { ...cell.attrs, align });
    }
  });
  return tr.docChanged ? tr : undefined;
}
/** A table that opens or ends the text would otherwise leave no way to write beside it. */
const beside = () =>
  new Plugin({
    appendTransaction: (changes, _, state) =>
      changes.some(({ docChanged }) => docChanged) ? tidyTables(state) : undefined,
    props: {
      transformPastedHTML: linesInCells,
      transformPasted: linesForCell,
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!data || view.state.selection.$from.parent.type.spec.code || data.getData("text/html"))
          return false;
        const rows = tabularText(data.getData("text/plain"));
        if (!rows) return false;
        const table = view.state.schema.nodeFromJSON(cellTable(rows));
        if (!pasteCells(view, event, new Slice(Fragment.from(table), 0, 0)))
          view.dispatch(view.state.tr.replaceSelectionWith(table).scrollIntoView());
        return true;
      },
      handleKeyDown(view, event) {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
        const { doc, selection } = view.state;
        const { $head } = selection;
        const end = event.key === "ArrowDown";
        const edge = end ? doc.childCount - 1 : 0;
        const table = $head.depth ? $head.node(1) : undefined;
        if (!selection.empty || table?.type.name !== "table" || $head.index(0) !== edge)
          return false;
        if ($head.index(1) !== (end ? table.childCount - 1 : 0)) return false;
        return view.endOfTextblock(end ? "down" : "up") && lineBeside(view, end);
      },
      handleClick(view, _, event) {
        const last = view.dom.lastElementChild;
        if (view.state.doc.lastChild?.type.name !== "table" || !last) return false;
        return event.clientY > last.getBoundingClientRect().bottom && lineBeside(view, true);
      },
    },
  });
const SlideTable = Table.extend({
  // Outside the "block" group, so that lists, quotes and cells can't hold one.
  group: "table",
  addProseMirrorPlugins() {
    return [beside(), ...(this.parent as () => Plugin[])()];
  },
});

export function slideTextExtensions() {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      // The deck's own history covers typing and structural edits in one timeline.
      undoRedo: false,
      underline: false,
      trailingNode: false,
      dropcursor: false,
      gapcursor: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
        isAllowedUri: (url) => isSlideLink(url),
        HTMLAttributes: { rel: "noopener noreferrer", target: null },
      },
      // Markdown can mark code as bold or a link, so it doesn't push out other marks.
      code: {},
    }).extend({
      addExtensions() {
        const extensions = this.parent?.() as Extensions;
        return extensions.map((extension) =>
          extension.name === "code"
            ? extension.extend({ excludes: "" })
            : extension.name === "doc"
              ? extension.extend({ content: "(block | table)+" })
              : extension,
        );
      },
    }),
    colourMark("highlight"),
    colourMark("textColour"),
    SlideTable,
    TableRow,
    TableHeader.extend(cells),
    TableCell.extend(cells),
    Verbatim,
  ];
}
