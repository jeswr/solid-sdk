// AUTHORED-BY Claude Opus 5.6
import { TaskList } from "@tiptap/extension-list";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChecklistTools, NotesTaskItem, stepTask } from "../src/apps/notes/editor/checklist";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { checklistItems } from "../src/apps/notes/lib/ui/checklist";
import { act } from "./drive-ui-dom";

const row = (text: string, indent = 0, checked = false) => ({
  text,
  checked,
  ...(indent ? { indent } : {}),
});
let editor: Editor | undefined;
const announce = vi.fn();
const onShow = vi.fn();
function open(rows: ReturnType<typeof row>[], shown = false) {
  const host = document.createElement("div");
  document.body.append(host);
  editor = new Editor({
    element: host,
    extensions: [
      StarterKit,
      TaskList,
      NotesTaskItem.configure({ nested: true }),
      ChecklistTools.configure({ shown: () => shown, announce, onShow }),
    ],
    content: taskListHtml(rows),
  });
  return editor;
}
/** The checklist as the note stores it, one dash per level, ticked items in brackets. */
const read = () =>
  checklistItems(editor?.getHTML() ?? "").map(
    ({ text, indent = 0, checked }) => `${"-".repeat(indent)}${checked ? `[${text}]` : text}`,
  );
function caret(text: string, offset = 1) {
  let at = 0;
  editor?.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) at = pos + offset;
  });
  editor?.commands.setTextSelection(at);
}
const caretText = () => editor?.state.selection.$from.parent.textContent;
const li = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('li[data-type="taskItem"], .tiptap li')].find(
    (item) => item.querySelector("p")?.textContent === text,
  ) as HTMLElement;

afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const packing = [row("Clothes"), row("Socks", 1), row("Coat", 1), row("Food")];

describe("moving checklist items in a note", () => {
  it("moves an item with what is nested in it, keeps the caret, and undoes in one step", () => {
    open(packing);
    caret("Clothes", 3);
    expect(stepTask(editor as Editor, "down")).toBe("Clothes, 2 of 4");
    expect(read()).toEqual(["Food", "Clothes", "-Socks", "-Coat"]);
    expect(caretText()).toBe("Clothes");
    expect(editor?.state.selection.$from.parentOffset).toBe(3);
    editor?.commands.undo();
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "Food"]);
  });
  it("changes levels, and says no where an item can't go", () => {
    open(packing);
    caret("Coat");
    expect(stepTask(editor as Editor, "indent")).toBe("Coat, level 3");
    expect(read()).toEqual(["Clothes", "-Socks", "--Coat", "Food"]);
    expect(stepTask(editor as Editor, "outdent")).toBe("Coat, level 2");
    caret("Food");
    expect(stepTask(editor as Editor, "down")).toBe(false);
    editor?.setEditable(false);
    expect(stepTask(editor as Editor, "up")).toBe(false);
    editor?.setEditable(true);
    editor?.commands.setContent("<p>Plain</p>");
    editor?.commands.setTextSelection(2);
    expect(stepTask(editor as Editor, "up")).toBe(false);
  });
  it("answers to its keys and announces the new place", () => {
    open(packing);
    caret("Food");
    const press = (key: string, init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      editor?.view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press("ArrowUp", { altKey: true, shiftKey: true })).toBe(true);
    expect(read()).toEqual(["Food", "Clothes", "-Socks", "-Coat"]);
    expect(announce).toHaveBeenLastCalledWith("Food, 1 of 4");
    // At the end of its road the key still belongs to the list, so no text gets selected.
    expect(press("ArrowUp", { altKey: true, shiftKey: true })).toBe(true);
    caret("Clothes");
    expect(press("]", { ctrlKey: true })).toBe(true);
    expect(read()).toEqual(["Food", "-Clothes", "--Socks", "--Coat"]);
    expect(press("[", { ctrlKey: true })).toBe(true);
    expect(press("ArrowDown", { altKey: true, shiftKey: true })).toBe(true);
    expect(announce).toHaveBeenCalledTimes(3);
  });
});

describe("dragging checklist items", () => {
  const send = (target: EventTarget, type: string, clientX: number, clientY: number, button = 0) =>
    act(() =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button }),
      ),
    );
  const place = (...texts: string[]) => {
    for (const [index, text] of texts.entries()) {
      const element = li(text).querySelector(":scope > div > *") as HTMLElement;
      element.getBoundingClientRect = () => new DOMRect(0, index * 30, 200, 30);
    }
  };
  const handle = (text: string) => li(text).querySelector(":scope > .notes-task-handle") as Element;
  it("drops an item where it is let go, at the level it was dragged to", async () => {
    open(packing);
    place("Clothes", "Socks", "Coat", "Food");
    await send(handle("Food"), "pointerdown", 0, 100);
    await send(window, "pointermove", 1, 100);
    expect(document.querySelector(".notes-task-drop")).toBeNull();
    await send(window, "pointermove", 30, 40);
    expect(li("Food").dataset.moving).toBe("true");
    expect(document.querySelector(".notes-task-drop")).toBeTruthy();
    await send(window, "pointerup", 30, 40);
    expect(read()).toEqual(["Clothes", "-Food", "-Socks", "-Coat"]);
    expect(document.querySelector(".notes-task-drop")).toBeNull();
  });
  it("puts it back on Escape, on a second button and when nothing moved", async () => {
    open(packing);
    place("Clothes", "Socks", "Coat", "Food");
    await send(handle("Food"), "pointerdown", 0, 100, 2);
    await send(window, "pointermove", 0, 10);
    await send(window, "pointerup", 0, 10);
    await send(handle("Food"), "pointerdown", 0, 100);
    await send(window, "pointermove", 0, 10);
    await act(() =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })),
    );
    await send(window, "pointerup", 0, 10);
    await send(handle("Food"), "pointerdown", 0, 100);
    await send(window, "pointermove", 0, 200);
    await send(window, "pointerup", 0, 200);
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "Food"]);
    expect(editor?.can().undo()).toBe(false);
  });
});

describe("ticked items", () => {
  it("fold into a count, except a ticked item with open ones in it", () => {
    open([row("Coat", 0, true), row("Bag", 0, true), row("Map", 1), row("Food")]);
    const toggle = document.querySelector<HTMLButtonElement>(".notes-ticked-toggle");
    expect(toggle?.textContent).toBe("1 ticked");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(editor?.view.dom.dataset.ticked).toBe("folded");
    expect(li("Coat").dataset.folded).toBe("true");
    expect(li("Bag").dataset.folded).toBeUndefined();
  });
  it("show on request, and items ticked meanwhile stay until the next fold", () => {
    open([row("Coat", 0, true), row("Food")]);
    const toggle = () => document.querySelector(".notes-ticked-toggle") as HTMLButtonElement;
    const box = li("Food").querySelector("input") as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    expect(read()).toEqual(["[Coat]", "[Food]"]);
    expect(toggle().textContent).toBe("2 ticked");
    expect(li("Food").dataset.folded).toBeUndefined();
    toggle().click();
    expect(onShow).toHaveBeenLastCalledWith(true);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    toggle().click();
    expect(onShow).toHaveBeenLastCalledWith(false);
    expect(li("Food").dataset.folded).toBe("true");
    // Folding is a view of the note, not a change to it.
    expect(read()).toEqual(["[Coat]", "[Food]"]);
  });
});
