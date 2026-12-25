// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, it, vi } from "vitest";
import { syncBody } from "../src/apps/notes/editor/sync-body";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { checklistItems } from "../src/apps/notes/lib/ui/checklist";

let editor: Editor;
const onUpdate = vi.fn();
function open(content: string) {
  editor = new Editor({
    extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true })],
    content,
    onUpdate,
  });
}
function caret(text: string, offset: number) {
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) editor.commands.setTextSelection(pos + offset);
  });
}
const around = () => {
  const { $from } = editor.state.selection;
  return [$from.parent.textContent, $from.parentOffset];
};
afterEach(() => {
  editor.destroy();
  onUpdate.mockClear();
});
const item = (text: string, checked = false) => ({ text, checked });

it("takes in another device's ticks and items without moving the caret", () => {
  open(taskListHtml([item("Milk"), item("Eggs"), item("Bread")]));
  caret("Eggs", 2);
  onUpdate.mockClear();
  const next = taskListHtml([item("Milk", true), item("Eggs"), item("Bread", true)]);
  syncBody(editor, next);
  expect(around()).toEqual(["Eggs", 2]);
  const longer = taskListHtml([
    item("Tea"),
    item("Milk", true),
    item("Eggs"),
    item("Bread", true),
    item("Jam"),
  ]);
  syncBody(editor, longer);
  // The editor's own empty line under the list stays.
  const { doc } = editor.state;
  expect(checklistItems(editor.getHTML())).toEqual(checklistItems(longer));
  expect(doc.childCount).toBe(2);
  expect(around()).toEqual(["Eggs", 2]);
  expect(onUpdate).not.toHaveBeenCalled();
  // It is not this person's step to undo.
  editor.commands.undo();
  expect(checklistItems(editor.getHTML())).toEqual(checklistItems(longer));
});

it("shows any other body, whatever kinds of block it has", () => {
  open("<h2>Plan</h2><p>One</p><p>Two</p><hr><p>End</p>");
  for (const html of [
    "<h2>Plan</h2><p>One</p><p>Two <strong>more</strong></p><hr><p>End</p>",
    "<h3>Plan</h3><ul><li><p>One</p></li></ul><p>Two</p><p>x</p><p>End</p>",
    "<p>One</p>",
    "<p></p>",
  ]) {
    syncBody(editor, html);
    expect(editor.getHTML()).toBe(html);
  }
  const { doc } = editor.state;
  syncBody(editor, "<p></p>");
  expect(editor.state.doc).toBe(doc);
});
