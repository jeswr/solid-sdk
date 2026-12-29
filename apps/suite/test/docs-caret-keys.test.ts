// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";

const editors: Editor[] = [];
beforeEach(() => {
  Object.assign(window.Range.prototype, {
    getClientRects: () => [new DOMRect()],
    getBoundingClientRect: () => new DOMRect(),
  });
});
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
function open() {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: baseExtensions(vi.fn()),
    content: "<p>A clear plan for everyone.</p>",
  });
  editors.push(editor);
  editor.view.dom.focus();
  return editor;
}
const press = (editor: Editor, key: string, init: KeyboardEventInit = {}) =>
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
  );
/** What the browser does for End, before it sends its selection event. */
function caretToEnd(editor: Editor) {
  const text = editor.view.dom.querySelector("p")?.firstChild as Text;
  document.getSelection()?.collapse(text, text.length);
}

// Enter used to replace the whole text when it came before the browser's selection event.
it("does not replace the old selection when a key follows End at once", () => {
  const editor = open();
  editor.commands.setTextSelection({ from: 1, to: 28 });
  press(editor, "End");
  caretToEnd(editor);
  press(editor, "Enter");
  expect(editor.getText({ blockSeparator: "|" })).toBe("A clear plan for everyone.|");
});
it("still replaces a selection the person made", () => {
  const editor = open();
  editor.commands.setTextSelection({ from: 1, to: 28 });
  press(editor, "Enter");
  expect(editor.getText({ blockSeparator: "|" })).toBe("|");
});
it("leaves the selection to the browser once it has reported it, and while composing", async () => {
  const editor = open();
  const changes = vi.fn();
  document.addEventListener("selectionchange", changes);
  press(editor, "ArrowLeft");
  press(editor, "a", { isComposing: true });
  press(editor, "ArrowLeft");
  document.dispatchEvent(new Event("selectionchange"));
  changes.mockClear();
  press(editor, "Shift");
  expect(changes).not.toHaveBeenCalled();
  document.removeEventListener("selectionchange", changes);
});

it("goes to the start on Ctrl+Home even immediately after focus returns", () => {
  const editor = open();
  editor.commands.setTextSelection(20);
  expect(press(editor, "Home", { ctrlKey: true })).toBe(false);
  expect(editor.state.selection.from).toBe(1);
  editor.commands.insertContent("Start: ");
  expect(editor.getText()).toBe("Start: A clear plan for everyone.");
  expect(press(editor, "Home", { ctrlKey: true, shiftKey: true })).toBe(true);
  expect(press(editor, "Home", { ctrlKey: true, isComposing: true })).toBe(true);
});
