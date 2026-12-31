// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * What a post may contain. Every node and mark here has a Markdown spelling, because Markdown is
 * what a page stores; anything else in a page is kept as a block of its own Markdown.
 */

import { linkPresentation, linkTitle } from "@jeswr/solid-publish";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Plugin, Selection, TextSelection } from "@tiptap/pm/state";
import { deleteTable } from "@tiptap/pm/tables";
import {
  type AnyExtension,
  Node as Block,
  type Editor,
  Extension,
  getSchema,
  type KeyboardShortcutCommand,
  mergeAttributes,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { isSafeContentLink } from "./links";

/** The address of a picture written out by the editor, or pasted from elsewhere. */
export const pictureSource = (image: Element) =>
  image.getAttribute("data-picture") ?? image.getAttribute("src") ?? "";
/**
 * A picture on a line of its own. `title` is its caption, and `beside` puts it next to the picture
 * before it: Markdown says so by having both in one paragraph. Written out as HTML it has no `src`:
 * the browser would ask for it without signing in, and a draft's picture answers nobody else.
 */
export const Picture = Block.create({
  name: "picture",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: {
      default: "",
      parseHTML: pictureSource,
      renderHTML: ({ src }) => ({ "data-picture": src }),
    },
    alt: { default: "" },
    title: { default: "" },
    beside: {
      default: false,
      parseHTML: (image) => image.hasAttribute("data-beside"),
      renderHTML: ({ beside }) => (beside ? { "data-beside": "" } : {}),
    },
  }),
  parseHTML: () => [
    {
      tag: "img",
      getAttrs: (image) => {
        const src = pictureSource(image);
        return src && isSafeContentLink(src) ? null : false;
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["img", mergeAttributes(HTMLAttributes)],
});

/** A pasted cell's paragraphs and lists as lines of one paragraph, so that nothing is lost. */
function oneParagraph(cell: Node): HTMLElement {
  const copy = cell.cloneNode(true) as HTMLElement;
  const { ownerDocument } = copy;
  for (const block of copy.querySelectorAll(
    "p,div,ul,ol,li,h1,h2,h3,h4,h5,h6,blockquote,pre,table,thead,tbody,tr,td,th",
  )) {
    block.before(ownerDocument.createElement("br"));
    block.replaceWith(...block.childNodes);
  }
  const words = ownerDocument.createElement("p");
  for (const node of [...copy.childNodes]) {
    if (node.nodeType === 3 && !node.textContent?.trim()) continue;
    // Never two new lines in a row, nor one before the first words.
    if (node.nodeName === "BR" && (words.lastChild?.nodeName ?? "BR") === "BR") continue;
    words.append(node);
  }
  const whole = ownerDocument.createElement("div");
  whole.append(words);
  return whole;
}
/** A pasted table with an empty cell for each place that a wide or tall cell covered. */
function oneByOne(pasted: Node): HTMLElement {
  const table = pasted.cloneNode(true) as HTMLTableElement;
  /** For each column, how many of the next rows a cell above reaches into. */
  const covered: number[] = [];
  for (const row of table.rows) {
    const part = [...(row.parentElement as HTMLElement).children];
    const below = part.length - part.indexOf(row);
    // A cell never reaches out of the head or the body it is in.
    if (below === part.length) covered.fill(0);
    const empty = () => table.ownerDocument.createElement("td");
    let column = 0;
    for (const cell of [...row.cells]) {
      for (; covered[column]; column++) {
        covered[column] = (covered[column] as number) - 1;
        cell.before(empty());
      }
      const wide = Math.min(cell.colSpan, MAX_COLUMNS);
      // A height of 0 means all the way down.
      const tall = Math.min(cell.rowSpan || below, below);
      for (let extra = 1; extra < wide; extra++) cell.after(empty());
      covered.splice(column, wide, ...Array(wide).fill(tall - 1));
      column += wide;
    }
    for (; column < covered.length; column++) {
      covered[column] = Math.max(0, (covered[column] as number) - 1);
      row.append(empty());
    }
  }
  return table;
}
const MAX_COLUMNS = 50;
const cellRule = (tag: string) => () => [{ tag, contentElement: oneParagraph }];
/** A cell holds one paragraph, and is never joined to another: Markdown can say no more. */
const alone = {
  content: "paragraph",
  addAttributes(this: { parent?: (() => object) | undefined }) {
    const single = { default: 1, parseHTML: () => 1, rendered: false };
    return {
      ...this.parent?.(),
      colspan: single,
      rowspan: single,
      colwidth: { default: null, parseHTML: () => null, rendered: false },
    };
  },
};
/** An author needs a way out of a table even when it fills a column.
 * A paragraph on either side belongs to the very same column. */
export function writeByTable(editor: Editor, above: boolean) {
  const {
    selection: { $from },
    schema,
    tr,
  } = editor.state;
  const depth = $from.node(1)?.type.name === "columns" ? 3 : 1;
  if ($from.node(depth)?.type.name !== "table") return false;
  const at = above ? $from.before(depth) : $from.after(depth);
  tr.insert(at, schema.node("paragraph"));
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
}

/** The first row of a table in Markdown is its headings, and no other row has any. */
const HeadingRow = Extension.create({
  name: "headingRow",
  addProseMirrorPlugins: () => [
    new Plugin({
      appendTransaction(transactions, _before, { doc, tr, schema }) {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        const { tableHeader, tableCell } = schema.nodes;
        doc.descendants((table, at) => {
          const name = table.type.name;
          if (name !== "table") return name === "columns" || name === "column";
          table.forEach((row, rowAt, index) => {
            row.forEach((cell, cellAt) => {
              const type = index === 0 ? tableHeader : tableCell;
              if (cell.type !== type) tr.setNodeMarkup(at + rowAt + cellAt + 2, type, cell.attrs);
            });
          });
          return false;
        });
        return tr.docChanged ? tr : null;
      },
    }),
  ],
  // A new line inside a cell, as Enter would otherwise do nothing there.
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => editor.isActive("table") && editor.commands.setHardBreak(),
      "Mod-Enter": ({ editor }) => writeByTable(editor, false),
      "Mod-Shift-Enter": ({ editor }) => writeByTable(editor, true),
    };
  },
});
/** Tables stand on their own, never inside a list or a quotation. */
const tables = [
  Table.extend({
    group: "",
    parseHTML: () => [{ tag: "table", contentElement: oneByOne }],
    addCommands() {
      return {
        ...this.parent?.(),
        deleteTable:
          () =>
          ({ state, dispatch }) => {
            const { $anchor } = state.selection;
            if ($anchor.node(1)?.type.name !== "columns" || $anchor.node(3)?.type.name !== "table")
              return deleteTable(state, dispatch);
            // A mapped selection can fall into the next column. Stay with
            // this one's next block, its previous block or its new empty line.
            if (dispatch) {
              const at = $anchor.before(3);
              const tr = state.tr.delete(at, $anchor.after(3));
              const last = $anchor.index(2) === $anchor.node(2).childCount - 1;
              const direction = last && $anchor.index(2) > 0 ? -1 : 1;
              tr.setSelection(Selection.near(tr.doc.resolve(at), direction));
              dispatch(tr.scrollIntoView());
            }
            return true;
          },
      };
    },
  }).configure({ resizable: false, renderWrapper: true }),
  TableRow,
  TableHeader.extend({ ...alone, parseHTML: cellRule("th") }),
  TableCell.extend({ ...alone, parseHTML: cellRule("td") }),
  HeadingRow,
];

