// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import { clipboardAction } from "../src/apps/docs/editor/clipboard";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { imageTransfer } from "../src/apps/docs/editor/image-transfer";
import { pasteMarkdown } from "../src/apps/docs/editor/paste-text";
import {
  footnotesOf,
  jsonFootnotes,
  jsonWords,
  withFootnotes,
} from "../src/apps/docs/lib/editor/footnotes";
import { looksLikeMarkdown } from "../src/apps/docs/lib/editor/markdown-paste";
import { normalisePastedHtml } from "../src/apps/docs/lib/editor/paste-html";

const event = () => new Event("paste") as ClipboardEvent;
let editor: Editor;
afterEach(() => editor?.destroy());
function paste(html: string) {
  editor = new Editor({ extensions: baseExtensions(vi.fn()), content: "" });
  editor.view.pasteHTML(html, event());
  return editor
    .getHTML()
    .replace(/<span>(.*?)<\/span>/g, "$1")
    .replace(/<p><\/p>$/, "");
}
const word = (level: number, marker: string, text: string, list = "l0") =>
  `<p class=MsoListParagraph style='margin-left:36.0pt;text-indent:-18.0pt;mso-list:${list} level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>`;

// Word's lists used to arrive as paragraphs reading "·   First bullet".
it("keeps Word's bulleted and numbered lists, with their nesting", () => {
  expect(
    paste(
      `<p>Before<o:p>&nbsp;</o:p></p>${word(1, "·", "One")}${word(2, "o", "Two")}${word(2, "o", "Three")}${word(1, "·", "Four")}<p>Between</p>${word(1, "3.", "Five")}${word(2, "a)", "Six")}${word(3, "ii.", "Seven")}${word(1, "·", "Eight")}`,
    ),
  ).toBe(
    "<p>Before</p><ul><li><p>One</p><ul><li><p>Two</p></li><li><p>Three</p></li></ul></li><li><p>Four</p></li></ul>" +
      '<p>Between</p><ol start="3"><li><p>Five</p><ol data-list-type="a" type="a"><li><p>Six</p><ol data-list-type="i" type="i"><li><p>Seven</p></li></ol></li></ol></li></ol>' +
      "<ul><li><p>Eight</p></li></ul>",
  );
});
it("handles Word lists that start deep, skip levels or carry odd markers", () => {
  expect(paste(`${word(2, "o", "Deep")}${word(1, "C.", "Third")}${word(1, "I.", "Roman")}`)).toBe(
    '<ul><li><p>Deep</p></li></ul><ol data-list-type="A" start="3" type="A"><li><p>Third</p></li><li><p>Roman</p></li></ol>',
  );
  const items = (...levels: number[]) =>
    paste(levels.map((level, index) => word(level, "·", `${index}`)).join(""));
  const item = (index: number, nested = "") => `<li><p>${index}</p>${nested}</li>`;
  // Items at the same level stay beside each other when Word skipped a level above them.
  expect(items(2, 2)).toBe(`<ul>${item(0)}${item(1)}</ul>`);
  expect(items(1, 3, 3)).toBe(`<ul>${item(0, `<ul>${item(1)}${item(2)}</ul>`)}</ul>`);
  // A style that names mso-list without a level is an ordinary paragraph.
  expect(paste("<p style='mso-list:none'>Plain</p>")).toBe("<p>Plain</p>");
  // Text inside an o:p element is kept.
  expect(paste("<p>Kept <o:p>words</o:p></p>")).toBe("<p>Kept words</p>");
  // An item whose marker Word left out is a bullet.
  expect(paste("<p style='mso-list:l0 level1 lfo1'>Bare</p>")).toBe(
    "<ul><li><p>Bare</p></li></ul>",
  );
});

const googleItem = (checked: boolean, text: string) =>
  `<li dir="ltr" role="checkbox" aria-checked="${checked}" style="list-style-type:none"><img src="data:image/png;base64,iVBORw0KGgo=" alt="${checked ? "checked" : "unchecked"}" aria-roledescription="${checked ? "checked checkbox" : "unchecked checkbox"}"><p role="presentation"><span style="font-weight:400;${checked ? "text-decoration:line-through" : ""}">${text}</span></p></li>`;
const google = `<meta charset="utf-8"><b style="font-weight:normal" id="docs-internal-guid-1"><p><span style="font-weight:700">Bold</span> plain</p><ul>${googleItem(true, "Done")}${googleItem(false, "Open")}</ul></b>`;

