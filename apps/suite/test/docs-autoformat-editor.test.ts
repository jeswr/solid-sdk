// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import { autoformatKey } from "../src/apps/docs/editor/autoformat";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import { suggestionKey } from "../src/apps/docs/lib/editor/suggestions";

const editors: Editor[] = [];
function editor(content = "<p></p>", collaborative = false) {
  const e = new Editor({
    extensions: collaborative ? editorExtensions(new Doc(), vi.fn()) : baseExtensions(vi.fn()),
    ...(collaborative ? {} : { content }),
  });
  editors.push(e);
  e.commands.focus("end");
  return e;
}
/** Feed characters through ProseMirror's text input pipeline, as typing does. */
function type(e: Editor, text: string) {
  for (const char of Array.from(text)) {
    const { from, to } = e.state.selection;
    const handled = e.view.someProp("handleTextInput", (handle) =>
      handle(e.view, from, to, char, () => e.state.tr.insertText(char, from, to)),
    );
    if (!handled) e.view.dispatch(e.state.tr.insertText(char, from, to));
  }
}
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy();
});

it("replaces typographic sequences as they are typed", () => {
  const e = editor();
  type(e, 'a -- b... (c) -> "quoted" it\'s 1/2 x');
  expect(e.getText()).toBe("a – b… © → “quoted” it’s ½ x");
});

it("keeps the caret after the replacement and marks the transaction", () => {
  const e = editor("<p>wait..</p>");
  const seen: unknown[] = [];
  e.on("transaction", ({ transaction }) => seen.push(transaction.getMeta(autoformatKey)));
  type(e, ".");
  expect(e.getText()).toBe("wait…");
  expect(e.state.selection.from).toBe(6);
  expect(seen).toEqual([undefined, "ellipsis"]);
});

it("replaces a selection with the typed character before formatting", () => {
  const e = editor("<p>a--XYZ</p>");
  e.commands.setTextSelection({ from: 4, to: 7 });
  type(e, "-");
  expect(e.getText()).toBe("a—");
});

it("never formats inside code blocks or inline code", () => {
  const block = editor("<pre><code>a</code></pre>");
  type(block, '--- "x" ...');
  expect(block.getText().trim()).toBe('a--- "x" ...');

  const inline = editor("<p><code>a--</code></p>");
  type(inline, "-");
  expect(inline.getText()).toBe("a---");

  const stored = editor("<p>a</p>");
  stored.commands.toggleCode();
  type(stored, "...");
  expect(stored.getText()).toBe("a...");

  // Plain text typed straight after code must not swallow the code's characters.
  const after = editor("<p><code>a--</code></p>");
  after.commands.unsetCode();
  after.view.dispatch(after.state.tr.setStoredMarks([]));
  type(after, "-");
  expect(after.getText()).toBe("a---");
});

it("leaves the horizontal rule shortcut and other input rules alone", () => {
  const rule = editor();
  type(rule, "---");
  expect(rule.getHTML()).toContain("<hr");
  expect(rule.getText()).not.toContain("—");

  const list = editor();
  type(list, "- item");
  expect(list.getHTML()).toContain("<ul");

  const bold = editor();
  type(bold, "**1/2** ok");
  expect(bold.getHTML()).toContain("<strong>");
});

it("ignores multi-character input, compositions and malformed text", () => {
  const e = editor("<p>a..</p>");
  const { from } = e.state.selection;
  const handle = (text: string) =>
    e.view.someProp("handleTextInput", (h) =>
      h(e.view, from, from, text, () => e.state.tr.insertText(text, from, from)),
    );
  expect(handle("..")).toBeFalsy();
  Object.defineProperty(e.view, "composing", { configurable: true, value: true });
  expect(handle(".")).toBeFalsy();
  Object.defineProperty(e.view, "composing", { configurable: true, value: false });
  const lone = editor("<p>a\ud800..</p>");
  type(lone, ".");
  expect(lone.getText()).toBe("a\ud800...");
  // A range that spans blocks is left to the default handler.
  const two = editor("<p>a..</p><p>b</p>");
  expect(
    two.view.someProp("handleTextInput", (h) =>
      h(two.view, 4, 7, ".", () => two.state.tr.insertText(".", 4, 7)),
    ),
  ).toBeFalsy();
});

it("restores exactly what was typed with a single undo", () => {
  const e = editor("", true);
  type(e, "wait...");
  expect(e.getText()).toBe("wait…");
  e.commands.undo();
  expect(e.getText()).toBe("wait...");
  e.commands.redo();
  expect(e.getText()).toBe("wait…");
});

it("tracks the replacement as a suggestion in suggesting mode", () => {
  const e = editor("<p>wait..</p>");
  e.view.dispatch(e.state.tr.setMeta(suggestionKey, { enabled: true, author: "alice" }));
  type(e, ".");
  const html = e.getHTML();
  expect(html).toContain("…");
  expect(html).toContain("data-suggestion");
  // Text another author marked as deleted is never rewritten.
  const deleted = editor(
    '<p>a<del data-suggestion-id="s1" data-suggestion-author="bob" data-suggestion-date="2026-01-01T00:00:00.000Z">--</del></p>',
  );
  type(deleted, "-");
  expect(deleted.getText()).toBe("a---");
});
