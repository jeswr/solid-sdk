// AUTHORED-BY Claude Opus 5.6
import { TaskList } from "@tiptap/extension-list";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChecklistTools,
  FOLD_AFTER,
  NotesTaskItem,
  nestItem,
  showCaret,
  stepTask,
} from "../src/apps/notes/editor/checklist";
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

describe("a caret beside folded items", () => {
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    editor?.view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const focus = () => {
    const dom = editor?.view.dom as HTMLElement;
    dom.tabIndex = 0;
    dom.focus();
    expect(editor?.view.hasFocus()).toBe(true);
  };
  // Backspace used to join the paragraph into the folded item: hidden, and marked done.
  it("shows a folded item before Backspace can join text into it", () => {
    open([row("eggs"), row("milk", 0, true)]);
    editor?.commands.insertContentAt(editor.state.doc.content.size, "<p>Call the plumber</p>");
    caret("Call the plumber", 0);
    expect(li("milk").dataset.folded).toBe("true");
    expect(press("Backspace")).toBe(true);
    expect(li("milk").dataset.folded).toBeUndefined();
    expect(read()).toEqual(["eggs", "[milk]"]);
    expect(editor?.getText()).toContain("Call the plumber");
  });
  it("never leaves an item's text in a folded one after two Backspaces", () => {
    open([row("milk", 0, true), row("eggs")]);
    focus();
    caret("eggs", 0);
    press("Backspace");
    press("Backspace");
    press("Backspace");
    expect(editor?.getText()).toContain("eggs");
    expect(document.querySelector("li[data-folded]")).toBeNull();
  });
  it("does the same for Delete in front of a folded item, and not elsewhere", () => {
    open([row("eggs"), row("milk", 0, true)]);
    caret("eggs", 2);
    expect(press("Delete")).toBe(false);
    caret("eggs", 4);
    expect(press("Delete")).toBe(true);
    expect(li("milk").dataset.folded).toBeUndefined();
    expect(read()).toEqual(["eggs", "[milk]"]);
    caret("eggs", 0);
    editor?.commands.setTextSelection({ from: 3, to: 5 });
    press("Backspace");
    expect(editor?.getText()).not.toContain("eggs");
  });
  // Option+Backspace and the Mac's Emacs keys used to get past the guard and join the text.
  it.each([
    ["Option+Backspace", "Backspace", { altKey: true }, "plumber", 0],
    ["Ctrl+H", "h", { ctrlKey: true }, "plumber", 0],
    ["Option+Delete", "Delete", { altKey: true }, "eggs", 4],
    ["Ctrl+Option+Backspace", "Backspace", { altKey: true, ctrlKey: true }, "eggs", 4],
    ["Ctrl+D", "d", { ctrlKey: true }, "eggs", 4],
    ["Option+D", "d", { altKey: true }, "eggs", 4],
  ] as const)("guards %s on a Mac, and leaves it to the browser elsewhere", (_, key, init, text, at) => {
    const platform = vi.spyOn(navigator, "platform", "get");
    try {
      for (const mac of [true, false]) {
        platform.mockReturnValue(mac ? "MacIntel" : "Win32");
        editor?.destroy();
        open([row("eggs"), row("milk", 0, true)]);
        editor?.commands.insertContentAt(editor.state.doc.content.size, "<p>plumber</p>");
        caret(text, at);
        expect(press(key, init)).toBe(mac);
        expect(li("milk").dataset.folded).toBe(mac ? undefined : "true");
        expect(read()).toEqual(["eggs", "[milk]"]);
        expect(editor?.getText()).toContain("plumber");
      }
    } finally {
      platform.mockRestore();
    }
  });
  it("shows the item the caret or its text lands in, but not for a tick elsewhere", () => {
    open([row("milk", 0, true), row("flour", 1, true), row("eggs")]);
    focus();
    const box = li("eggs").querySelector("input") as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    expect(li("flour").dataset.folded).toBe("true");
    caret("flour");
    expect(li("flour").dataset.folded).toBeUndefined();
    expect(li("milk")?.dataset.folded).toBeUndefined();
    expect(showCaret(editor?.view as never)).toBe(false);
  });
  it("leaves shown items alone", () => {
    open([row("milk", 0, true), row("eggs")], true);
    editor?.commands.setTextSelection(3);
    expect(showCaret(editor?.view as never)).toBe(false);
  });
});