// Pasting a Google Docs checklist used to open the image dialog and insert nothing.
it("keeps a Google Docs checklist without treating its boxes as pictures", () => {
  expect(imageTransfer({ files: [], getData: () => google } as unknown as DataTransfer)).toBe(
    undefined,
  );
  const html = paste(google);
  expect(html).toContain("<p><strong>Bold</strong> plain</p>");
  const content = editor.getJSON().content as JSONContent[];
  const list = content.find((node) => node.type === "taskList");
  expect(list?.content?.map((item) => item.attrs?.checked)).toEqual([true, false]);
  expect(html).not.toMatch(/<s>|<img|line-through/);
});

it("drops a page's white background and black text but keeps real colours", () => {
  const paint = (...parts: number[]) => ["rgb", `(${parts.join(", ")})`].join("");
  expect(
    paste(
      `<p><span style="background-color: ${paint(255, 255, 255)}; color: ${paint(0, 0, 0)}">Paper</span> <span style="background-color: ${paint(255, 255, 0)}; color: ${paint(200, 0, 0)}">Marked</span></p>`,
    ),
  ).toBe(
    `<p>Paper <span style="color: ${paint(200, 0, 0)}; background-color: ${paint(255, 255, 0)};">Marked</span></p>`,
  );
});

it("gives the same result when a paste is normalised twice", () => {
  const once = document.createElement("template");
  once.innerHTML = `${word(1, "·", "One")}${google}`;
  normalisePastedHtml(once.content);
  const first = once.innerHTML;
  normalisePastedHtml(once.content);
  expect(once.innerHTML).toBe(first);
});

it.each([
  ["# Title\n\nText", true],
  ["- one\n- two", true],
  ["1. one\n2. two", true],
  ["a | b\n--- | ---\n1 | 2", true],
  ["| a |\n|---|\n| 1 |", true],
  ["```js\nlet a\n```", true],
  ["# one line", false],
  ["Dear Bob,\n- Alice", false],
  ["#hashtag\n#another", false],
  ["Plain\ntext", false],
  ["Section\n-----", false],
])("tells whether %j is Markdown", (text, expected) => {
  expect(looksLikeMarkdown(text)).toBe(expected);
});

it.each([
  false,
  true,
])("keeps a pasted Markdown note with its text, with note storage %s", (stored) => {
  const shared = stored ? new Doc() : undefined;
  editor = new Editor({ extensions: baseExtensions(vi.fn(), undefined, shared), content: "" });
  const slice = pasteMarkdown("# Plan[^a]\n\n[^a]: Check the route", false, editor.view);
  if (!slice) throw new Error("Expected Markdown");
  editor.view.dispatch(editor.state.tr.replaceSelection(slice));
  if (shared) {
    const json = withFootnotes(editor.getJSON(), shared);
    expect(jsonFootnotes(json)).toHaveLength(1);
    expect(Object.values(footnotesOf(json)).flat().map(jsonWords)).toEqual(["Check the route"]);
    editor.destroy();
    shared.destroy();
  } else {
    expect(editor.getText()).toContain("Plan[^a]");
    expect(editor.getText()).toContain("[^a]: Check the route");
  }
});

it("pastes Markdown as a formatted document, and as typed on request", () => {
  editor = new Editor({
    extensions: baseExtensions(vi.fn()),
    editorProps: {
      clipboardTextParser: (text, _c, plain, view) => pasteMarkdown(text, plain, view) as never,
    },
    content: "",
  });
  const paste = new Event("paste", { cancelable: true, bubbles: true });
  const text = "# Plan\n\n- [x] Book **hall**\n- [ ] Cake\n\n| A | B |\n|---|---|\n| 1 | 2 |";
  Object.assign(paste, {
    clipboardData: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  editor.view.dom.dispatchEvent(paste);
  const json = editor.getJSON().content ?? [];
  expect(json.map((node) => node.type)).toEqual(
    expect.arrayContaining(["heading", "taskList", "table"]),
  );
  expect(editor.getText()).toContain("Book hall");
  const { view } = editor;
  expect(pasteMarkdown("# a\nb", true, view)).toBeNull();
  editor.commands.setContent("<pre><code>x</code></pre>");
  editor.commands.setTextSelection(2);
  expect(pasteMarkdown("# a\nb", false, view)).toBeNull();
});

it("keeps Markdown formatting from Edit > Paste too", async () => {
  editor = new Editor({ extensions: baseExtensions(vi.fn()), content: "" });
  vi.stubGlobal("ClipboardEvent", Event);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText: async () => "# Plan\n\nText" },
  });
  try {
    await clipboardAction(editor, "paste");
    expect(editor.getHTML()).toMatch(/^<h1>Plan<\/h1><p>Text<\/p>/);
  } finally {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "clipboard");
  }
});
