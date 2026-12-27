// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Editor, generateHTML, type JSONContent } from "@tiptap/react";
import { Packer } from "docx";
import { afterEach, describe, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { importDocx } from "../src/apps/docs/lib/convert/docx-import";
import { openDocx } from "../src/apps/docs/lib/convert/docx-parts";
import { PAGE_BREAK_CLASS, tidyDocx } from "../src/apps/docs/lib/convert/docx-tidy";
import { exportMarkdown, importMarkdown } from "../src/apps/docs/lib/convert/markdown";
import { importHtml } from "../src/apps/docs/lib/convert/schema";
import {
  contentsAsList,
  insertPagePart,
  NO_HEADINGS,
} from "../src/apps/docs/lib/editor/page-parts";

const extensions = baseExtensions(globalThis.fetch);
const words = (value: string) => (value ? { content: [{ type: "text", text: value }] } : {});
const text = (value: string): JSONContent => ({ type: "paragraph", ...words(value) });
const heading = (level: number, value: string) => ({
  type: "heading",
  attrs: { level },
  ...words(value),
});
const rule = (kind: string | null) => ({ type: "horizontalRule", attrs: { kind } });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const outline = (json: JSONContent) =>
  json.content?.map((node) =>
    node.type === "horizontalRule"
      ? (node.attrs?.kind ?? "line")
      : (node.content?.map((child) => child.text ?? child.type).join("") ?? ""),
  );
const editors: Editor[] = [];
function open(content: JSONContent) {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({ element, extensions: baseExtensions(globalThis.fetch), content });
  editors.push(editor);
  return editor;
}
const press = (editor: Editor, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
};
afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.view.dom.parentElement?.remove();
    editor.destroy();
  }
  vi.useRealTimers();
});

describe("page breaks", () => {
  it("still draws a plain line, and keeps a click in the contents out of the editor", async () => {
    const editor = open(doc(rule(null), rule("contents"), rule("page-break"), heading(1, "Costs")));
    const { dom } = editor.view;
    expect(dom.querySelectorAll("hr")).toHaveLength(1);
    const before = editor.state.doc;
    const entry = dom.querySelector<HTMLButtonElement>("nav button");
    entry?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    entry?.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    expect(editor.state.doc.eq(before)).toBe(true);
    // What a browser extension writes into the contents isn't typing either.
    dom.querySelector("nav")?.append("added");
    dom.querySelector('[role="separator"]')?.append("added");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(editor.state.doc.eq(before)).toBe(true);
    expect(entry?.isConnected).toBe(true);
  });

  it("renumbers contents after the sheets resize without changing the document", () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const editor = open(doc(rule("contents"), heading(1, "Map")));
      const { dom } = editor.view;
      const before = editor.getJSON();
      dom.dataset.pages = "100";
      dom.style.width = "200px";
      dom.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300);
      const title = dom.querySelector("h1") as HTMLElement;
      title.getBoundingClientRect = () => new DOMRect(0, 150, 180, 24);
      const entry = dom.querySelector("nav li") as HTMLElement;
      resized();
      expect(entry.dataset.page).toBe("2");
      dom.dataset.pages = "180";
      resized();
      expect(entry.dataset.page).toBe("1");
      delete dom.dataset.pages;
      resized();
      expect(entry.dataset.page).toBeUndefined();
      expect(editor.getJSON()).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("splits the paragraph at the caret with Ctrl+Enter and goes on after the break", () => {
    const editor = open(doc(text("One two")));
    editor.commands.setTextSelection(4);
    expect(press(editor, { key: "Enter", ctrlKey: true })).toBe(true);
    editor.commands.insertContent("and");
    expect(outline(editor.getJSON())).toEqual(["One", "page-break", "and two"]);
    expect(editor.view.dom.querySelector('[role="separator"]')?.getAttribute("aria-label")).toBe(
      "Page break",
    );
  });

  it("marks the right line in front of another one", () => {
    const editor = open(doc(text("One"), rule(null)));
    editor.commands.setTextSelection(4);
    expect(insertPagePart(editor, "page-break")).toBe(true);
    const kinds = () => editor.getJSON().content?.map((node) => node.attrs?.kind ?? node.type);
    expect(kinds()?.filter((kind) => kind === "page-break")).toHaveLength(1);
    expect(kinds()?.at(-1)).toMatch(/horizontalRule|paragraph/);
    expect(contentsAsList(editor.getJSON())).toEqual(editor.getJSON());
  });

  it("lists a heading of two lines as one", () => {
    const two = {
      type: "heading",
      attrs: { level: 1 },
      content: [
        { type: "text", text: "Costs" },
        { type: "hardBreak" },
        { type: "text", text: " 2" },
      ],
    };
    expect(
      JSON.stringify(contentsAsList(doc(rule("contents"), two)).content?.slice(0, 2)),
    ).toContain('"Costs 2"');
  });

  it("redraws the contents only when a heading changed", async () => {
    const editor = open(doc(rule("contents"), heading(1, "Costs"), text("Fares")));
    const entry = editor.view.dom.querySelector("nav button");
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, " and rooms");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(editor.view.dom.querySelector("nav button")).toBe(entry);
    editor.commands.insertContentAt(2, "All ");
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector("nav button")?.textContent).not.toBe("Costs"),
    );
  });

  it("leaves a table whole", () => {
    const editor = open(doc(text("")));
    editor.commands.insertTable({ rows: 2, cols: 2 });
    expect(insertPagePart(editor, "page-break")).toBe(false);
  });

  it("marks only the new line when the caret stands next to another", () => {
    const editor = open(doc(rule(null), text("")));
    editor.commands.setTextSelection(2);
    insertPagePart(editor, "page-break");
    expect(outline(editor.getJSON())).toEqual(["line", "page-break", ""]);
  });

  it("stays a plain line for apps that don't know it, and reads a break pasted from Google Docs", () => {
    expect(generateHTML(doc(rule("page-break")), extensions)).toBe('<hr data-kind="page-break">');
    const editor = open(doc(text("")));
    editor.commands.setContent('<hr style="page-break-before:always;display:none;"><p>x</p>');
    expect(outline(editor.getJSON())).toEqual(["page-break", "x"]);
    editor.commands.setContent('<hr data-kind="other"><p>x</p>');
    expect(outline(editor.getJSON())).toEqual(["line", "x"]);
  });
});

