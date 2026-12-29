// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import userEvent from "../../../packages/suite-ui/node_modules/@testing-library/user-event";
import { LinkPopover } from "../src/apps/docs/components/editor-popovers";
import { LinkBubble } from "../src/apps/docs/components/link-bubble";
import { baseExtensions } from "../src/apps/docs/editor/extensions";

const editors: Editor[] = [];
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(window.Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  });
  Object.defineProperty(window.Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
function open(content: string) {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({ element, extensions: baseExtensions(vi.fn()), content });
  editors.push(editor);
  return editor;
}
const press = (editor: Editor, key: string, shiftKey = false) => {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
};
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
async function fill(input: HTMLInputElement, value: string) {
  await userEvent.clear(input);
  await userEvent.type(input, value);
}
const submit = () => userEvent.click(screen.getByRole("button", { name: "Apply link" }));
const LINKED = '<p>See <a href="https://a.test/">the list</a> now</p>';

it("edits the words and address of the link round the caret", async () => {
  const editor = open(LINKED);
  editor.commands.setTextSelection(8);
  const close = vi.fn();
  render(h(LinkPopover, { editor, close }));
  expect(field("Text to display").value).toBe("the list");
  await fill(field("Text to display"), "our list");
  await fill(field("Link address"), "https://b.test/");
  await submit();
  expect(editor.getText()).toBe("See our list now");
  expect(editor.getHTML()).toContain('href="https://b.test/"');
  expect(close).toHaveBeenCalled();
});
it("changes only the address when the words stay the same", async () => {
  const editor = open('<p><a href="https://a.test/"><strong>Bold</strong> words</a></p>');
  editor.commands.setTextSelection(3);
  render(h(LinkPopover, { editor, close: vi.fn() }));
  await fill(field("Link address"), "https://b.test/");
  await submit();
  expect(editor.getHTML()).toContain("<strong>Bold</strong>");
  expect(editor.getHTML()).not.toContain("a.test");
});
it("uses the address as the words of a new link that is given none", async () => {
  const editor = open("<p></p>");
  render(h(LinkPopover, { editor, close: vi.fn() }));
  await fill(field("Link address"), "https://b.test/x");
  await submit();
  expect(editor.getText()).toBe("https://b.test/x");
  expect(editor.getHTML()).toContain('href="https://b.test/x"');
});
it("shows where the link at the caret goes, and removes it", async () => {
  const editor = open(LINKED);
  editor.commands.setTextSelection(8);
  const edit = vi.fn();
  render(h(LinkBubble, { editor, edit }));
  act(() => {
    editor.view.dom.focus();
    editor.commands.setTextSelection(9);
  });
  const bubble = await screen.findByRole("toolbar", { name: "Link" });
  expect(bubble.querySelector("a")?.href).toBe("https://a.test/");
  expect(bubble.querySelector("a")?.rel).toBe("noopener noreferrer");
  const button = (name: string) => bubble.querySelector(`[aria-label="${name}"]`) as HTMLElement;
  await userEvent.click(button("Edit link"));
  expect(edit).toHaveBeenCalled();
  await userEvent.click(button("Remove link"));
  expect(editor.getHTML()).toBe("<p>See the list now</p>");
});
it("adds a row when Tab leaves the last cell, and stays in the table going back", () => {
  const editor = open("<table><tr><td>A</td><td>B</td></tr></table>");
  editor.commands.setTextSelection(4);
  expect(press(editor, "Tab", true)).toBe(true);
  expect(press(editor, "Tab")).toBe(true);
  expect(editor.view.dom.querySelectorAll("tr")).toHaveLength(1);
  expect(press(editor, "Tab")).toBe(true);
  expect(editor.view.dom.querySelectorAll("tr")).toHaveLength(2);
  editor.commands.insertContent("C");
  expect(editor.view.dom.querySelectorAll("td")[2]?.textContent).toBe("C");
});
it("keeps Tab inside a list whose first item cannot go deeper", () => {
  for (const content of [
    "<ul><li><p>One</p></li></ul>",
    '<ul data-type="taskList"><li data-checked="false"><p>One</p></li></ul>',
  ]) {
    const editor = open(content);
    editor.commands.setTextSelection(4);
    expect(press(editor, "Tab")).toBe(true);
    expect(editor.getText()).toContain("One");
  }
  const plain = open("<p>One</p>");
  plain.commands.setTextSelection(2);
  expect(press(plain, "Tab")).toBe(false);
});
