// AUTHORED-BY Claude Opus 5.6
/** What the toolbar can do to the text being typed, and what applies at the cursor. */

import { AllSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { isSlideLink } from "./markdown";

export const TEXT_STYLES = {
  paragraph: "Normal text",
  h1: "Large heading",
  h2: "Heading",
  h3: "Small heading",
  blockquote: "Quote",
  codeBlock: "Code",
} as const;
export type TextStyle = keyof typeof TEXT_STYLES;

export function textStyle(editor: Editor): TextStyle {
  if (editor.isActive("heading"))
    return `h${editor.getAttributes("heading").level}` as "h1" | "h2" | "h3";
  if (editor.isActive("blockquote")) return "blockquote";
  return editor.isActive("codeBlock") ? "codeBlock" : "paragraph";
}
export function setTextStyle(editor: Editor, style: TextStyle) {
  const current = textStyle(editor);
  if (style === current) return;
  const chain = editor.chain().focus();
  if (current === "blockquote") chain.toggleBlockquote();
  if (style === "paragraph") chain.setParagraph();
  else if (style === "blockquote") chain.setParagraph().toggleBlockquote();
  else if (style === "codeBlock") chain.setCodeBlock();
  else chain.setHeading({ level: Number(style.slice(1)) as 1 | 2 | 3 });
  chain.run();
}
/** Typing over everything keeps the bold or link the text started with, as typing over a word does. */
export function typeOverAll(state: EditorState, typed: string): Transaction | undefined {
  if (!(state.selection instanceof AllSelection)) return;
  const { firstChild } = state.doc;
  const marks = firstChild?.isTextblock ? firstChild.firstChild?.marks : undefined;
  if (!marks?.length) return;
  const { tr, schema } = state;
  return tr.deleteSelection().replaceSelectionWith(schema.text(typed, marks), false);
}
/** The address someone meant: "example.org" and "sam@example.org" are links too. */
export function linkAddress(typed: string): string | undefined {
  const value = typed.trim();
  if (!value || /\s/.test(value)) return;
  const address = isSlideLink(value)
    ? value
    : /^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(value)
      ? `mailto:${value}`
      : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)
        ? undefined
        : `https://${value}`;
  try {
    const { protocol, hostname } = new URL(address ?? "");
    return protocol === "mailto:" || hostname.includes(".") || hostname === "localhost"
      ? address
      : undefined;
  } catch {
    return;
  }
}
/** Links the selected words, or the link under the cursor, or adds the address as typed. */
export function setLink(editor: Editor, href: string, label = href) {
  const { empty, from } = editor.state.selection;
  if (!empty || editor.isActive("link")) {
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    return;
  }
  editor
    .chain()
    .focus()
    .insertContent({ type: "text", text: label, marks: [{ type: "link", attrs: { href } }] })
    .setTextSelection(from + label.length)
    .unsetMark("link")
    .run();
}