describe("table of contents", () => {
  it("lists the headings, follows changes and goes to one", async () => {
    vi.useFakeTimers();
    const editor = open(doc(rule("contents"), heading(1, "Costs"), text("a"), heading(2, "")));
    const items = () =>
      [...editor.view.dom.querySelectorAll<HTMLElement>("nav li")].map((item) => [
        item.dataset.level,
        item.textContent,
      ]);
    expect(items()).toEqual([["1", "Costs"]]);
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, "Staff");
    vi.advanceTimersByTime(250);
    expect(items()).toEqual([
      ["1", "Costs"],
      ["2", "Staff"],
    ]);
    Element.prototype.scrollIntoView = vi.fn();
    editor.view.dom.querySelectorAll<HTMLButtonElement>("nav button")[1]?.click();
    expect(editor.state.selection.$from.parent.textContent).toBe("Staff");
    // Its own redrawing is not an edit.
    expect(outline(editor.getJSON())).toEqual(["contents", "Costs", "a", "Staff", ""]);
  });

  it("says what will be there while there are no headings", () => {
    const editor = open(doc(rule("contents"), text("a")));
    expect(editor.view.dom.querySelector("nav li")?.textContent).toBe(NO_HEADINGS);
  });

  it("becomes a nested list where nothing can keep it up to date", () => {
    const json = contentsAsList(
      doc(rule("contents"), heading(2, "A"), heading(1, "B"), heading(3, "C"), heading(2, "D")),
    );
    const names = (node: JSONContent): unknown =>
      node.type === "text" ? node.text : (node.content ?? []).flatMap(names);
    expect(json.content?.[0]?.type).toBe("bulletList");
    expect(names(json.content?.[0] as JSONContent)).toEqual(["A", "B", "C", "D"]);
    expect(json.content?.[0]?.content).toHaveLength(2);
    expect(contentsAsList(doc(rule("contents")))).toEqual(doc({ type: "paragraph" }));
    const plain = doc(text("a"));
    expect(contentsAsList(plain)).toBe(plain);
  });
});

describe("keyboard formatting", () => {
  it.each([
    [{ key: "%", keyCode: 53, altKey: true, shiftKey: true }, { strike: true }],
    [{ key: ".", ctrlKey: true }, { superscript: true }],
    [{ key: ",", ctrlKey: true }, { subscript: true }],
    [{ key: ">", ctrlKey: true, shiftKey: true }, { textStyle: { fontSize: "12pt" } }],
    [{ key: "<", ctrlKey: true, shiftKey: true }, { textStyle: { fontSize: "10pt" } }],
    [{ key: "]", ctrlKey: true }, { paragraph: { indent: 1 } }],
  ])("%j", (key, expected) => {
    const editor = open(doc(text("One")));
    editor.commands.selectAll();
    expect(press(editor, key)).toBe(true);
    for (const [name, value] of Object.entries(expected))
      expect(editor.isActive(name, value === true ? {} : (value as object))).toBe(true);
  });
});