describe("moving past folded items", () => {
  const list = [row("bread"), row("milk", 0, true), row("eggs"), row("jam")];
  it("takes a step that can be seen, counts what can be seen, and keeps folds", () => {
    open(list);
    caret("bread");
    expect(stepTask(editor as Editor, "down")).toBe("bread, 2 of 3");
    expect(read()).toEqual(["[milk]", "eggs", "bread", "jam"]);
    expect(li("milk").dataset.folded).toBe("true");
    expect(document.querySelectorAll("li[data-folded]")).toHaveLength(1);
    expect(stepTask(editor as Editor, "up")).toBe("bread, 1 of 3");
    expect(stepTask(editor as Editor, "up")).toBe(false);
  });
  it("has nowhere to go when only folded items follow", () => {
    open([row("eggs"), row("milk", 0, true)]);
    caret("eggs");
    expect(stepTask(editor as Editor, "down")).toBe(false);
  });
  it("nests an item in the one seen above it, not in a folded one", () => {
    open(list);
    caret("eggs");
    expect(stepTask(editor as Editor, "indent")).toBe("eggs, level 2");
    expect(read()).toEqual(["bread", "-eggs", "[milk]", "jam"]);
    expect(li("milk").dataset.folded).toBe("true");
  });
  it("counts and stops at every item once they are shown", () => {
    open(list, true);
    caret("bread");
    expect(stepTask(editor as Editor, "down")).toBe("bread, 2 of 4");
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
  // The caret used to jump behind the list, and the note scrolled after it.
  it("keeps the caret in its item and the note where it is", async () => {
    open(packing);
    place("Clothes", "Socks", "Coat", "Food");
    caret("Coat", 2);
    const scrolled = vi.fn();
    editor?.on("transaction", ({ transaction }) => {
      if (transaction.scrolledIntoView) scrolled();
    });
    await send(handle("Food"), "pointerdown", 0, 100);
    await send(window, "pointermove", 0, 10);
    await send(window, "pointerup", 0, 10);
    expect(read()).toEqual(["Food", "Clothes", "-Socks", "-Coat"]);
    expect(caretText()).toBe("Coat");
    expect(editor?.state.selection.$from.parentOffset).toBe(2);
    expect(scrolled).not.toHaveBeenCalled();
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
  // Each tick used to put the caret in the text, so a phone's keyboard came up over the list.
  it("are ticked and undone without moving the focus into the text", () => {
    open([row("Milk"), row("Bread")]);
    const box = li("Bread").querySelector("input") as HTMLInputElement;
    box.focus();
    box.click();
    expect(read()).toEqual(["Milk", "[Bread]"]);
    expect(document.activeElement).toBe(box);
    box.blur();
    editor?.commands.undo();
    expect(read()).toEqual(["Milk", "Bread"]);
  });
  it("go out of the way after a pause in ticking, but not while a finger is down or a key is on it", () => {
    vi.useFakeTimers();
    try {
      open([row("Milk"), row("Bread"), row("Tea")]);
      const tick = (text: string) => {
        const box = li(text).querySelector("input") as HTMLInputElement;
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const pointer = (type: string, target: EventTarget) =>
        target.dispatchEvent(new Event(type, { bubbles: true }));
      tick("Milk");
      vi.advanceTimersByTime(FOLD_AFTER - 1);
      tick("Bread");
      vi.advanceTimersByTime(FOLD_AFTER - 1);
      // Each tick starts the wait again, so nothing moves under the next one.
      expect(document.querySelector("li[data-folded]")).toBeNull();
      pointer("pointerdown", li("Tea"));
      vi.advanceTimersByTime(FOLD_AFTER);
      expect(document.querySelector("li[data-folded]")).toBeNull();
      pointer("pointerup", document);
      const seen = vi
        .spyOn(li("Bread"), "querySelector")
        .mockImplementation(
          (query) => (query === ":focus-visible" ? document.body : null) as never,
        );
      vi.advanceTimersByTime(FOLD_AFTER);
      expect(li("Milk").dataset.folded).toBe("true");
      seen.mockRestore();
      expect(li("Bread").dataset.folded).toBeUndefined();
      tick("Tea");
      editor?.destroy();
      vi.advanceTimersByTime(FOLD_AFTER);
    } finally {
      vi.useRealTimers();
    }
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

describe("Tab in a note's lists", () => {
  const press = (key: string, init: KeyboardEventInit = {}, target?: Element) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    (target ?? (editor as Editor).view.dom).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const arrive = () => editor?.view.dom.dispatchEvent(new FocusEvent("focus"));
  const click = () =>
    editor?.view.dom.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

  // It used to nest whatever item the caret was in, and never let go of the keyboard.
  it("passes through someone who only came by, and through the middle of an item", () => {
    open(packing);
    arrive();
    caret("Food", 0);
    expect(press("Tab")).toBe(false);
    expect(press("Tab", { shiftKey: true })).toBe(false);
    click();
    caret("Food", 2);
    expect(press("Tab")).toBe(false);
    // The keyboard is on an item's box, not in its words.
    caret("Food", 0);
    expect(press("Tab", {}, li("Food").querySelector("input") as Element)).toBe(false);
    expect(press("Tab", { ctrlKey: true })).toBe(false);
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "Food"]);
  });
  it("nests an item from its start once the person works in the list, and says so", () => {
    open(packing);
    arrive();
    press("Shift");
    caret("Food", 0);
    expect(press("Tab")).toBe(false);
    press("Home");
    expect(press("Tab")).toBe(true);
    expect(announce).toHaveBeenLastCalledWith("Food, level 2");
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "-Food"]);
    expect(press("Tab", { shiftKey: true })).toBe(true);
    // At the first level, and on the first item, there is nowhere to go but on.
    expect(press("Tab", { shiftKey: true })).toBe(false);
    caret("Clothes", 0);
    expect(press("Tab")).toBe(false);
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "Food"]);
  });
  it("keeps its hands off the first press after a click, which also focuses the note", () => {
    open(packing);
    click();
    arrive();
    caret("Food", 0);
    expect(press("Tab")).toBe(true);
    expect(read()).toEqual(["Clothes", "-Socks", "-Coat", "-Food"]);
  });
  it("nests bullets by Tab and by Ctrl+], alone or several at once", () => {
    open(packing);
    editor?.commands.setContent("<ul><li>One</li><li>Two</li><li></li></ul><p>End</p>");
    const html = () => editor?.getHTML().replace(/<\/?p>/g, "");
    caret("Two", 0);
    expect(nestItem(editor as Editor, "outdent")).toBe(false);
    expect(nestItem(editor as Editor, "indent")).toBe("Two, level 2");
    expect(html()).toContain("<ul><li>One<ul><li>Two</li></ul></li>");
    click();
    expect(press("Tab", { shiftKey: true })).toBe(true);
    expect(html()).toContain("<ul><li>One</li><li>Two</li><li></li></ul>");
    let from = 0;
    editor?.state.doc.descendants((node, pos) => {
      if (node.text === "Two") from = pos;
    });
    editor?.commands.setTextSelection({ from, to: from + 5 + 2 });
    expect(press("Tab")).toBe(true);
    expect(announce).toHaveBeenLastCalledWith("Selected items, level 2");
    expect(html()).toContain("<li>One<ul><li>Two</li><li></li></ul></li>");
    editor?.commands.undo();
    editor?.commands.setTextSelection({ from: from + 1, to: from + 2 });
    expect(press("Tab")).toBe(false);
    caret("End", 0);
    expect(press("Tab")).toBe(false);
    expect(nestItem(editor as Editor, "indent")).toBe(false);
  });
});
