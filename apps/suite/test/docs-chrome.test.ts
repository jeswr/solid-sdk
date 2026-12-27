// @vitest-environment jsdom
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { DirectionProvider, TooltipProvider, tokens } from "@jeswr/suite-ui";
import { Editor } from "@tiptap/react";
import { createRef, createElement as h, type ReactElement, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  EditorMenubar,
  type EditorMenubarProps,
  openMenuAfter,
} from "../src/apps/docs/components/editor-menubar";
import { CountPopover } from "../src/apps/docs/components/editor-popovers";
import { EditorToolbar } from "../src/apps/docs/components/editor-toolbar";
import {
  ColourGrid,
  ColourPopover,
  FontSelect,
  FontSizeControl,
} from "../src/apps/docs/components/formatting-controls";
import { InlineTitle } from "../src/apps/docs/components/inline-title";
import { PageCanvas } from "../src/apps/docs/components/page-canvas";
import { editorActions } from "../src/apps/docs/editor/actions";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { chooseOption } from "./helpers/docs-select";

// Reuse the suite's installed RTL instead of adding application dependencies.
const requireUi = createRequire(resolve(process.cwd(), "../../packages/suite-ui/package.json"));
const { render, cleanup, fireEvent, screen, act } = requireUi("@testing-library/react") as {
  render: (element: ReactElement) => {
    rerender: (element: ReactElement) => void;
    unmount: () => void;
    container: HTMLElement;
  };
  cleanup: () => void;
  fireEvent: {
    keyDown: (element: Element, options: object) => void;
    mouseDown: (element: Element) => boolean;
    focus: (element: Element) => void;
    blur: (element: Element) => void;
    change: (element: Element, options: object) => void;
    click: (element: Element) => void;
    pointerEnter: (element: Element) => void;
    pointerDown: (element: Element, options?: object) => void;
  };
  screen: {
    getByRole: (role: string, options?: { name?: string | RegExp; exact?: boolean }) => HTMLElement;
    getAllByRole: (role: string, options?: { name?: string | RegExp }) => HTMLElement[];
    queryByRole: (role: string, options?: { name?: string | RegExp }) => HTMLElement | null;
    getByLabelText: (label: string) => HTMLElement;
    getByText: (text: string) => HTMLElement;
  };
  act: (work: () => void | Promise<void>) => Promise<void>;
};
const editors: Editor[] = [];
let sizes: ResizeObserverCallback[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sizes = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        sizes.push(callback);
      }
      observe() {}
      // A focused icon button's tooltip measures its arrow and stops when it closes.
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(callback, 0),
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  vi.stubGlobal("ClipboardEvent", window.Event);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window.Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [],
  });
  Object.defineProperty(window.Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterEach(async () => {
  cleanup();
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  for (const editor of editors.splice(0)) editor.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function create() {
  const editor = new Editor({
    extensions: baseExtensions(vi.fn()),
    content: "<p>One two three</p>",
  });
  editors.push(editor);
  return editor;
}
const key = (element: Element, value: string, extra = {}) =>
  fireEvent.keyDown(element, { key: value, ...extra });
const button = (name: string) => screen.getByRole("button", { name, exact: true });
const menuitem = (name: string) => screen.getByRole("menuitem", { name, exact: true });
async function openMenu(name: string) {
  const trigger = menuitem(name);
  await act(() => trigger.focus());
  key(trigger, "ArrowDown");
  await vi.waitFor(() => expect(screen.queryByRole("menu")).not.toBeNull());
}
async function selectItem(name: string) {
  const item = menuitem(name);
  await act(() => item.focus());
  key(item, "Enter");
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
}
async function openSub(name: string) {
  const item = menuitem(name);
  await act(() => item.focus());
  key(item, "ArrowRight");
  await vi.waitFor(() => expect(screen.getAllByRole("menu").length).toBe(2));
}
function props(editor: Editor, overrides: Partial<EditorMenubarProps> = {}): EditorMenubarProps {
  return {
    editor,
    actions: editorActions(editor, {
      link: vi.fn(),
      image: vi.fn(),
      find: vi.fn(),
      count: vi.fn(),
    }),
    mac: false,
    online: true,
    readOnly: false,
    draft: false,
    outline: true,
    setOutline: vi.fn(),
    zoom: 100,
    setZoom: vi.fn(),
    rename: vi.fn(),
    copy: vi.fn(),
    remove: vi.fn(),
    importFile: vi.fn(),
    print: vi.fn(),
    download: vi.fn(),
    help: vi.fn(),
    share: vi.fn(),
    shareDisabledReason: undefined,
    ...overrides,
  };
}

it("stages typing, commits on Enter/blur and restores the focused title with Escape", () => {
  const stage = vi.fn();
  const commit = vi.fn();
  const done = vi.fn();
  const cancel = vi.fn();
  const inputRef = createRef<HTMLInputElement>();
  // The parent owns the title: staging updates it, and runtime renames arrive as props.
  function Harness({ remote, readOnly = false }: { remote: string; readOnly?: boolean }) {
    const [title, setTitle] = useState(remote);
    useEffect(() => setTitle(remote), [remote]);
    return h(InlineTitle, {
      title,
      readOnly,
      inputRef,
      stage: (value: string) => {
        stage(value);
        setTitle(value);
      },
      commit,
      done,
      cancel,
    });
  }
  const view = render(h(Harness, { remote: "Original" }));
  const input = screen.getByRole("textbox", { name: "Document title" }) as HTMLInputElement;
  fireEvent.blur(input);
  expect(commit).not.toHaveBeenCalled();
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "  Renamed  " } });
  expect(stage).toHaveBeenLastCalledWith("  Renamed  ");
  key(input, "Enter");
  expect(commit).toHaveBeenLastCalledWith("  Renamed  ");
  expect(done).toHaveBeenCalledOnce();
  fireEvent.blur(input);
  expect(commit).toHaveBeenCalledTimes(1);
  view.rerender(h(Harness, { remote: "Renamed" }));
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Cancel me" } });
  key(input, "Escape");
  expect(stage).toHaveBeenLastCalledWith("Renamed");
  expect(input.value).toBe("Renamed");
  expect(cancel).toHaveBeenCalledOnce();
  fireEvent.blur(input);
  expect(commit).toHaveBeenLastCalledWith("Renamed");
  // An untouched focused title follows remote renames, and Escape stages nothing.
  fireEvent.focus(input);
  view.rerender(h(Harness, { remote: "Remote" }));
  expect(input.value).toBe("Remote");
  const staged = stage.mock.calls.length;
  key(input, "Escape");
  expect(stage).toHaveBeenCalledTimes(staged);
  fireEvent.blur(input);
  expect(commit).toHaveBeenLastCalledWith("Remote");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Temporary" } });
  fireEvent.change(input, { target: { value: "Remote" } });
  const typed = stage.mock.calls.length;
  key(input, "Escape");
  expect(stage).toHaveBeenCalledTimes(typed);
  fireEvent.blur(input);
  view.rerender(h(Harness, { remote: "Remote", readOnly: true }));
  const commits = commit.mock.calls.length;
  fireEvent.focus(input);
  key(input, "Escape");
  fireEvent.blur(input);
  expect(commit).toHaveBeenCalledTimes(commits);
  expect(stage).toHaveBeenCalledTimes(typed);
  view.rerender(h(Harness, { remote: "" }));
  expect(input.title).toBe("Untitled document");
  expect(input.getAttribute("maxlength")).toBe("200");
});

