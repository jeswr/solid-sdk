// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
/** Each command's name, what it does, and whether it can't be used with this selection. */
export function tableCommands(editor: Editor) {
  const actions: readonly [string, () => void, disabled?: boolean][] = [
    [
      "Add row above",
      () => {
        editor.chain().focus().addRowBefore().run();
      },
    ],
    [
      "Add row below",
      () => {
        editor.chain().focus().addRowAfter().run();
      },
    ],
    [
      "Add column left",
      () => {
        editor.chain().focus().addColumnBefore().run();
      },
    ],
    [
      "Add column right",
      () => {
        editor.chain().focus().addColumnAfter().run();
      },
    ],
    [
      "Delete row",
      () => {
        editor.chain().focus().deleteRow().run();
      },
    ],
    [
      "Delete column",
      () => {
        editor.chain().focus().deleteColumn().run();
      },
    ],
    [
      "Merge cells",
      () => {
        editor.chain().focus().mergeCells().run();
      },
      !editor.can().mergeCells(),
    ],
    [
      "Split cell",
      () => {
        editor.chain().focus().splitCell().run();
      },
      !editor.can().splitCell(),
    ],
    [
      "Toggle header row",
      () => {
        editor.chain().focus().toggleHeaderRow().run();
      },
    ],
    [
      "Toggle header column",
      () => {
        editor.chain().focus().toggleHeaderColumn().run();
      },
    ],
    [
      "Delete table",
      () => {
        editor.chain().focus().deleteTable().run();
      },
    ],
  ];
  return actions;
}
