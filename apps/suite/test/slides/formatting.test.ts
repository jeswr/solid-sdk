// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { afterEach, expect, it } from "vitest";
import { SlideText } from "../../src/apps/slides/lib/text/document";
import { slideTextExtensions } from "../../src/apps/slides/lib/text/extensions";
import {
  linkAddress,
  setLink,
  setTextStyle,
  type TextStyle,
  textStyle,
  typeOverAll,
} from "../../src/apps/slides/lib/text/formatting";
import "../drive-ui-dom";

let editor: Editor;
function open(markdown: string) {
  editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: slideTextExtensions(),
  });
  const text = new SlideText(editor.schema);
  editor.commands.setContent({
    type: "doc",
    content: text.read(markdown).map((node) => node.toJSON()),
  });
  editor.commands.setTextSelection(2);
  return () => text.write(editor.state.doc);
}
afterEach(() => {
  editor?.destroy();
  document.body.innerHTML = "";
});

it("changes the style of the text at the cursor, and back", () => {
  const markdown = open("Words");
  const steps: [TextStyle, string][] = [
    ["h1", "# Words"],
    ["h3", "### Words"],
    ["blockquote", "> Words"],
    ["h2", "## Words"],
    ["codeBlock", "```\nWords\n```"],
    ["paragraph", "Words"],
    ["blockquote", "> Words"],
    ["paragraph", "Words"],
  ];
  expect(textStyle(editor)).toBe("paragraph");
  for (const [style, written] of steps) {
    setTextStyle(editor, style);
    expect(textStyle(editor)).toBe(style);
    expect(markdown()).toBe(written);
    setTextStyle(editor, style);
    expect(markdown()).toBe(written);
  }
});
it("understands the addresses people type", () => {
  const cases: [string, string | undefined][] = [
    ["https://example.org/a", "https://example.org/a"],
    [" example.org ", "https://example.org"],
    ["example.org:8080/x", "https://example.org:8080/x"],
    ["localhost:3000", "https://localhost:3000"],
    ["sam@example.org", "mailto:sam@example.org"],
    ["mailto:sam@example.org", "mailto:sam@example.org"],
    ["javascript:alert(1)", undefined],
    ["data:text/html,x", undefined],
    ["two words", undefined],
    ["", undefined],
    ["word", undefined],
    ["https://", undefined],
  ];
  for (const [typed, address] of cases) expect(linkAddress(typed), typed).toBe(address);
});
it("links the selected words, changes that link, or adds the address where the cursor is", () => {
  const markdown = open("Our site");
  editor.commands.setTextSelection({ from: 5, to: 9 });
  setLink(editor, "https://example.org");
  expect(markdown()).toBe("Our [site](https://example.org)");
  editor.commands.setTextSelection(7);
  setLink(editor, "https://example.com");
  expect(markdown()).toBe("Our [site](https://example.com)");
  editor.commands.setTextSelection(1);
  setLink(editor, "https://example.net", "example.net");
  expect(markdown()).toBe("[example.net](https://example.net)Our [site](https://example.com)");
  editor.commands.insertContent(" ");
  setLink(editor, "https://a.example");
  expect(markdown()).toContain("<https://a.example>");
});
it("shows what the editor can't change as the slide does, sanitised, and never its scripts", () => {
  const table = "| a | b |\n|---|---|\n| 1 | 2 |";
  const html = '<img src=x onerror="alert(1)">';
  const markdown = open(`${table}\n\n${html}`);
  const blocks = [...editor.view.dom.querySelectorAll<HTMLElement>("[data-sld-verbatim]")];
  expect(blocks).toHaveLength(2);
  expect(blocks[0]?.textContent).toContain("1");
  expect(blocks[1]?.querySelector("img")).toBeNull();
  // Nothing of it can be shown, so its source is.
  expect(blocks[1]?.textContent).toBe(html);
  expect(blocks[0]?.contentEditable).toBe("false");
  expect(markdown()).toBe(`${table}\n\n${html}`);
  expect(editor.getHTML()).toContain("data-sld-verbatim");
  // Pasted HTML can't make one.
  editor.commands.setContent('<div data-sld-verbatim="">x</div>');
  expect(editor.getJSON().content?.[0]?.type).toBe("paragraph");
});
it("keeps the style of the text when all of it is typed over", () => {
  const cases: [string, string | undefined][] = [
    ["**Old words** and more", "**N**"],
    ["**Old words**\n\n- one\n- two", "**N**"],
    // Plain text, a list and an empty slide need nothing special.
    ["Old words", undefined],
    ["- **one**", undefined],
    ["", undefined],
  ];
  for (const [before, after] of cases) {
    const markdown = open(before);
    expect(typeOverAll(editor.state, "N")).toBeUndefined();
    editor.commands.selectAll();
    const change = typeOverAll(editor.state, "N");
    if (change) editor.view.dispatch(change);
    expect(change && markdown()).toBe(after);
    editor.destroy();
  }
});