it("moves between closed and open menus in right-to-left order", async () => {
  render(h(DirectionProvider, { dir: "rtl" }, h(EditorMenubar, props(create()))));
  await act(() => menuitem("File").focus());
  key(menuitem("File"), "ArrowLeft");
  expect(document.activeElement).toBe(menuitem("Edit"));
  key(menuitem("Edit"), "ArrowRight");
  expect(document.activeElement).toBe(menuitem("File"));
  await openMenu("File");
  key(screen.getByRole("menu"), "ArrowLeft");
  await vi.waitFor(() => expect(screen.queryByRole("menuitem", { name: /^Undo/ })).not.toBeNull());
  key(screen.getByRole("menu"), "ArrowRight");
  await vi.waitFor(() => expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeNull());
});

it("moves between colours in right-to-left order without reversing up and down", async () => {
  render(
    h(
      DirectionProvider,
      { dir: "rtl" },
      h(ColourGrid, { value: null, label: "Text colour", choose: vi.fn() }),
    ),
  );
  const red = screen.getByRole("gridcell", { name: "Red" });
  await act(() => red.focus());
  key(red, "ArrowLeft");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Orange");
  key(document.activeElement as Element, "ArrowDown");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Blue");
});

it("follows a right-to-left formatting toolbar", async () => {
  const editor = create();
  render(
    h(
      DirectionProvider,
      { dir: "rtl" },
      h(
        TooltipProvider,
        null,
        h(EditorToolbar, {
          editor,
          actions: props(editor).actions,
          mac: false,
          online: true,
          zoom: 100,
          setZoom: vi.fn(),
          print: vi.fn(),
        }),
      ),
    ),
  );
  await act(() => {
    sizes[0]?.([{ contentRect: { width: 1800 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  });
  const bold = button("Bold");
  await act(() => bold.focus());
  key(bold, "ArrowLeft");
  expect(document.activeElement).toBe(button("Italic"));
  key(button("Italic"), "ArrowRight");
  expect(document.activeElement).toBe(bold);
});

it("gives the menubar one Tab stop, arrow/Home/End traversal and typeahead", async () => {
  const editor = create();
  render(h(EditorMenubar, props(editor)));
  const triggers = screen.getByRole("menubar").querySelectorAll<HTMLElement>("button");
  expect([...triggers].filter((trigger) => trigger.tabIndex === 0)).toHaveLength(1);
  await act(() => menuitem("File").focus());
  key(menuitem("File"), "ArrowRight");
  expect(document.activeElement).toBe(menuitem("Edit"));
  key(menuitem("Edit"), "End");
  expect(document.activeElement).toBe(menuitem("Help"));
  key(menuitem("Help"), "ArrowRight");
  expect(document.activeElement).toBe(menuitem("File"));
  key(menuitem("File"), "ArrowLeft");
  expect(document.activeElement).toBe(menuitem("Help"));
  key(menuitem("Help"), "Home");
  key(menuitem("File"), "t");
  expect(document.activeElement).toBe(menuitem("Tools"));
  key(menuitem("Tools"), "z");
  expect(document.activeElement).toBe(menuitem("Tools"));
  key(menuitem("Tools"), "f", { ctrlKey: true });
  expect(document.activeElement).toBe(menuitem("Tools"));
  key(menuitem("Tools"), "Enter");
  await vi.waitFor(() => expect(screen.queryByRole("menu")).not.toBeNull());
  key(document.activeElement as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(menuitem("Tools")));
});

it("switches open menus with arrows and pointers, handles typeahead and nested-menu Escape", async () => {
  const editor = create();
  const options = props(editor);
  render(h(EditorMenubar, options));
  await openMenu("File");
  const content = screen.getByRole("menu");
  key(content, "ArrowRight");
  await vi.waitFor(() => expect(screen.queryByRole("menuitem", { name: /^Undo/ })).not.toBeNull());
  key(screen.getByRole("menu"), "ArrowLeft");
  await vi.waitFor(() => expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeNull());
  key(screen.getByRole("menu"), "r");
  await vi.waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe("Rename"));
  key(document.activeElement as Element, "Escape");
  // Radix restores focus after the closing menu unmounts; the trigger gets it back.
  await vi.waitFor(() => expect(document.activeElement).toBe(menuitem("File")));
  await openMenu("File");
  await openSub("Download");
  key(document.activeElement as Element, "ArrowLeft");
  await vi.waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(1));
  key(document.activeElement as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(menuitem("File")));
  await openMenu("File");
  fireEvent.pointerEnter(menuitem("Help"));
  await vi.waitFor(() =>
    expect(screen.queryByRole("menuitem", { name: /^Keyboard shortcuts/ })).not.toBeNull(),
  );
  await selectItem("Keyboard shortcuts Ctrl+/");
  expect(options.help).toHaveBeenCalledOnce();
});

it("opens the last item with ArrowUp and keeps submenu and pointer switches inside the menu bar", async () => {
  const editor = create();
  render(h(EditorMenubar, props(editor)));
  const file = menuitem("File");
  // Pointer movement between triggers only switches menus while one is open.
  fireEvent.pointerEnter(menuitem("Edit"));
  expect(screen.queryByRole("menu")).toBeNull();
  await act(() => file.focus());
  key(file, "ArrowUp");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Print Ctrl+P"));
  // Keys inside a submenu belong to the submenu, not to menu bar traversal.
  await openSub("Download");
  const word = menuitem("Microsoft Word (.docx)");
  await act(() => word.focus());
  key(word, "ArrowRight");
  expect(screen.getAllByRole("menu")).toHaveLength(2);
  expect(menuitem("File").getAttribute("aria-expanded")).toBe("true");
  // A sub-trigger opens its submenu with ArrowRight instead of moving to the next menu.
  key(word, "ArrowLeft");
  await vi.waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(1));
  const download = menuitem("Download");
  await act(() => download.focus());
  key(download, "ArrowRight");
  await vi.waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(2));
  expect(menuitem("File").getAttribute("aria-expanded")).toBe("true");
  key(document.activeElement as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(menuitem("File")));
  // Pressing another trigger opens it; the open menu's outside dismissal cannot close it.
  await openMenu("File");
  fireEvent.pointerDown(menuitem("Edit"), { button: 0, ctrlKey: false });
  await vi.waitFor(() => expect(menuitem("Edit").getAttribute("aria-expanded")).toBe("true"));
  expect(menuitem("File").getAttribute("aria-expanded")).toBe("false");
  expect(screen.getAllByRole("menu")).toHaveLength(1);
});

