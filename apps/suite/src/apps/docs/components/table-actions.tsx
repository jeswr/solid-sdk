// AUTHORED-BY Codex
"use client";
import type { Editor } from "@tiptap/react";
export function tableCommands(editor: Editor) {
  const actions: readonly [string, () => void][] = [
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