/**
 * Deleting towards columns from the text beside them goes into them, and takes nothing: the caret
 * moves to the nearest words, or an empty line that was there goes.
 */
function stops(editor: Editor, way: 1 | -1): boolean {
  const { doc, selection, tr } = editor.state;
  const { $from } = selection;
  if ($from.depth !== 1) return false;
  const [at, edge] = way < 0 ? [$from.before(1), $from.start(1)] : [$from.after(1), $from.end(1)];
  const { nodeBefore, nodeAfter } = doc.resolve(at);
  if ($from.pos !== edge || (way < 0 ? nodeBefore : nodeAfter)?.type.name !== "columns")
    return false;
  const line = $from.parent.type.name === "paragraph" && !$from.parent.content.size;
  if (line) tr.delete($from.before(1), $from.after(1));
  tr.setSelection(Selection.near(tr.doc.resolve(line && way > 0 ? $from.before(1) : at), way));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}
/**
 * A browser reports a moved caret a moment later, so a key pressed straight after Home would be
 * judged by where the caret was. The page itself always knows.
 */
const caretFirst = new Plugin({
  props: {
    handleDOMEvents: {
      keydown(view, { key }) {
        const caret = view.dom.ownerDocument.getSelection();
        const { selection, doc, tr } = view.state;
        if ((key !== "Backspace" && key !== "Delete") || !(selection instanceof TextSelection))
          return false;
        if (!caret?.isCollapsed || !view.dom.contains(caret.focusNode)) return false;
        const at = doc.resolve(view.posAtDOM(caret.focusNode as Node, caret.focusOffset));
        if (at.parent.isTextblock && !(selection.empty && at.pos === selection.head))
          view.dispatch(tr.setSelection(TextSelection.create(doc, at.pos)));
        return false;
      },
    },
  },
});
/** The most columns that still leave room for words in each. */
export const MAX_SIDE_BY_SIDE = 3;
/**
 * Text, pictures and tables side by side. On a narrow screen the columns stack.
 */
