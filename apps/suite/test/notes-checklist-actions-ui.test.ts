// AUTHORED-BY Claude Opus 5.5
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
const { ChecklistActions } = await import("../src/apps/notes/components/checklist-actions");
const { notesExtensions } = await import("../src/apps/notes/editor/extensions");
const { taskListHtml } = await import("../src/apps/notes/lib/ui/capture");

let editor: Editor;
const make = (content: string) => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: notesExtensions(),
    content,
  });
  return editor;
};
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string) => {
  const found = buttons().find((element) => element.textContent?.trim() === text);
  expect(found, text).toBeDefined();
  return found as HTMLButtonElement;
};
const undo = () => {
  const options = mocks.toast.success.mock.calls.at(-1)?.[1] as {
    action: { onClick: () => void };
  };
  options.action.onClick();
};
beforeEach(() => vi.clearAllMocks());
afterEach(() => editor?.destroy());

it("renders nothing without an editor or without checklist items", async () => {
  const done = vi.fn();
  const ui = await mount(h(ChecklistActions, { editor: null, disabled: false, onDone: done }));
  expect(buttons()).toHaveLength(0);
  await ui.unmount();
  await mount(h(ChecklistActions, { editor: make("<p>Plain</p>"), disabled: false, onDone: done }));
  expect(buttons()).toHaveLength(0);
});

it("disables the actions when nothing is ticked, or the editor is busy", async () => {
  const content = taskListHtml([{ text: "Milk", checked: false }]);
  const ui = await mount(
    h(ChecklistActions, { editor: make(content), disabled: false, onDone: vi.fn() }),
  );
  expect(buttons().map((element) => element.disabled)).toEqual([true, true, true]);
  await ui.unmount();
  editor.destroy();
  const ticked = taskListHtml([
    { text: "Milk", checked: true },
    { text: "Bread", checked: false },
  ]);
  await mount(h(ChecklistActions, { editor: make(ticked), disabled: true, onDone: vi.fn() }));
  expect(buttons().map((element) => element.disabled)).toEqual([true, true, true]);
});

it("offers no move when every item is already ticked", async () => {
  const content = taskListHtml([{ text: "Milk", checked: true }]);
  await mount(h(ChecklistActions, { editor: make(content), disabled: false, onDone: vi.fn() }));
  expect(button("Move ticked items to the bottom").disabled).toBe(true);
  expect(button("Untick all items").disabled).toBe(false);
});

it("applies each action through the editor and undoes it from the toast", async () => {
  const content = taskListHtml([
    { text: "Milk", checked: true },
    { text: "Bread", checked: false },
  ]);
  const done = vi.fn();
  const updates = vi.fn();
  make(content).on("update", updates);
  const original = editor.getHTML();
  await mount(h(ChecklistActions, { editor, disabled: false, onDone: done }));

  await click(button("Move ticked items to the bottom"));
  expect(done).toHaveBeenCalledOnce();
  expect(updates).toHaveBeenCalled();
  expect(editor.getHTML().indexOf("Bread")).toBeLessThan(editor.getHTML().indexOf("Milk"));
  expect(mocks.toast.success).toHaveBeenLastCalledWith(
    "Ticked items moved to the bottom",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  undo();
  // The editor may append its trailing empty paragraph.
  expect(editor.getHTML().startsWith(original)).toBe(true);

  await click(button("Untick all items"));
  expect(editor.getHTML()).not.toContain('data-checked="true"');
  undo();

  await click(button("Delete ticked items"));
  expect(editor.getHTML()).not.toContain("Milk");
  expect(mocks.toast.success).toHaveBeenLastCalledWith("Ticked items deleted", expect.anything());
  // Undo is ignored once the editor is locked (view only, trashed or closing).
  editor.setEditable(false);
  undo();
  expect(editor.getHTML()).not.toContain("Milk");
  editor.setEditable(true);
  undo();
  // The editor may append its trailing empty paragraph.
  expect(editor.getHTML().startsWith(original)).toBe(true);
  editor.destroy();
  undo();
});

it("keeps text typed after the action when Undo is pressed", async () => {
  const content = taskListHtml([
    { text: "Milk", checked: true },
    { text: "Bread", checked: false },
  ]);
  await mount(h(ChecklistActions, { editor: make(content), disabled: false, onDone: vi.fn() }));
  await click(button("Delete ticked items"));
  editor.commands.insertContentAt(editor.state.doc.content.size, "<p>Typed later</p>");
  const typed = editor.getHTML();
  undo();
  expect(editor.getHTML()).toBe(typed);
  expect(editor.getHTML()).toContain("Typed later");
  expect(editor.getHTML()).not.toContain("Milk");
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "The note changed since then. Use Ctrl+Z in the note to undo.",
  );
});