it("leaves focus where the person clicked after dismissing a menu outside", async () => {
  const editor = create();
  render(h(EditorMenubar, props(editor)));
  const outside = document.createElement("textarea");
  document.body.append(outside);
  await openMenu("Format");
  // Clicking into the document dismisses the menu; Radix's delayed unmount autofocus
  // must not pull keystrokes back to the Format trigger's typeahead.
  fireEvent.pointerDown(outside, { button: 0, ctrlKey: false });
  await act(() => outside.focus());
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(document.activeElement).toBe(outside);
  // A keyboard dismissal still returns to the trigger.
  await openMenu("Format");
  key(document.activeElement as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(menuitem("Format")));
  outside.remove();
});

it("keeps the caret in the document when typing resumes as a menu closes", async () => {
  const editor = create();
  render(h(EditorMenubar, props(editor)));
  document.body.append(editor.view.dom);
  try {
    await openMenu("Edit");
    key(document.activeElement as Element, "Escape");
    // A writer can start typing before the menu has restored focus.
    await act(() => editor.view.focus());
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.activeElement).toBe(editor.view.dom);
  } finally {
    editor.view.dom.remove();
  }
});

it("ignores a stale close from a menu the bar already switched away from", () => {
  expect(openMenuAfter(null, "File", true)).toBe("File");
  expect(openMenuAfter("File", "Edit", true)).toBe("Edit");
  expect(openMenuAfter("File", "File", false)).toBeNull();
  expect(openMenuAfter("Edit", "File", false)).toBe("Edit");
});

