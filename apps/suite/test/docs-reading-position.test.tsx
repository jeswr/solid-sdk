// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OutlinePane } from "../src/apps/docs/components/outline-pane";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { goToPage, outlineRows } from "../src/apps/docs/editor/outline";
import { pagesShown } from "../src/apps/docs/lib/editor/sheets";

const editors: Editor[] = [];
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
  document.getElementById("main-content")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole("button", { name });
function report(editable = true) {
  const main = document.body.appendChild(document.createElement("main"));
  main.id = "main-content";
  const element = main.appendChild(document.createElement("div"));
  const editor = new Editor({
    element,
    extensions: baseExtensions(fetch),
    editable,
    content: "<h1>Guide</h1><h2></h2><h2>Tour</h2><h3>Quay</h3><p>Water</p><h1>Map</h1>",
  });
  editors.push(editor);
  vi.spyOn(main, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 1000, 800));
  let offset = 0;
  for (const [index, node] of editor.view.dom.querySelectorAll("h1,h2,h3").entries())
    vi.spyOn(node, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, index * 150 + 75 - offset, 600, 36),
    );
  const caret = vi.spyOn(editor.view, "coordsAtPos").mockImplementation(() => ({
    top: 80 - offset,
    bottom: 95 - offset,
    left: 80,
    right: 81,
  }));
  const view = render(
    <TooltipProvider>
      <OutlinePane editor={editor} close={vi.fn()} />
    </TooltipProvider>,
  );
  const nav = within(view.getByRole("navigation", { name: "Document outline" }));
  return {
    editor,
    nav,
    caret,
    scroll: (value: number) => {
      offset = value;
      fireEvent.scroll(main);
    },
    current: () => view.container.querySelector("[aria-current=location]")?.textContent,
  };
}

it("a visible choice identifies its page even when the middle of the window is on a different sheet", () => {
  const scale = document.createElement("div");
  scale.dataset.pages = "800";
  const text = scale.appendChild(document.createElement("div"));
  text.style.width = "800px";
  vi.spyOn(text, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -160, 800, 2100));
  vi.stubGlobal("innerHeight", 800);
  expect(pagesShown(text)).toEqual({ page: 1, total: 3 });
  expect(pagesShown(text, 705)).toEqual({ page: 2, total: 3 });
});

it("the current section follows a visible selection and then the text at the top as the document scrolls", async () => {
  const view = report();
  await vi.waitFor(() => expect(view.current()).toBe("Guide"));
  view.scroll(300);
  await vi.waitFor(() => expect(view.current()).toBe("Tour"));
  view.caret.mockReturnValue({ top: 398, bottom: 416, left: 10, right: 11 });
  act(() => view.editor.commands.setTextSelection(view.editor.state.doc.content.size - 1));
  await vi.waitFor(() => expect(view.current()).toBe("Map"));
});

it.each([
  true,
  false,
])("filtering a folded section finds its heading across empty headings without editing the text (editable=%s)", async (editable) => {
  const { nav, editor } = report(editable);
  const before = editor.getJSON();
  const filter = screen.getByRole("searchbox", { name: "Find a heading" });
  fireEvent.click(button("Collapse Tour"));
  expect(nav.queryByRole("button", { name: "Quay" })).toBeNull();
  fireEvent.change(filter, { target: { value: "QUA" } });
  expect(nav.getByRole("button", { name: "Quay" })).toBeTruthy();
  fireEvent.keyDown(filter, { key: "Enter", isComposing: true });
  expect(editor.state.selection.$from.parent.textContent).toBe("Guide");
  fireEvent.keyDown(filter, { key: "Enter" });
  await vi.waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  expect(editor.state.selection.$from.parent.textContent).toBe("Quay");
  expect(nav.getByRole("button", { name: "Quay" })).toBeTruthy();
  expect(editor.getJSON()).toEqual(before);
});

it("a changing heading updates a filtered outline in place", async () => {
  const { editor, nav } = report();
  const filter = screen.getByRole("searchbox", { name: "Find a heading" });
  fireEvent.change(filter, { target: { value: "New" } });
  expect(nav.getByText("No matching headings")).toBeTruthy();
  act(() => editor.commands.insertContentAt(1, "New "));
  expect(await nav.findByRole("button", { name: "New Guide" })).toBeTruthy();
  expect(filter).toHaveProperty("value", "New");
});

it("the heading tree keeps skipped levels, duplicate titles and the original empty-heading offsets", () => {
  const headings = [
    { text: "Tour", index: 1, level: 2 },
    { text: "End", index: 2, level: 3 },
    { text: "Map", index: 4, level: 1 },
    { text: "End", index: 5, level: 3 },
  ];
  const tree = outlineRows(headings, "");
  expect(tree.map(({ text }) => text)).toEqual(["Tour", "Map"]);
  expect(tree.map(({ children }) => children[0]?.parent)).toEqual([1, 4]);
  expect(outlineRows(headings, "END").map(({ index }) => index)).toEqual([2, 5]);
});

it("page navigation places the caret at the start of the new sheet inside a long paragraph", async () => {
  const main = document.body.appendChild(document.createElement("main"));
  main.id = "main-content";
  main.tabIndex = -1;
  const scale = main.appendChild(document.createElement("div"));
  scale.className = "docs-page-scale";
  const paper = scale.appendChild(document.createElement("div"));
  paper.className = "docs-sheet";
  const next = scale.appendChild(document.createElement("div"));
  next.className = "docs-sheet";
  const editor = new Editor({
    element: scale.appendChild(document.createElement("div")),
    extensions: baseExtensions(fetch),
    content: "<p>Start here</p>",
  });
  editors.push(editor);
  vi.spyOn(main, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 500));
  vi.spyOn(next, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 150, 800, 200));
  vi.spyOn(
    editor.view.dom.querySelector("p") as HTMLElement,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, 50, 600, 170));
  vi.spyOn(editor.view, "coordsAtPos").mockImplementation((position) => {
    const top = position < 7 ? 60 : 190;
    return { top, bottom: top + 20, left: 30, right: 30 };
  });
  goToPage(editor, 2);
  expect(editor.state.selection.from).toBe(7);
  await vi.waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  goToPage(editor, 1);
  expect(document.activeElement).toBe(main);
  expect(editor.getText()).toBe("Start here");
});
