// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex

import { toast } from "@jeswr/suite-ui";
import { TextSelection } from "@tiptap/pm/state";
import type { ChainedCommands, Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Asterisk,
  AtSign,
  Bold,
  CheckSquare,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Link,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  SeparatorHorizontal,
  SquareCode,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  TableOfContents,
  Underline,
  Undo2,
  WholeWord,
} from "lucide-react";
import { pickItem } from "@/components/chip-editor";
import type { SlashItem } from "../lib/editor/logic";
import { insertPagePart } from "../lib/editor/page-parts";
import { insertFootnote } from "./footnotes";
import { clearFormatting } from "./formatting";
export interface EditorAction {
  label: string;
  icon: typeof Bold;
  keys: string;
  active?: boolean;
  opensControl?: boolean;
  run: () => void;
}
/**
 * Insert a 3 x 3 table whose header cells read "Column 1" to "Column 3", with the first label
 * selected so typing replaces it. An empty header cell is an accessibility error (axe
 * empty-table-header) that a reader may never fill in (sst-5afc). Returns false, and labels
 * nothing, when no table was inserted: an existing table around the selection keeps its
 * cells (review L6).
 */
export function insertLabelledTable(chain: ChainedCommands) {
  return chain
    .command(({ tr, commands }) => {
      const before = tr.steps.length;
      const existing: number[] = [];
      tr.doc.descendants((node, position) => {
        if (node.type.name === "table") existing.push(position);
      });
      if (!commands.insertTable({ rows: 3, cols: 3, withHeaderRow: true })) return false;
      const mapping = tr.mapping.slice(before);
      const kept = new Set(
        existing.flatMap((position) => {
          const mapped = mapping.mapResult(position, 1);
          return mapped.deleted ? [] : [mapped.pos];
        }),
      );
      const { $from } = tr.selection;
      for (let depth = $from.depth; depth > 0; depth--) {
        const table = $from.node(depth);
        if (table.type.name !== "table") continue;
        const start = $from.before(depth);
        // The nearest table is one that was already there: nothing was inserted.
        if (kept.has(start)) return false;
        const labels: [number, string][] = [];
        // table open, row open, then each cell: cell open and paragraph open precede its text.
        table.firstChild?.forEach((cell, offset, index) => {
          if (cell.type.name === "tableHeader" && cell.textContent === "")
            labels.push([start + 2 + offset + 2, `Column ${index + 1}`]);
        });
        // Last cell first, so earlier positions stay valid.
        for (const [position, label] of [...labels].reverse()) tr.insertText(label, position);
        const first = labels[0];
        if (first)
          tr.setSelection(TextSelection.create(tr.doc, first[0], first[0] + first[1].length));
        return true;
      }
      return false;
    })
    .run();
}
export function addFootnote(editor: Editor) {
  if (!insertFootnote(editor)) toast.info("Put the caret in some text to add a footnote.");
}
/** The commands that a footnote takes: basic formatting and links. */
const NOTE_COMMANDS = new Set([
  "Bold",
  "Italic",
  "Underline",
  "Strikethrough",
  "Highlight",
  "Link",
  "Subscript",
  "Superscript",
  "Inline code",
  "Find and replace",
  "Word count",
]);
/** The same actions on the note that is being written. Undo is the document's own. */
export function noteActions(
  note: Editor,
  editor: Editor,
  open: Parameters<typeof editorActions>[1],
): EditorAction[] {
  const run = (label: string, command: () => void) => (action: EditorAction) =>
    action.label === label ? { ...action, run: command } : action;
  return editorActions(note, open)
    .filter(
      ({ label }) =>
        ["Undo", "Redo", "Clear formatting"].includes(label) || NOTE_COMMANDS.has(label),
    )
    .map(run("Undo", () => editor.commands.undo()))
    .map(run("Redo", () => editor.commands.redo()))
    .map(run("Clear formatting", () => note.chain().focus().unsetAllMarks().run()));
}
export function runSlash(editor: Editor, item: SlashItem, image: () => void) {
  const c = editor.chain().focus();
  switch (item) {
    case "Heading 1":
      c.toggleHeading({ level: 1 }).run();
      break;
    case "Heading 2":
      c.toggleHeading({ level: 2 }).run();
      break;
    case "Heading 3":
      c.toggleHeading({ level: 3 }).run();
      break;
    case "Bulleted list":
      c.toggleBulletList().run();
      break;
    case "Numbered list":
      c.toggleOrderedList().run();
      break;
    case "Checklist":
      c.toggleTaskList().run();
      break;
    case "Quote":
      c.toggleBlockquote().run();
      break;
    case "Code block":
      c.toggleCodeBlock().run();
      break;
    case "Table":
      insertLabelledTable(c);
      break;
    case "Image":
      image();
      break;
    case "Link to an item":
      pickItem(editor);
      break;
    case "Footnote":
      addFootnote(editor);
      break;
    case "Horizontal rule":
      c.setHorizontalRule().run();
      break;
    case "Page break":
      insertPagePart(editor, "page-break");
      break;
    case "Table of contents":
      insertPagePart(editor, "contents");
      break;
    case "Date":
      c.insertContent(
        new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date()),
      ).run();
      break;
  }
}
export function editorActions(
  e: Editor,
  open: { link: () => void; image: () => void; find: () => void; count: () => void },
): EditorAction[] {
  const action = (
    label: string,
    icon: typeof Bold,
    keys: string,
    run: () => unknown,
    active?: boolean,
  ): EditorAction => ({
    label,
    icon,
    keys,
    run: () => {
      run();
    },
    ...(active !== undefined ? { active } : {}),
  });
  const control = (...args: Parameters<typeof action>): EditorAction => ({
    ...action(...args),
    opensControl: true,
  });
  return [
    action("Undo", Undo2, "Mod+Z", () => e.chain().focus().undo().run()),
    action("Redo", Redo2, "Mod+Shift+Z", () => e.chain().focus().redo().run()),
    action("Bold", Bold, "Mod+B", () => e.chain().focus().toggleBold().run(), e.isActive("bold")),
    action(
      "Italic",
      Italic,
      "Mod+I",
      () => e.chain().focus().toggleItalic().run(),
      e.isActive("italic"),
    ),
    action(
      "Underline",
      Underline,
      "Mod+U",
      () => e.chain().focus().toggleUnderline().run(),
      e.isActive("underline"),
    ),
    action(
      "Strikethrough",
      Strikethrough,
      "Mod+Shift+X",
      () => e.chain().focus().toggleStrike().run(),
      e.isActive("strike"),
    ),
    action(
      "Highlight",
      Highlighter,
      "Mod+Shift+H",
      () => e.chain().focus().toggleHighlight().run(),
      e.isActive("highlight"),
    ),
    control("Link", Link, "Mod+K", open.link, e.isActive("link")),
    control("Link to an item", AtSign, "@", () => pickItem(e)),
    control("Insert image", ImagePlus, "", open.image),
    action("Insert table", Table2, "", () => insertLabelledTable(e.chain().focus())),
    action(
      "Bulleted list",
      List,
      "Mod+Shift+8",
      () => e.chain().focus().toggleBulletList().run(),
      e.isActive("bulletList"),
    ),
    action(
      "Numbered list",
      ListOrdered,
      "Mod+Shift+7",
      () => e.chain().focus().toggleOrderedList().run(),
      e.isActive("orderedList"),
    ),
    action(
      "Checklist",
      CheckSquare,
      "Mod+Shift+9",
      () => e.chain().focus().toggleTaskList().run(),
      e.isActive("taskList"),
    ),
    action("Align left", AlignLeft, "Mod+Shift+L", () =>
      e.chain().focus().setTextAlign("left").run(),
    ),
    action("Align centre", AlignCenter, "Mod+Shift+E", () =>
      e.chain().focus().setTextAlign("center").run(),
    ),
    action("Align right", AlignRight, "Mod+Shift+R", () =>
      e.chain().focus().setTextAlign("right").run(),
    ),
    action("Justify", AlignJustify, "Mod+Shift+J", () =>
      e.chain().focus().setTextAlign("justify").run(),
    ),
    action("Clear formatting", RemoveFormatting, "Mod+\\", () => clearFormatting(e)),
    action(
      "Subscript",
      Subscript,
      "Mod+,",
      () => e.chain().focus().toggleSubscript().run(),
      e.isActive("subscript"),
    ),
    action(
      "Superscript",
      Superscript,
      "Mod+.",
      () => e.chain().focus().toggleSuperscript().run(),
      e.isActive("superscript"),
    ),
    action("Horizontal rule", Minus, "", () => e.chain().focus().setHorizontalRule().run()),
    action("Page break", SeparatorHorizontal, "Mod+Enter", () => insertPagePart(e, "page-break")),
    action("Table of contents", TableOfContents, "", () => insertPagePart(e, "contents")),
    action("Footnote", Asterisk, "Mod+Alt+F", () => addFootnote(e)),
    control("Find and replace", Search, "Mod+F", open.find),
    control("Word count", WholeWord, "Mod+Shift+C", open.count),
    action("Normal text", Pilcrow, "Mod+Alt+0", () => e.chain().focus().setParagraph().run()),
    action("Heading 1", Heading1, "Mod+Alt+1", () =>
      e.chain().focus().toggleHeading({ level: 1 }).run(),
    ),
    action("Heading 2", Heading2, "Mod+Alt+2", () =>
      e.chain().focus().toggleHeading({ level: 2 }).run(),
    ),
    action("Heading 3", Heading3, "Mod+Alt+3", () =>
      e.chain().focus().toggleHeading({ level: 3 }).run(),
    ),
    action("Quote", Quote, "Mod+Shift+B", () => e.chain().focus().toggleBlockquote().run()),
    action("Code block", SquareCode, "Mod+Alt+C", () => e.chain().focus().toggleCodeBlock().run()),
    action(
      "Inline code",
      Code,
      "Mod+E",
      () => e.chain().focus().toggleCode().run(),
      e.isActive("code"),
    ),
  ];
}