it("runs clipboard, full screen and offline-aware Insert commands", async () => {
  const editor = create();
  const clipboard = {
    writeText: vi.fn(async (_text: string) => {}),
    readText: vi.fn(async () => "Pasted"),
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  let fullscreen: Element | null = null;
  const requestFullscreen = vi.fn(async () => {
    fullscreen = document.documentElement;
  });
  const exitFullscreen = vi.fn(async () => {
    fullscreen = null;
  });
  Object.defineProperty(document.documentElement, "requestFullscreen", {
    configurable: true,
    value: requestFullscreen,
  });
  Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exitFullscreen });
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreen,
  });
  try {
    const view = render(h(EditorMenubar, props(editor)));
    editor.commands.setTextSelection({ from: 1, to: 4 });
    await openMenu("Edit");
    await selectItem("Copy Ctrl+C");
    await vi.waitFor(() => expect(clipboard.writeText).toHaveBeenLastCalledWith("One"));
    await openMenu("Edit");
    await selectItem("Cut Ctrl+X");
    await vi.waitFor(() => expect(editor.getText()).toBe(" two three"));
    await openMenu("Edit");
    await selectItem("Paste Ctrl+V");
    await vi.waitFor(() => expect(editor.getText()).toBe("Pasted two three"));
    for (const expected of [requestFullscreen, exitFullscreen]) {
      await openMenu("View");
      await selectItem("Full screen");
      await vi.waitFor(() => expect(expected).toHaveBeenCalledOnce());
    }
    view.rerender(h(EditorMenubar, props(editor, { online: false })));
    await openMenu("Insert");
    expect(menuitem("Insert image").getAttribute("data-disabled")).toBe("");
    expect(menuitem("Insert table").hasAttribute("data-disabled")).toBe(false);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document.documentElement, "requestFullscreen");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(document, "fullscreenElement");
  }
});

it("runs file actions after menus close and preserves keyboard focus for Rename", async () => {
  const editor = create();
  const input = document.createElement("input");
  document.body.append(input);
  const options = props(editor, {
    rename: () => input.focus(),
    fromTemplate: vi.fn(),
    pageSetup: vi.fn(),
    saveTemplate: vi.fn(),
  });
  render(h(EditorMenubar, options));
  await openMenu("File");
  expect(screen.getByRole("menuitem", { name: "New" }).getAttribute("href")).toBe("/docs/new");
  expect(menuitem("Open").getAttribute("href")).toBe("/docs");
  await selectItem("Rename");
  expect(document.activeElement).toBe(input);
  for (const [label, callback] of [
    ["From template…", options.fromTemplate],
    ["Page setup…", options.pageSetup],
    ["Make a copy", options.copy],
    ["Save as template", options.saveTemplate],
    ["Delete", options.remove],
    ["Import to replace…", options.importFile],
    ["Print Ctrl+P", options.print],
  ] as const) {
    await openMenu("File");
    await selectItem(label);
    expect(callback).toHaveBeenCalledOnce();
  }
  for (const [label, format] of [
    ["Microsoft Word (.docx)", "docx"],
    ["Markdown (.md)", "md"],
    ["Web page (.html)", "html"],
  ]) {
    await openMenu("File");
    await openSub("Download");
    await selectItem(label as string);
    expect(options.download).toHaveBeenLastCalledWith(format);
  }
  input.remove();
});

it("runs View, Insert, Format, Edit, Tools and Help commands with right-aligned shortcuts", async () => {
  const editor = create();
  editor.commands.selectAll();
  const options = props(editor);
  render(h(EditorMenubar, options));
  await openMenu("View");
  const show = screen.getByRole("menuitemcheckbox", { name: "Show outline" });
  fireEvent.click(show);
  expect(options.setOutline).toHaveBeenCalledWith(false);
  await openMenu("View");
  await openSub("Zoom");
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "150%" }));
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await vi.waitFor(() => expect(options.setZoom).toHaveBeenCalledWith(150));
  await openMenu("Insert");
  await selectItem("Link Ctrl+K");
  expect(options.actions.find((action) => action.label === "Link")?.opensControl).toBe(true);
  await openMenu("Format");
  await openSub("Text");
  await selectItem("Bold Ctrl+B");
  expect(editor.isActive("bold")).toBe(true);
  await openMenu("Format");
  await openSub("Paragraph styles");
  await selectItem("Heading 1 Ctrl+Alt+1");
  expect(editor.getJSON().content?.[0]?.type).toBe("heading");
  await openMenu("Format");
  await openSub("Align and indent");
  await selectItem("Increase indent");
  expect(editor.getAttributes("heading").indent).toBe(1);
  await openMenu("Format");
  await openSub("Align and indent");
  await selectItem("Decrease indent");
  expect(editor.getAttributes("heading").indent).toBeNull();
  await openMenu("Format");
  await openSub("Line and paragraph spacing");
  await selectItem("1.5");
  expect(editor.getAttributes("heading").lineHeight).toBe("1.5");
  for (const label of [
    "Add space before paragraph",
    "Add space after paragraph",
    "Remove paragraph spacing",
    "Single",
    "1.15",
    "Double",
  ]) {
    await openMenu("Format");
    await openSub("Line and paragraph spacing");
    await selectItem(label);
  }
  await openMenu("Format");
  await selectItem("Clear formatting Ctrl+\\");
  expect(editor.isActive("bold")).toBe(false);
  await openMenu("Edit");
  await selectItem("Select all Ctrl+A");
  expect(editor.state.selection.empty).toBe(false);
  await openMenu("Edit");
  await selectItem("Find and replace Ctrl+F");
  await openMenu("Tools");
  await selectItem("Word count Ctrl+Shift+C");
  const view = screen.getByRole("menubar");
  expect(view.querySelector("[accesskey]")).toBeNull();
});