describe("files", () => {
  const importOptions = { uploadImage: async () => "", progress: () => {} };
  const parts = doc(
    rule("contents"),
    heading(1, "Costs"),
    text("a"),
    rule("page-break"),
    heading(2, "Staff"),
    rule(null),
    text("b"),
  );
  const roundTrip = async (json: JSONContent) => {
    const { html } = await importDocx(
      await (
        await Packer.toBlob(await toDocx(json, () => Promise.reject(new Error("none"))))
      ).arrayBuffer(),
      importOptions,
    );
    return importHtml(html as string);
  };

  it("keeps page breaks and the table of contents through Word", async () => {
    const { json } = await roundTrip(parts);
    expect(outline(json)).toEqual(outline(parts));
  });

  it("starts a new page where Word does: a break in the text, a paragraph on a new page, a section", async () => {
    const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const p = (value: string, properties = "") =>
      `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>${value}</w:t></w:r></w:p>`;
    const body = [
      p("First", "<w:pageBreakBefore/>"),
      `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Two</w:t><w:br w:type="page"/><w:t>Three</w:t></w:r></w:p>`,
      p("Four", "<w:pageBreakBefore/>"),
      p("Five", '<w:pageBreakBefore w:val="0"/>'),
      p("Six", "<w:sectPr/>"),
      p("Seven", '<w:sectPr><w:type w:val="continuous"/></w:sectPr>'),
      p("Eight"),
    ].join("");
    const packed = await Packer.toBlob(await toDocx(doc(text("x")), () => Promise.reject()));
    const zip = await openDocx(await packed.arrayBuffer());
    zip.write(
      "word/document.xml",
      `<w:document xmlns:w="${word}"><w:body>${body}</w:body></w:document>`,
    );
    const { html } = await importDocx(await zip.toArrayBuffer(), importOptions);
    const { json } = importHtml(html as string);
    expect(outline(json)).toEqual([
      "First",
      "Two",
      "page-break",
      "Three",
      "page-break",
      "Four",
      "Five",
      "Six",
      "page-break",
      "Seven",
      "Eight",
    ]);
    expect(json.content?.[3]?.content?.[0]?.marks?.[0]?.type).toBe("bold");
  });

  it("leaves out a page break in a table, and one outside any text", () => {
    const mark = `<br class="${PAGE_BREAK_CLASS}">`;
    const html = tidyDocx(`${mark}<table><tr><td><p>One${mark}Two</p></td></tr></table>`, []);
    expect(outline(importHtml(html).json)).not.toContain("page-break");
    expect(html).toContain("<p>OneTwo</p>");
  });

  it("reads a table whose spans and widths don't add up", () => {
    const html = tidyDocx(
      `<table data-widths="100,200"><tr><td colspan="0" rowspan="0"><p>A</p></td><td><p>B</p></td><td><p>C</p></td></tr></table>`,
      [],
    );
    expect([...html.matchAll(/colwidth="([^"]*)"/g)].map(([, width]) => width)).toEqual([
      "100",
      "200",
    ]);
    // Two widths for a cell that covers one column.
    const { json } = importHtml(`<table><tr><td colwidth="100,200"><p>A</p></td></tr></table>`);
    expect(json.content?.[0]?.content?.[0]?.content?.[0]?.attrs?.colwidth).toBeNull();
  });

  it("keeps the column widths of a Word table, merged cells included", async () => {
    const cell = (colspan: number, colwidth: number[], rowspan = 1) => ({
      type: "tableCell",
      attrs: { colspan, rowspan, colwidth },
      content: [text("x")],
    });
    const { json } = await roundTrip(
      doc({
        type: "table",
        content: [
          { type: "tableRow", content: [cell(1, [100], 2), cell(2, [200, 300])] },
          { type: "tableRow", content: [cell(1, [200]), cell(1, [300])] },
        ],
      }),
    );
    const widths = json.content?.[0]?.content?.map((row) =>
      row.content?.map((item) => item.attrs?.colwidth),
    );
    expect(widths).toEqual([
      [[100], [200, 300]],
      [[200], [300]],
    ]);
  });

  it("leaves equal columns to fill the page on any screen", async () => {
    const cell = { type: "tableCell", content: [text("x")] };
    const { json } = await roundTrip(
      doc({ type: "table", content: [{ type: "tableRow", content: [cell, cell] }] }),
    );
    expect(json.content?.[0]?.content?.[0]?.content?.[0]?.attrs?.colwidth).toBeNull();
  });

  it("keeps both through Markdown and web pages", () => {
    expect(outline(importMarkdown(exportMarkdown(parts), "a.md").json)).toEqual(outline(parts));
    expect(outline(importHtml(generateHTML(parts, extensions)).json)).toEqual(outline(parts));
  });
});
