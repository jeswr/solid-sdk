// AUTHORED-BY Claude Opus 5.6
import { TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { SlideText } from "../../src/apps/slides/lib/text/document";
import { linesInCells, slideTextExtensions } from "../../src/apps/slides/lib/text/extensions";
import {
  insertTable,
  linkAddress,
  setLink,
  setTextStyle,
  TABLE_ACTIONS,
  type TextStyle,
  textStyle,
  typeOverAll,
} from "../../src/apps/slides/lib/text/formatting";
import "../drive-ui-dom";

// Not among the globals the shared harness sets up.
const { DOMParser, HTMLAnchorElement } = window as Window & typeof globalThis;
Object.assign(globalThis, { DOMParser, HTMLAnchorElement });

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
  const table = "| a | <i>b</i> |\n|---|---|\n| 1 | 2 |";
  const html = '<img src=x onerror="alert(1)">';
  const words = "One <u>under</u>";
  const markdown = open(`${table}\n\n${html}\n\n${words}`);
  const blocks = [...editor.view.dom.querySelectorAll<HTMLElement>("[data-sld-verbatim]")];
  expect(blocks).toHaveLength(3);
  expect(blocks[0]?.querySelectorAll("tr")).toHaveLength(2);
  expect(blocks[2]?.textContent?.trim()).toBe("One under");
  expect(blocks[1]?.querySelector("img")).toBeNull();
  // Nothing of it can be shown, so its source is.
  expect(blocks[1]?.textContent).toBe(html);
  expect(blocks[0]?.contentEditable).toBe("false");
  expect(markdown()).toBe(`${table}\n\n${html}\n\n${words}`);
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

const EMPTY = "|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |";
it("adds a table under the line being typed, or in place of an empty one", () => {
  let markdown = open("- one\n- two\n\nLast");
  // Nobody has clicked in the text yet, so the table goes under all of it.
  insertTable(editor);
  expect(markdown()).toBe(`- one\n- two\n\nLast\n\n${EMPTY}`);
  expect(editor.isActive("tableHeader")).toBe(true);
  editor.commands.insertContent("Item");
  expect(markdown()).toContain("| Item |  |  |");
  editor.destroy();

  markdown = open("- one\n- two\n\nLast");
  editor.commands.focus(4);
  vi.spyOn(editor, "isFocused", "get").mockReturnValue(true);
  insertTable(editor);
  expect(markdown()).toBe(`- one\n- two\n\n${EMPTY}\n\nLast`);
  // From inside a table the new one goes under it, not into it.
  insertTable(editor);
  expect(markdown()).toBe(`- one\n- two\n\n${EMPTY}\n\n${EMPTY}\n\nLast`);
  editor.commands.selectAll();
  insertTable(editor);
  expect(markdown().endsWith(`Last\n\n${EMPTY}`)).toBe(true);
  editor.destroy();

  markdown = open("");
  insertTable(editor);
  expect(markdown()).toBe(EMPTY);
  expect(editor.state.doc.childCount).toBe(1);
});
it("adds and deletes rows and columns around the cursor", () => {
  const act = (label: string) => TABLE_ACTIONS.find(([name]) => name === label)?.[1](editor);
  const markdown = open("| a | b |\n| --- | --- |\n| c | d |");
  const at = (text: string) =>
    editor.state.doc.descendants((node, position) => {
      if (node.text === text) editor.commands.setTextSelection(position);
    });
  at("c");
  act("Add row above");
  expect(markdown()).toBe("| a | b |\n| --- | --- |\n|  |  |\n| c | d |");
  at("c");
  act("Add row below");
  expect(markdown().split("\n")).toHaveLength(5);
  at("c");
  act("Add column left");
  expect(markdown().split("\n")[3]).toBe("|  | c | d |");
  at("c");
  act("Add column right");
  expect(markdown().split("\n")[3]).toBe("|  | c |  | d |");
  act("Delete row");
  expect(markdown()).not.toContain("c");
  at("b");
  act("Delete column");
  expect(markdown().split("\n")[0]).toBe("|  | a |  |");
  act("Delete table");
  expect(markdown()).toBe("");
});
/** Each row's cells in the editor: `#` for a heading, and which side its words are on. */
const looks = () => {
  const rows: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "tableRow") rows.push("");
    if (node.type.name === "tableHeader" || node.type.name === "tableCell")
      rows[rows.length - 1] +=
        `[${node.type.name === "tableHeader" ? "#" : ""}${node.textContent}${node.attrs.align ? ` ${node.attrs.align}` : ""}]`;
  });
  return rows;
};
const act = (label: string) => TABLE_ACTIONS.find(([name]) => name === label)?.[1](editor);
it("shows a changed table as its slide will", () => {
  // The heading used to stay with its old row, and new cells took no side, until reopened.
  const markdown = open("| a | b |\n| --- | --: |\n| c | d |");
  editor.commands.setTextSelection(4);
  act("Add row above");
  expect(looks()).toEqual(["[#][# right]", "[a][b right]", "[c][d right]"]);
  expect(markdown().split("\n")[0]).toBe("|  |  |");
  editor.commands.setTextSelection(4);
  act("Delete row");
  expect(looks()).toEqual(["[#a][#b right]", "[c][d right]"]);
  act("Delete row");
  expect(looks()).toEqual(["[#c][#d right]"]);
  expect(markdown()).toBe("| c | d |\n| --- | --: |");
});
it.each([
  "Delete row",
  "Delete column",
])("%s takes the table when nothing would be left", (label) => {
  const markdown = open("Before\n\n| a |\n| --- |");
  editor.commands.setTextSelection(12);
  act(label);
  expect(markdown()).toBe("Before");
});
const paste = (html: string) => editor.view.pasteHTML(html, new Event("paste") as ClipboardEvent);
it("pastes tab-separated cells as an editable table on the slide or within another table", () => {
  const pasteCells = (text: string) => {
    const event = Object.assign(new Event("paste"), {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
    });
    editor.view.pasteText(text, event as unknown as ClipboardEvent);
  };
  const markdown = open("");
  pasteCells("Item\tCost\r\nRope\t40");
  expect(looks()).toEqual(["[#Item][#Cost]", "[Rope][40]"]);
  editor.commands.setTextSelection(4);
  pasteCells("What\tAmount\nLamp\t12");
  expect(markdown()).toBe("| What | Amount |\n| --- | --- |\n| Lamp | 12 |");
});
it("uses ordinary text paste for words that do not form a range", () => {
  const markdown = open("");
  const text = "No columns here";
  editor.view.pasteText(
    text,
    Object.assign(new Event("paste"), {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
    }) as unknown as ClipboardEvent,
  );
  expect(markdown()).toBe(text);
  expect(looks()).toEqual([]);
});
it("keeps tabs in a code block as text", () => {
  open("```\nwords\n```");
  const data = { getData: () => "1\t2\n3\t4" };
  editor.view.pasteText(
    "1\t2\n3\t4",
    Object.assign(new Event("paste"), { clipboardData: data }) as unknown as ClipboardEvent,
  );
  expect(looks()).toEqual([]);
  expect(editor.state.doc.textContent).toContain("1\t2");
});
it("pastes a table as a table, whatever its cells hold", () => {
  // It used to arrive as "ItemCostRope40", all in one line.
  let markdown = open("");
  paste("<table><tr><td>Item</td><td>Cost</td></tr><tr><td>Rope</td><td>40</td></tr></table>");
  expect(markdown()).toBe("| Item | Cost |\n| --- | --- |\n| Rope | 40 |");
  editor.destroy();

  markdown = open("");
  paste(
    '<table><tr><td><h2>Item</h2></td><td colspan="2"><b>Cost</b></td></tr><tr><td><ul><li>Rope<ul><li>long</li></ul></li><li></li><li><p>Net</p></li></ul></td><td><table><tr><td>1</td><td>2</td></tr></table></td><td><blockquote>said</blockquote></td></tr></table>',
  );
  expect(markdown()).toBe(
    "| Item | **Cost** |  |\n| --- | --- | --- |\n| • Rope<br>• long<br>•<br>• Net | 1<br>2 | said |",
  );
  const plain = "<ul><li>One</li></ul>";
  expect(linesInCells(plain)).toBe(plain);
});
it("keeps a list, a heading or lines pasted into a cell inside that cell", () => {
  const markdown = open("| a | b |\n| --- | --- |\n| c | d |");
  editor.commands.setTextSelection(4);
  paste("<ul><li>One</li><li>Two<ul><li>Deep</li></ul></li></ul>");
  expect(markdown()).toBe("| • One<br>• Two<br>• Deepa | b |\n| --- | --- |\n| c | d |");
  paste("<h2>Big</h2>");
  expect(markdown()).toContain("Deep Biga".replace(" ", ""));
  // A rule has no words to put in a cell. Whole cells replace whole cells.
  paste("<table><tr><td>x</td><td>y</td></tr></table>");
  expect(markdown()).toBe("| x | y |\n| --- | --- |\n| c | d |");
});
it("reads a pasted cell's span only as far as a table can sensibly go", () => {
  open("");
  const width = (span: string) => {
    paste(`<table><tr><td colspan="${span}">a</td><td>b</td></tr></table>`);
    const first = editor.state.doc.firstChild?.firstChild?.firstChild?.attrs.colspan;
    editor.commands.clearContent();
    return first;
  };
  expect(["2", "1000000000", "-3", "x", "1.5"].map(width)).toEqual([2, 50, 1, 1, 1]);
});
it("leaves a way to write above a table that opens the text, and below one that ends it", () => {
  const markdown = open("| a | b |\n| --- | --- |\n| c | d |");
  const end = vi.spyOn(editor.view, "endOfTextblock").mockReturnValue(true);
  const press = (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
  };
  const blocks = () => editor.state.doc.content.content.map((node) => node.type.name);
  const cell = (text: string) =>
    editor.state.doc.descendants((node, position) => {
      if (node.text === text) editor.commands.setTextSelection(position);
    });
  cell("a");
  // Neither the edge of the table, nor a plain key.
  press("ArrowDown");
  press("Enter");
  press("ArrowUp", { shiftKey: true });
  expect(blocks()).toEqual(["table"]);
  cell("d");
  press("ArrowUp");
  cell("d");
  end.mockReturnValueOnce(false);
  press("ArrowDown");
  expect(blocks()).toEqual(["table"]);
  press("ArrowDown");
  expect(blocks()).toEqual(["table", "paragraph"]);
  editor.commands.insertContent("Below");
  // Now there is text below, the arrow only moves there.
  cell("d");
  press("ArrowDown");
  expect(blocks()).toEqual(["table", "paragraph"]);
  cell("Below");
  press("ArrowUp");
  cell("a");
  press("ArrowUp");
  editor.commands.insertContent("Above");
  expect(markdown()).toBe("Above\n\n| a | b |\n| --- | --- |\n| c | d |\n\nBelow");
  editor.commands.selectAll();
  press("ArrowUp");
  expect(blocks()).toEqual(["paragraph", "table", "paragraph"]);
});
it("starts a line where someone clicks below a table that ends the text", () => {
  open("| a | b |\n| --- | --- |\n| c | d |");
  const click = (clientY: number) =>
    editor.view.someProp("handleClick", (handle) =>
      handle(editor.view, 1, new MouseEvent("click", { clientY })),
    );
  const wrapper = editor.view.dom.lastElementChild as Element;
  vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 50));
  click(20);
  expect(editor.state.doc.childCount).toBe(1);
  click(80);
  expect(editor.state.doc.childCount).toBe(2);
  expect(editor.state.selection).toBeInstanceOf(TextSelection);
  expect(editor.state.selection.$head.parent.type.name).toBe("paragraph");
  // With a line there already, the click finds it by itself.
  click(80);
  expect(editor.state.doc.childCount).toBe(2);
});