it("disables mutation commands for view-only documents and handles absent optional actions", async () => {
  const editor = create();
  const options = props(editor, { readOnly: true, draft: true, online: false, actions: [] });
  render(h(EditorMenubar, options));
  await openMenu("File");
  expect(screen.queryByRole("menuitem", { name: "From template…" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Save as template" })).toBeNull();
  expect(menuitem("Rename").hasAttribute("data-disabled")).toBe(true);
  expect(menuitem("Make a copy").hasAttribute("data-disabled")).toBe(true);
  key(screen.getByRole("menu"), "Escape");
  await openMenu("Edit");
  expect(menuitem("Paste Ctrl+V").hasAttribute("data-disabled")).toBe(true);
  await selectItem("Find and replace Ctrl+F");
  await openMenu("Tools");
  await selectItem("Word count Ctrl+Shift+C");
});

it("edits font family and point size with typing, bounds, steppers and reset", async () => {
  const editor = create();
  editor.commands.selectAll();
  const view = render(h("div", null, h(FontSelect, { editor }), h(FontSizeControl, { editor })));
  await chooseOption("Font family", "Georgia");
  expect(editor.getAttributes("textStyle").fontFamily).toBe("Georgia, serif");
  const size = screen.getByRole("spinbutton", { name: "Font size in points" }) as HTMLInputElement;
  fireEvent.change(size, { target: { value: "14" } });
  key(size, "Enter");
  expect(editor.getAttributes("textStyle").fontSize).toBe("14pt");
  view.rerender(h("div", null, h(FontSelect, { editor }), h(FontSizeControl, { editor })));
  // Pressing a size button keeps the text selection: the button never takes focus.
  for (const name of ["Increase font size", "Decrease font size"])
    expect(fireEvent.mouseDown(button(name))).toBe(false);
  fireEvent.click(button("Increase font size"));
  expect(editor.getAttributes("textStyle").fontSize).toBe("15pt");
  view.rerender(h("div", null, h(FontSelect, { editor }), h(FontSizeControl, { editor })));
  fireEvent.click(button("Decrease font size"));
  expect(editor.getAttributes("textStyle").fontSize).toBe("14pt");
  view.rerender(h("div", null, h(FontSelect, { editor }), h(FontSizeControl, { editor })));
  fireEvent.change(size, { target: { value: "120" } });
  fireEvent.blur(size);
  expect(size.value).toBe("14");
  fireEvent.change(size, { target: { value: "24" } });
  key(size, "Escape");
  expect(size.value).toBe("14");
  key(size, "a");
  fireEvent.blur(size);
  for (const value of ["6pt", "96pt"]) {
    editor.commands.setFontSize(value);
    view.rerender(h("div", null, h(FontSelect, { editor }), h(FontSizeControl, { editor })));
    expect(
      (value === "6pt" ? button("Decrease font size") : button("Increase font size")).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
    // A size button at its bound stays focusable for its tooltip but does nothing.
    fireEvent.click(value === "6pt" ? button("Decrease font size") : button("Increase font size"));
    expect(editor.getAttributes("textStyle").fontSize).toBe(value);
  }
});

it("shows the size a heading is drawn at, and steps from it", () => {
  const editor = create();
  const control = () => h("div", null, h(FontSizeControl, { editor }));
  const view = render(control());
  const size = screen.getByRole("spinbutton", { name: "Font size in points" }) as HTMLInputElement;
  expect(size.value).toBe("11");
  for (const [level, points] of [
    [1, "24"],
    [2, "18"],
    [3, "14"],
  ] as const) {
    editor.commands.setHeading({ level });
    view.rerender(control());
    expect(size.value).toBe(points);
  }
  editor.commands.selectAll();
  fireEvent.click(button("Increase font size"));
  expect(editor.getAttributes("textStyle").fontSize).toBe("15pt");
});

it("applies a typed size when the field is left, and lets focus go where it was sent", () => {
  const editor = create();
  editor.commands.selectAll();
  render(h(FontSizeControl, { editor }));
  const size = screen.getByRole("spinbutton", { name: "Font size in points" });
  const focus = vi.spyOn(editor.view, "focus");
  fireEvent.change(size, { target: { value: "13" } });
  fireEvent.blur(size);
  expect(editor.getAttributes("textStyle").fontSize).toBe("13pt");
  expect(focus).not.toHaveBeenCalled();
});

it("offers a labelled colour grid with arrows, Home/End, selection and Reset", async () => {
  const choose = vi.fn();
  const view = render(
    h(ColourGrid, { value: `rgb${"("}192, 0, 0)`, label: "Text colour", choose }),
  );
  expect(screen.getAllByRole("gridcell")).toHaveLength(12);
  const red = screen.getByRole("gridcell", { name: "Red" });
  expect(red.getAttribute("aria-selected")).toBe("true");
  await act(() => red.focus());
  key(red, "ArrowRight");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Orange");
  key(document.activeElement as Element, "ArrowDown");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Blue");
  key(document.activeElement as Element, "ArrowUp");
  key(document.activeElement as Element, "ArrowLeft");
  expect(document.activeElement).toBe(red);
  key(red, "Home");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Black");
  key(document.activeElement as Element, "End");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Light blue");
  key(document.activeElement as Element, "q");
  fireEvent.click(red);
  expect(choose).toHaveBeenLastCalledWith(`rgb${"("}192, 0, 0)`);
  fireEvent.click(button("Reset"));
  expect(choose).toHaveBeenLastCalledWith(null);
  key(screen.getByRole("grid"), "ArrowDown");
  view.rerender(h(ColourGrid, { value: null, label: "Highlight colour", choose }));
});

it("leaves focus where the person moved it when the colour picker closes from outside", async () => {
  const editor = create();
  document.body.append(editor.view.dom);
  const frame = () =>
    act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  function Picker() {
    const [open, setOpen] = useState(true);
    return h(
      "div",
      null,
      h("button", { type: "button" }, "Elsewhere"),
      h("button", { type: "button", onClick: () => setOpen(true) }, "Reopen"),
      open && h(ColourPopover, { editor, kind: "color", close: () => setOpen(false) }),
    );
  }
  const view = render(h(Picker));
  await vi.waitFor(() => expect(screen.queryByRole("grid")).not.toBeNull());
  const elsewhere = button("Elsewhere");
  await act(() => elsewhere.focus());
  await vi.waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
  await frame();
  await frame();
  expect(document.activeElement).toBe(elsewhere);
  // A keyboard close still returns to the document.
  fireEvent.click(button("Reopen"));
  await vi.waitFor(() => expect(screen.queryByRole("grid")).not.toBeNull());
  key(screen.getByRole("gridcell", { name: "Red" }), "Escape");
  await vi.waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
  await frame();
  await frame();
  expect(document.activeElement).toBe(editor.view.dom);
  view.unmount();
  editor.view.dom.remove();
});

it.each([
  "color",
  "backgroundColor",
] as const)("applies and resets %s from the palette", async (kind) => {
  const editor = create();
  editor.commands.selectAll();
  const close = vi.fn();
  const view = render(h(ColourPopover, { editor, kind, close }));
  fireEvent.click(screen.getByRole("gridcell", { name: "Red" }));
  expect(editor.getAttributes("textStyle")[kind]).toBe(`rgb${"("}192, 0, 0)`);
  expect(close).toHaveBeenCalled();
  fireEvent.click(button("Reset"));
  expect(editor.getAttributes("textStyle")[kind] ?? null).toBeNull();
  fireEvent.click(screen.getByRole("gridcell", { name: "Black" }));
  // Black text is the page's default ink; black highlight is an explicit colour.
  expect(editor.getAttributes("textStyle")[kind] ?? null).toBe(
    kind === "color" ? null : `rgb${"("}0, 0, 0)`,
  );
  key(document.activeElement as Element, "Escape");
  expect(close).toHaveBeenCalled();
  view.unmount();
});

it("counts the selection or document in a dialog and retains the typing-count preference", async () => {
  const editor = create();
  editor.commands.setTextSelection({ from: 1, to: 8 });
  const setPinned = vi.fn();
  const view = render(h(CountPopover, { editor, close: vi.fn(), pinned: false, setPinned }));
  expect(screen.getByRole("dialog", { name: "Word count" })).toBeDefined();
  expect(document.querySelector("dd")?.textContent).toBe("2");
  await chooseOption("Count scope", "Whole document");
  expect(document.querySelector("dd")?.textContent).toBe("3");
  fireEvent.click(screen.getByRole("checkbox", { name: "Show while typing" }));
  expect(setPinned).toHaveBeenCalledWith(true);
  view.unmount();
});

it("scales and reserves page geometry as content grows and bounds zoom to 50–200%", async () => {
  const view = render(h(PageCanvas, { zoom: 150, title: "A page" }, h("p", null, "Text")));
  const scale = view.container.querySelector(".docs-page-scale") as HTMLElement;
  expect(scale.style.getPropertyValue("--docs-zoom")).toBe("1.5");
  await act(() => {
    sizes[0]?.(
      [{ borderBoxSize: [{ blockSize: 1600 }] }] as unknown as ResizeObserverEntry[],
      {} as ResizeObserver,
    );
  });
  expect(scale.style.getPropertyValue("--docs-page-height")).toBe("1600px");
  await act(() => {
    sizes[0]?.([] as ResizeObserverEntry[], {} as ResizeObserver);
    sizes[0]?.(
      [{ borderBoxSize: [], contentRect: { height: 1000 } }] as unknown as ResizeObserverEntry[],
      {} as ResizeObserver,
    );
  });
  expect(scale.style.getPropertyValue("--docs-page-height")).toBe("1194px");
  view.rerender(h(PageCanvas, { zoom: 500, title: "" }, null));
  expect(scale.style.getPropertyValue("--docs-zoom")).toBe("2");
  view.rerender(h(PageCanvas, { zoom: 0, title: "" }, null));
  expect(scale.style.getPropertyValue("--docs-zoom")).toBe("0.5");
});

it("gives the page the light paper palette, which only a dark screen covers", () => {
  document.documentElement.classList.add("dark");
  const view = render(h(PageCanvas, { zoom: 100, title: "Paper" }, h("p", null, "Ink")));
  const page = screen.getByRole("article", { name: "Document page" });
  for (const token of tokens.filter((token) => token.category === "colour"))
    expect(page.style.getPropertyValue(token.name)).toBe(token.light);
  expect(page.style.getPropertyValue("--surface")).not.toBe(
    tokens.find((token) => token.name === "--surface")?.dark,
  );
  expect(page.style.getPropertyValue("--docs-paper-ink")).toBe(
    page.style.getPropertyValue("--foreground"),
  );
  expect(page.dataset.paper).toBeUndefined();
  view.rerender(h(PageCanvas, { zoom: 100, title: "Paper", light: true }, h("p", null, "Ink")));
  expect(page.dataset.paper).toBe("light");
  view.unmount();
  document.documentElement.classList.remove("dark");
});

it("takes every colour the page uses from the theme on a dark screen", () => {
  const css = readFileSync(resolve(process.cwd(), "src/apps/docs/components/docs.css"), "utf8");
  const rule = css.slice(css.indexOf('html.dark .docs-page:not([data-paper="light"]) {'));
  const dark = rule.slice(0, rule.indexOf("}"));
  // The text and the sheets use the same paper colour, even over a dark surround.
  const separate = css.slice(css.indexOf(".docs-page-scale[data-pages] > .docs-page {"));
  expect(separate.slice(0, separate.indexOf("}"))).toContain("background: var(--surface)");
  const sheets = separate.slice(separate.indexOf(".docs-page-scale[data-pages] .docs-sheets {"));
  expect(sheets.slice(0, sheets.indexOf("}"))).toContain("background: var(--docs-page-surround)");
  // Colours of the apps, projects and people are the same marks on any ground.
  const own = /^--(app|presence|project|rail|glyph)\b/;
  for (const { name, category } of tokens)
    if (category === "colour" && !own.test(name) && name !== "--background")
      expect(dark).toContain(`${name}: inherit !important;`);
});

it("marks chosen colours for the screen and leaves them out of the document's HTML", () => {
  const editor = create();
  const red = `rgb${"("}192, 0, 0)`;
  const html = `<p><span style="color: ${red}">Red</span> <span style="background-color: rgb${"("}255, 230, 120)">Lit</span> <span style="background-color: rgb${"("}255, 255, 255)">Pasted</span> <span style="font-size: 20pt">Big</span></p>`;
  editor.commands.setContent(html);
  const [ink, lit, pasted, big] = editor.view.dom.querySelectorAll<HTMLElement>("span");
  expect(ink?.style.getPropertyValue("--docs-ink")).toBe(red);
  expect(ink?.style.color).toBe(red);
  expect(lit?.dataset.docsFill).toBe("colour");
  expect(pasted?.dataset.docsFill).toBe("paper");
  expect({ ...big?.dataset }).toEqual({});
  expect(editor.getHTML()).toContain(`color: ${red}`);
  expect(editor.getHTML()).not.toContain("docs-");
});

it("offers separate sheets in supporting browsers and explains pageless view elsewhere", async () => {
  const editor = create();
  const setPageView = vi.fn();
  const menu = (supported: boolean) =>
    h(EditorMenubar, props(editor, { pageView: { view: "pageless", supported }, setPageView }));
  const view = render(menu(false));
  await openMenu("View");
  const pages = () => screen.getByRole("menuitemradio", { name: "Pages" });
  expect(pages().hasAttribute("data-disabled")).toBe(true);
  expect(screen.getByText("This browser can’t show separate pages yet.")).toBeTruthy();
  view.rerender(menu(true));
  expect(pages().hasAttribute("data-disabled")).toBe(false);
  fireEvent.click(pages());
  expect(setPageView).toHaveBeenCalledWith("pages");
});

it("keeps unavailable commands disabled while editing a footnote", async () => {
  const editor = create();
  render(h(EditorMenubar, props(editor, { note: create(), actions: [] })));
  await openMenu("Format");
  expect(menuitem("Paragraph styles").hasAttribute("data-disabled")).toBe(true);
  expect(menuitem("Text").hasAttribute("data-disabled")).toBe(false);
  await openSub("Text");
  expect(menuitem("Bold").hasAttribute("data-disabled")).toBe(true);
});

it("offers a light page in the View menu only while the suite is dark", async () => {
  const setLightPage = vi.fn();
  const options = props(create());
  const view = render(h(EditorMenubar, { ...options, setLightPage }));
  await openMenu("View");
  const choice = screen.getByRole("menuitemcheckbox", { name: "Light page" });
  expect(choice.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(choice);
  expect(setLightPage).toHaveBeenCalledWith(true);
  view.rerender(h(EditorMenubar, options));
  await openMenu("View");
  expect(screen.queryByRole("menuitemcheckbox", { name: "Light page" })).toBeNull();
});

it("passes the keys that move between controls on from the font size, except in a menu", () => {
  const moved = vi.fn();
  const field = (role: string) =>
    h(
      "div",
      { role, onKeyDown: (event: { key: string }) => moved(event.key) },
      h(TooltipProvider, null, h(FontSizeControl, { editor: create() })),
    );
  const view = render(field("toolbar"));
  const press = () => {
    moved.mockClear();
    const size = screen.getByRole("spinbutton", { name: "Font size in points" });
    for (const name of ["ArrowLeft", "ArrowRight", "Home", "End", "ArrowUp", "4", "Tab"])
      key(size, name);
    return moved.mock.calls.flat();
  };
  expect(press()).toEqual(["ArrowLeft", "ArrowRight", "Home", "End", "Tab"]);
  view.unmount();
  render(field("menu"));
  expect(press()).toEqual(["Tab"]);
});

it("keeps the default page height where ResizeObserver is unavailable", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const view = render(h(PageCanvas, { zoom: 100, title: "" }, h("p", null, "Text")));
  const scale = view.container.querySelector(".docs-page-scale") as HTMLElement;
  expect(scale.style.getPropertyValue("--docs-page-height")).toBe("1056px");
  expect(view.container.querySelector("h1")?.textContent).toBe("Untitled document");
  view.unmount();
});

it("disables File > Share for read-only documents with an accessible explanation", async () => {
  const options = props(create(), { readOnly: true });
  render(h(EditorMenubar, options));
  await openMenu("File");
  const share = menuitem("Share…");
  expect(share.getAttribute("aria-disabled")).toBe("true");
  const description = document.getElementById(share.getAttribute("aria-describedby") ?? "");
  expect(description?.textContent).toBe("Read-only documents cannot be shared.");
  expect(description?.classList.contains("su-sr-only")).toBe(true);
  fireEvent.click(share);
  expect(options.share).not.toHaveBeenCalled();
});

it("keeps one provenance marker on Drive's scoped sharing list styles", () => {
  const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
  const start = css.indexOf(
    "/* AUTHORED-BY Codex GPT-6.1: Drive's scope-aware sharing editor lists. */",
  );
  expect(start).toBeGreaterThanOrEqual(0);
  const sharingStyles = css.slice(start, css.indexOf(".drv-share-person {", start));
  expect(sharingStyles.match(/AUTHORED-BY/g)).toHaveLength(1);
});

it("keeps checklist checkboxes on the same flex row as their text, including node views without data-type", () => {
  const css = readFileSync(resolve(process.cwd(), "src/apps/docs/components/docs.css"), "utf8");
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const editor = create();
  const page = document.createElement("div");
  page.className = "docs-page";
  document.body.append(page);
  page.append(editor.view.dom);
  editor.commands.setContent(
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Inline task</p></li></ul>',
  );
  const item = page.querySelector("li") as HTMLElement;
  item.removeAttribute("data-type");
  expect(getComputedStyle(item).display).toBe("flex");
  expect(item.querySelector(":scope > label input[type=checkbox]")).not.toBeNull();
  expect(item.querySelector(":scope > div > p")?.textContent).toBe("Inline task");
  style.remove();
  page.remove();
});

it("keeps toolbar controls in order and moves them into More at narrow widths", async () => {
  const editor = create();
  editor.commands.selectAll();
  const options = props(editor);
  const setZoom = vi.fn();
  const print = vi.fn();
  const view = render(
    h(
      TooltipProvider,
      null,
      h(EditorToolbar, {
        editor,
        actions: options.actions,
        mac: false,
        online: true,
        zoom: 100,
        setZoom,
        print,
      }),
    ),
  );
  await act(() => {
    sizes[0]?.([{ contentRect: { width: 1800 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  });
  const toolbar = screen.getByRole("toolbar");
  const labels = [...toolbar.querySelectorAll("button,select,input")].map((control) =>
    control.getAttribute("aria-label"),
  );
  expect(labels.slice(0, 6)).toEqual([
    "Undo",
    "Redo",
    "Print",
    "Zoom",
    "Block type",
    "Font family",
  ]);
  await chooseOption("Zoom", "150%");
  expect(setZoom).toHaveBeenCalledWith(150);
  fireEvent.click(button("Print"));
  expect(print).toHaveBeenCalled();
  fireEvent.click(button("Bold"));
  expect(editor.isActive("bold")).toBe(true);
  fireEvent.click(button("Increase indent"));
  fireEvent.click(button("Decrease indent"));
  fireEvent.click(button("Text colour"));
  fireEvent.click(screen.getByRole("gridcell", { name: "Red" }));
  expect(editor.getAttributes("textStyle").color).toBe(`rgb${"("}192, 0, 0)`);
  await act(() => {
    sizes[0]?.([{ contentRect: { width: 260 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  });
  expect(screen.queryByRole("combobox", { name: "Font family" })).toBeNull();
  // A phone keeps Block type on the bar: print and zoom are the first to move into More.
  expect(screen.getByRole("combobox", { name: "Block type" })).toBeDefined();
  expect(screen.queryByRole("combobox", { name: "Zoom" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  await act(() => {
    sizes[0]?.([{ contentRect: { width: 100 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  });
  // Even the narrowest bar can take back a slip and change the paragraph's style.
  expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
  expect(screen.getByRole("combobox", { name: "Block type" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
  await act(() => {
    sizes[0]?.([{ contentRect: { width: 260 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  });
  const more = button("More formatting");
  await act(() => more.focus());
  key(more, "Enter");
  await vi.waitFor(() =>
    expect(screen.queryByRole("menuitem", { name: "Font family" })).not.toBeNull(),
  );
  await openSub("Font family");
  await selectItem("Georgia");
  expect(editor.getAttributes("textStyle").fontFamily).toBe("Georgia, serif");
  // Digits typed into the overflow font-size field stay in it instead of driving the
  // submenu's typeahead to the "10" item.
  await act(() => more.focus());
  key(more, "Enter");
  await vi.waitFor(() =>
    expect(screen.queryByRole("menuitem", { name: "Font size" })).not.toBeNull(),
  );
  await openSub("Font size");
  const field = screen.getByRole("spinbutton", { name: "Font size in points" });
  await act(() => field.focus());
  key(field, "1");
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "13" } });
  key(field, "Enter");
  expect(editor.getAttributes("textStyle").fontSize).toBe("13pt");
  view.unmount();
});

it("gives a selected page break its own line on screen while print adds no ink", () => {
  const css = readFileSync(resolve(process.cwd(), "src/apps/docs/components/docs.css"), "utf8");
  const printed = css.match(/\.docs-page-break\s*\{[^{}]*break-after:\s*page;[^{}]*\}/u)?.[0];
  expect(printed).toContain("visibility: hidden");
  const shown = css.match(/\.docs-page-scale\[data-pages\] \.docs-page-break\s*\{[^{}]+\}/u)?.[0];
  expect(shown).toContain("break-after: column");
  expect(shown).not.toMatch(/height:\s*0/);
  expect(css).not.toMatch(
    /\.docs-page-scale\[data-pages\] \.docs-page-break::before\s*\{[^{}]*position:\s*absolute/u,
  );
});