const Columns = Block.create({
  name: "columns",
  content: `column{2,${MAX_SIDE_BY_SIDE}}`,
  selectable: false,
  isolating: true,
  parseHTML: () => [{ tag: "div[data-columns]" }],
  renderHTML: () => ["div", { "data-columns": "" }, 0],
  addProseMirrorPlugins: () => [caretFirst],
  addKeyboardShortcuts() {
    const keys: Record<"Backspace" | "Delete", KeyboardShortcutCommand> = {
      // Columns with nothing in them go the way they came. Otherwise the start and the end of a
      // column are as far as deleting goes: left to itself, a browser joins it to the next one.
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty) return false;
        const layout = $from.node(1);
        if (layout?.type.name !== "columns") return stops(editor, -1);
        let bare = !layout.textContent;
        layout.descendants((node) => {
          if (!["column", "paragraph"].includes(node.type.name)) bare = false;
        });
        if (bare) return editor.commands.deleteNode("columns");
        const plain = $from.parent.type.name === "paragraph" || $from.parent.content.size > 0;
        return plain && $from.pos === $from.start(2) + 1;
      },
      Delete: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty) return false;
        if ($from.node(1)?.type.name !== "columns") return stops(editor, 1);
        return $from.pos + $from.depth - 2 === $from.end(2);
      },
    };
    // Deleting a word or a line at a time stops there as well.
    return Object.fromEntries(
      Object.entries(keys).flatMap(([key, command]) =>
        ["", "Shift-", "Alt-", "Mod-"].map((held) => [held + key, command]),
      ),
    );
  },
});
const Column = Block.create({
  name: "column",
  content: "(block | table)+",
  selectable: false,
  isolating: true,
  parseHTML: () => [{ tag: "div[data-column]" }],
  renderHTML: () => ["div", { "data-column": "" }, 0],
});

/** Markdown the editor has no controls for (a checklist, HTML), kept word for word. */
export const SourceBlock = Block.create({
  name: "source",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  // Before the code block's own rule, which takes any <pre>.
  parseHTML: () => [
    { tag: "pre[data-markdown]", preserveWhitespace: "full" as const, priority: 60 },
  ],
  renderHTML: () => ["pre", { "data-markdown": "" }, 0],
});

const Kit = StarterKit.configure({
  underline: false,
  heading: { levels: [1, 2, 3, 4, 5, 6] },
  link: {
    openOnClick: false,
    defaultProtocol: "https",
    isAllowedUri: (url) => isSafeContentLink(url),
  },
}).extend({
  addExtensions() {
    return (this.parent as () => AnyExtension[])().map((extension) => {
      // Only what Markdown can say about a link; `rel` and `target` are the published page's job.
      if (extension.name === "link")
        return extension.extend({
          addAttributes: () => ({
            href: { default: null },
            title: {
              default: null,
              parseHTML: (node: HTMLElement) =>
                linkTitle(node.hasAttribute("data-button"), node.getAttribute("title") ?? ""),
              renderHTML: (attrs: Record<string, string>) => {
                const { button, title } = linkPresentation(attrs.title);
                return { ...(title ? { title } : {}), ...(button ? { "data-button": "" } : {}) };
              },
            },
          }),
        });
      if (extension.name === "doc")
        return extension.extend({ content: "(block | table | columns)+" });
      // `**`code`**` is bold code; by default the editor would refuse the pair.
      if (extension.name === "code") return extension.extend({ excludes: "" });
      if (extension.name === "orderedList")
        return extension.extend({
          addAttributes: () => ({
            start: {
              default: 1,
              parseHTML: (list: HTMLElement) => Number(list.getAttribute("start") ?? 1) || 1,
            },
          }),
        });
      return extension;
    });
  },
});

export const bodyExtensions = [Kit, Picture, SourceBlock, Columns, Column, ...tables];
export const bodySchema = getSchema(bodyExtensions);
