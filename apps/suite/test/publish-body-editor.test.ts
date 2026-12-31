// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// The editor itself: what pasted HTML becomes, and what copying gives back.
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  afterBlock,
  changeColumns,
  columnsHere,
  insertColumns,
} from "../src/apps/publish/lib/body/columns";
import { insertPictures, writeBelowPicture } from "../src/apps/publish/lib/body/insert";
import { openBody } from "../src/apps/publish/lib/body/parse";
import { bodyExtensions } from "../src/apps/publish/lib/body/schema";
import { closeBody } from "../src/apps/publish/lib/body/serialize";
import { ownPastedHtml } from "../src/apps/publish/lib/pictures";

let editor: Editor;
afterEach(() => editor?.destroy());
const edit = (content: unknown) => {
  editor = new Editor({ extensions: bodyExtensions, content: content as string });
  return editor;
};
const markdown = () => closeBody(editor.getJSON().content, openBody(""));

describe("the editor", () => {
  it("turns pasted HTML into what a page can store, and no more", () => {
    edit(
      `<h2 style="color:red" onclick="x()">Tides</h2><p>Read <a href="https://example.org" target="_blank" rel="x">this</a> and <a href="javascript:alert(1)">not this</a>.</p><ol start="4"><li>four</li></ol><ol><li>one</li></ol><ol start="x"><li>odd</li></ol><script>evil()</script>`,
    );
    expect(markdown()).toBe(
      "## Tides\n\nRead [this](https://example.org) and not this.\n\n4. four\n\n1) one\n\n1. odd",
    );
  });
  it("keeps safe pictures and drops the rest", () => {
    edit(
      `<img src="https://a.example/x.png" alt="A gate" title="The gate"><img src="javascript:x"><img alt="none">`,
    );
    expect(markdown()).toBe('![A gate](https://a.example/x.png "The gate")');
    expect(editor.getHTML()).toContain('<img data-picture="https://a.example/x.png" alt="A gate"');
  });
  it("carries kept Markdown through copy and paste", () => {
    edit({ type: "doc", content: openBody("- [x] a\n- [ ] b").content });
    const copied = editor.getHTML();
    expect(copied).toContain("<pre data-markdown");
    editor.destroy();
    edit(copied);
    expect(markdown()).toBe("- [x] a\n- [ ] b");
  });
  it("makes a table, adds to it and takes away from it", () => {
    edit("<p>Tides</p><p></p>");
    editor.commands.focus("end");
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    editor.commands.insertContent("Day");
    editor.commands.goToNextCell();
    editor.commands.insertContent("High");
    // A row above the headings takes their place, as the first row always is one.
    editor.commands.addRowBefore();
    expect(markdown()).toBe("Tides\n\n|  |  |\n| --- | --- |\n| Day | High |\n|  |  |");
    editor.commands.goToPreviousCell();
    editor.chain().deleteRow().addColumnAfter().run();
    expect(editor.getHTML().match(/<th/g)).toHaveLength(3);
    editor.commands.deleteTable();
    expect(markdown()).toBe("Tides");
  });
  it("keeps a table in its column when its heading changes and the columns come apart", () => {
    edit("<p>Tracks</p>");
    editor.commands.focus("end");
    insertColumns(editor);
    editor.commands.insertContent("Key");
    changeColumns(editor, "add");
    expect(editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true })).toBe(true);
    editor.commands.insertContent("Day");
    editor.commands.goToNextCell();
    editor.commands.insertContent("Time");
    expect(columnsHere(editor.state)).toBe(3);
    expect(editor.view.dom.querySelectorAll("[data-column] table")).toHaveLength(1);
    editor.commands.addRowBefore();
    expect(editor.view.dom.querySelectorAll("th")).toHaveLength(2);
    expect(editor.view.dom.querySelector("td")?.textContent).toBe("Day");
    // Inserting a row leaves the caret in Time, now the second row.
    editor.commands.goToPreviousCell();
    editor.commands.goToPreviousCell();
    expect(editor.isActive("tableHeader")).toBe(true);
    editor.commands.deleteRow();
    expect(editor.view.dom.querySelector("th")?.textContent).toBe("Day");
    expect(markdown()).toContain("Key\n\n</div>\n<div>\n\n| Day | Time |");
    const copy = editor.getHTML();
    const stored = markdown();
    changeColumns(editor, "apart");
    expect(markdown()).toBe("Tracks\n\nKey\n\n| Day | Time |\n| --- | --- |\n|  |  |");
    editor.destroy();
    edit(copy);
    expect(markdown()).toBe(stored);
  });
  it("pastes rows with merged cells in the chosen column and preserves every word", () => {
    edit(
      '<div data-columns><div data-column><p>Key</p></div><div data-column><table><tr><td colspan="2">Year</td></tr><tr><td>One</td><td>Two</td></tr></table></div></div>',
    );
    expect(markdown()).toBe(
      '<div class="columns">\n<div>\n\nKey\n\n</div>\n<div>\n\n| Year |  |\n| --- | --- |\n| One | Two |\n\n</div>\n</div>',
    );
  });
  it("returns a column to a place to type when its only table is removed", () => {
    edit("<p></p>");
    insertColumns(editor);
    editor.commands.insertContent("First");
    changeColumns(editor, "add");
    editor.commands.insertTable();
    expect(editor.can().deleteTable()).toBe(true);
    editor.commands.deleteTable();
    expect(editor.can().deleteTable()).toBe(false);
    expect(columnsHere(editor.state)).toBe(3);
    editor.commands.insertContent("Second");
    expect(markdown()).toContain("First\n\n</div>\n<div>\n\nSecond");
    expect(editor.view.dom.querySelectorAll("table")).toHaveLength(0);
  });
  it("keeps typing in the same column on removing its first or last table", () => {
    const left = "| Time |\n| --- |\n| Noon |\n\nMeet\n\n| Day |\n| --- |\n| Today |";
    const page = `<div class="columns">\n<div>\n\n${left}\n\n</div>\n<div>\n\nOther\n\n</div>\n</div>`;
    edit({ type: "doc", content: openBody(page).content });
    expect(editor.commands.deleteTable()).toBe(true);
    editor.commands.insertContent("Please ");
    expect(markdown()).toContain("Please Meet");
    let day = 0;
    editor.state.doc.descendants((node, at) => {
      if (node.text === "Day") day = at;
    });
    expect(day).toBeGreaterThan(0);
    editor.commands.setTextSelection(day);
    expect(editor.commands.deleteTable()).toBe(true);
    editor.commands.insertContent(" here");
    expect(markdown()).toBe(page.replace(left, "Please Meet here"));
  });
  it("starts a new paragraph on either side of a table in the same column by keyboard", () => {
    edit("<p></p>");
    insertColumns(editor);
    const key = (shiftKey: boolean) =>
      editor.view.someProp("handleKeyDown", (handle) =>
        handle(
          editor.view,
          new KeyboardEvent("keydown", {
            key: "Enter",
            shiftKey,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
    expect(editor.commands.insertTable({ rows: 1, cols: 1, withHeaderRow: true })).toBe(true);
    editor.commands.insertContent("First");
    const inside = editor.state.selection.from;
    key(false);
    expect(editor.isActive("table")).toBe(false);
    expect(columnsHere(editor.state)).toBe(2);
    editor.commands.insertContent("Below");
    editor.commands.setTextSelection(inside);
    key(true);
    editor.commands.insertContent("Above");
    expect(markdown()).toContain("Above\n\n| First |\n| --- |\n\nBelow\n\n</div>");
    key(false);
    expect(editor.getHTML()).toContain("Above<br>");
  });
  it("uses the same shortcut to write below a full width table", () => {
    edit({ type: "doc", content: openBody("| Event |\n| --- |\n| Walk |").content });
    const key = () =>
      editor.view.someProp("handleKeyDown", (handle) =>
        handle(editor.view, new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true })),
      );
    expect(key()).toBe(true);
    editor.commands.insertContent("Meeting point");
    expect(markdown()).toBe("| Event |\n| --- |\n| Walk |\n\nMeeting point");
  });
  it("puts text side by side after the words before it, and takes it apart again", () => {
    edit("<p>Boats</p>");
    editor.commands.focus("end");
    insertColumns(editor);
    editor.commands.insertContent("Left");
    changeColumns(editor, "add");
    editor.commands.insertContent("Middle");
    expect(columnsHere(editor.state)).toBe(3);
    // No fourth: there would be no room for words.
    changeColumns(editor, "add");
    expect(markdown()).toBe(
      'Boats\n\n<div class="columns">\n<div>\n\nLeft\n\n</div>\n<div>\n\nMiddle\n\n</div>\n<div>\n\n\n\n</div>\n</div>',
    );
    const copied = editor.getHTML();
    changeColumns(editor, "remove");
    expect(columnsHere(editor.state)).toBe(2);
    changeColumns(editor, "apart");
    expect(markdown()).toBe("Boats\n\nLeft");
    expect(columnsHere(editor.state)).toBe(0);
    changeColumns(editor, "apart");
    expect(markdown()).toBe("Boats\n\nLeft");
    editor.destroy();
    // Copied columns are pasted as columns, and one left on its own is ordinary text.
    edit(copied);
    // Boats is 7 long, and three more go into the first column's paragraph.
    editor.commands.setTextSelection(10);
    changeColumns(editor, "remove");
    // The caret is in Middle now, and goes back to it when the last column goes.
    changeColumns(editor, "add");
    changeColumns(editor, "remove");
    editor.commands.insertContent("!");
    changeColumns(editor, "remove");
    expect(markdown()).toBe("Boats\n\nMiddle");
  });
  it("starts columns in place of an empty line, or after a chosen picture", () => {
    edit("<p></p>");
    insertColumns(editor);
    expect(editor.getJSON().content?.[0]?.type).toBe("columns");
    editor.commands.insertContent("a");
    expect(markdown()).toMatch(/^<div class="columns">\n<div>\n\na\n/);
    editor.destroy();
    edit('<img src="https://a.example/x.png" alt="A gate"><p>After</p>');
    editor.commands.setNodeSelection(0);
    insertColumns(editor);
    editor.commands.insertContent("b");
    expect(markdown()).toMatch(/^!\[A gate\][^\n]*\n\n<div class="columns">[\s\S]*b[\s\S]*After$/);
  });
  it("puts a dropped picture after the words it was dropped on, in the same column", () => {
    const page = `Before\n\n<div class="columns">\n<div>\n\nLeft\n\n- One\n\n</div>\n<div>\n\nRight\n\n</div>\n</div>\n\nAfter`;
    edit({ type: "doc", content: openBody(page).content });
    const { doc } = editor.state;
    const drop = (words: string) => {
      let at = 0;
      doc.descendants((node, pos) => {
        if (node.isText && node.text === words) at = pos + 1;
      });
      const { parent, nodeBefore } = doc.resolve(afterBlock(doc.resolve(at)));
      return [parent.type.name, nodeBefore?.textContent];
    };
    expect(drop("Before")).toEqual(["doc", "Before"]);
    expect(drop("Left")).toEqual(["column", "Left"]);
    // Not into the list.
    expect(drop("One")).toEqual(["column", "One"]);
    expect(afterBlock(doc.resolve(0))).toBe(0);
  });
  // Backspace straight after Home once split the text beside columns into columns of its own.
  it("deletes from where the caret is, before the browser has reported that it moved", () => {
    const page = `<div class="columns">\n<div>\n\nLeft\n\n</div>\n<div>\n\nRight\n\n</div>\n</div>\n\nAfter`;
    edit({ type: "doc", content: openBody(page).content });
    document.body.append(editor.view.dom);
    // jsdom has no layout to scroll in.
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue(new DOMRect());
    const press = (key: string) =>
      editor.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    const line = editor.view.dom.querySelector(":scope > p")?.firstChild as Text;
    const caret = (node: globalThis.Node, at: number) =>
      document.getSelection()?.collapse(node, at);
    const where = () => editor.state.selection.$from.parent.textContent;
    const end = editor.state.doc.content.size - 1;
    editor.commands.setTextSelection(end);
    caret(line, 0);
    press("ArrowLeft");
    expect(editor.state.selection.from).toBe(end);
    press("Backspace");
    expect(where()).toBe("Right");
    expect(markdown()).toBe(page);
    // Where the caret has not moved, is elsewhere or marks a stretch of text, nothing changes.
    editor.commands.setTextSelection(end - 5);
    caret(line, 0);
    press("Delete");
    expect(editor.state.selection.from).toBe(end - 5);
    caret(document.body, 0);
    press("Delete");
    expect(editor.state.selection.from).toBe(end - 5);
    document.getSelection()?.removeAllRanges();
    press("Delete");
    expect(editor.state.selection.from).toBe(end - 5);
    caret(editor.view.dom, 0);
    press("Delete");
    expect(editor.state.selection.from).toBe(end - 5);
    editor.view.dom.remove();
  });
  it("never joins one column to the next with Backspace or Delete", () => {
    const press = (key: string) =>
      editor.view.someProp("handleKeyDown", (handle) =>
        handle(editor.view, new KeyboardEvent("keydown", { key })),
      );
    edit("<p>Before</p>");
    editor.commands.focus("end");
    expect(press("Delete")).toBeFalsy();
    insertColumns(editor);
    editor.commands.insertContent("Left");
    expect(press("Delete")).toBe(true);
    changeColumns(editor, "add");
    // This one is empty, and stays until it is deleted from the menu.
    expect(press("Backspace")).toBe(true);
    expect(columnsHere(editor.state)).toBe(3);
    editor.commands.insertContent("Middle");
    editor.commands.setTextSelection(editor.state.selection.from - 3);
    expect(press("Backspace")).toBeFalsy();
    expect(press("Delete")).toBeFalsy();
    editor.commands.setTextSelection(editor.state.selection.from - 3);
    expect(press("Backspace")).toBe(true);
    // An empty heading becomes ordinary text first.
    editor.commands.selectParentNode();
    editor.commands.deleteSelection();
    editor.commands.setHeading({ level: 2 });
    press("Backspace");
    expect(editor.isActive("heading")).toBe(false);
  });
  it("goes into columns from the text around them, and takes nothing out", () => {
    const press = (key: string, more: KeyboardEventInit = {}) =>
      editor.view.someProp("handleKeyDown", (handle) =>
        handle(editor.view, new KeyboardEvent("keydown", { key, ...more })),
      );
    const page = `Before\n\n<div class="columns">\n<div>\n\nLeft\n\n</div>\n<div>\n\nRight\n\n</div>\n</div>\n\nAfter`;
    const open = (at: (doc: Editor["state"]["doc"]) => number) => {
      editor?.destroy();
      edit({ type: "doc", content: openBody(page).content });
      editor.commands.setTextSelection(at(editor.state.doc));
    };
    const where = () => editor.state.selection.$from.parent.textContent;
    const lastLine = (doc: Editor["state"]["doc"]) => doc.content.size - "After".length - 1;
    for (const held of [{}, { altKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      open(lastLine);
      expect(press("Backspace", held)).toBe(true);
      expect(where()).toBe("Right");
      open(() => "Before".length + 1);
      expect(press("Delete", held)).toBe(true);
      expect(where()).toBe("Left");
      expect(markdown()).toBe(page);
    }
    // Inside a list the list comes first, and a chosen picture is simply deleted.
    open(lastLine);
    editor.commands.toggleBulletList();
    press("Backspace");
    expect(where()).toBe("After");
    // Anywhere else in those lines the keys do what they always do.
    open((doc) => lastLine(doc) + 1);
    expect(press("Backspace")).toBeFalsy();
    open(() => 2);
    expect(press("Delete")).toBeFalsy();
    open(() => 1);
    expect(press("Backspace")).toBeFalsy();
    editor.commands.setTextSelection({ from: 1, to: 3 });
    press("Delete");
    expect(markdown()).toMatch(/^fore/);
    // An empty line beside columns goes.
    open(lastLine);
    editor.commands.insertContent("<p></p>");
    editor.commands.setTextSelection({
      from: lastLine(editor.state.doc),
      to: editor.state.doc.content.size - 1,
    });
    editor.commands.deleteSelection();
    const lines = editor.state.doc.childCount;
    press("Backspace");
    expect(editor.state.doc.childCount).toBeLessThanOrEqual(lines);
    open(() => 1);
    editor.commands.setTextSelection({ from: 1, to: 7 });
    editor.commands.deleteSelection();
    press("Delete");
    expect(where()).toBe("Left");
    expect(markdown()).toMatch(/^<div class="columns">/);
    editor.commands.setTextSelection({ from: 3, to: 5 });
    press("Backspace");
    expect(markdown()).toContain("ft");
  });
  it("takes empty columns away with Backspace, but never what somebody wrote", () => {
    const back = () => {
      const press = new KeyboardEvent("keydown", { key: "Backspace" });
      return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, press));
    };
    edit("<p>Before</p>");
    editor.commands.focus("end");
    back();
    insertColumns(editor);
    editor.commands.toggleBulletList();
    back();
    expect(columnsHere(editor.state)).toBe(2);
    editor.commands.insertContent("x");
    back();
    expect(markdown()).toContain("x");
    editor.commands.undo();
    changeColumns(editor, "apart");
    editor.destroy();
    edit("<p>Before</p>");
    editor.commands.focus("end");
    insertColumns(editor);
    back();
    expect(columnsHere(editor.state)).toBe(0);
    expect(markdown()).toBe("Before");
  });
  it("starts a new line in a cell on Enter, which Markdown can store", () => {
    edit({ type: "doc", content: openBody("| a |\n|---|\n| b |").content });
    editor.commands.focus("end");
    const press = new KeyboardEvent("keydown", { key: "Enter" });
    editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, press));
    editor.commands.insertContent("c");
    expect(markdown()).toBe("| a |\n| --- |\n| b<br>c |");
  });
  it("squares up a pasted table, with each cell as lines of one paragraph", () => {
    edit(
      "<table><tr><td colspan=2> <p>Both <b>of</b></p> <p>them</p><ul><li><p>x</p></li></ul></td></tr><tr><th>1</th><td>2</td></tr></table>",
    );
    // Any change squares the table up.
    editor.commands.insertContentAt(editor.state.doc.content.size, "<p>End</p>");
    expect(markdown()).toBe("| Both **of**<br>them<br>x |  |\n| --- | --- |\n| 1 | 2 |\n\nEnd");
  });
  it("keeps every value under its heading when a pasted cell spans rows", () => {
    const pasted = (rows: string) => {
      edit(`<table><thead><tr><th>Day<th>Who<th>Room</thead><tbody>${rows}</tbody></table>`);
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>End</p>");
      return markdown().split("\n").slice(2, -2);
    };
    expect(
      pasted(
        "<tr><td rowspan=2>Mon<td>Ann<td>R1<tr><td>Bob<td>R2<tr><td>Tue<td>Cy<td rowspan=9>R3<tr><td>Wed<td>Di",
      ),
    ).toEqual(["| Mon | Ann | R1 |", "|  | Bob | R2 |", "| Tue | Cy | R3 |", "| Wed | Di |  |"]);
    // Never out of the headings into the rows below.
    edit("<table><thead><tr><th rowspan=2>Day<th>Who</thead><tbody><tr><td>Mon<td>Ann</table>");
    editor.commands.insertContentAt(editor.state.doc.content.size, "<p>End</p>");
    expect(markdown()).toContain("| Mon | Ann |\n");
    // Wide and tall at once, and all the way down.
    expect(pasted("<tr><td>1<td colspan=2 rowspan=0>x<tr><td>2<tr><td>3")).toEqual([
      "| 1 | x |  |",
      "| 2 |  |  |",
      "| 3 |  |  |",
    ]);
  });
  it("combines bold with code", () => {
    edit("<p>x</p>");
    editor.chain().selectAll().toggleCode().toggleBold().run();
    expect(markdown()).toBe("**`x`**");
  });
});
describe("several pictures at once", () => {
  const [a, b, c] = ["a", "b", "c"].map((name) => `https://pod.example/${name}.png`) as [
    string,
    string,
    string,
  ];
  it("adds pictures after a table in the same column without replacing the selected cells", () => {
    edit("<p></p>");
    insertColumns(editor);
    editor.commands.insertTable({ rows: 1, cols: 1, withHeaderRow: true });
    editor.commands.insertContent("The map");
    const to = editor.state.selection.to;
    editor.commands.setTextSelection({ from: to - 7, to });
    insertPictures(editor, [a, b]);
    expect(markdown()).toContain(`| The map |\n| --- |\n\n![](${a})\n![](${b})\n\n</div>`);
    expect(editor.view.dom.querySelectorAll("[data-column] img")).toHaveLength(2);
  });

  // Each used to replace the one before it, which was still selected.
  it.each([
    ["an empty text", "<p></p>", `![](${a})\n![](${b})`],
    ["the end of a text", "<p>Words</p>", `Words\n\n![](${a})\n![](${b})`],
  ])("are all kept, in order, in %s", (_name, before, after) => {
    edit(before);
    editor.commands.focus("end");
    insertPictures(editor, [a, b]);
    expect(markdown()).toBe(after);
    // And so are they when more are added.
    insertPictures(editor, [c]);
    expect(markdown()).toContain(`${after}\n\n![](${c})`);
  });
  it("stand side by side, until one is put on its own or loses its neighbour", () => {
    edit("<p></p>");
    insertPictures(editor, [a, b, c]);
    const beside = () =>
      (editor.getJSON().content ?? [])
        .filter(({ type }) => type === "picture")
        .map(({ attrs }) => attrs?.beside);
    expect(beside()).toEqual([false, true, true]);
    // Copied and pasted, they still do.
    const html = editor.getHTML();
    edit(html);
    expect(beside()).toEqual([false, true, true]);
    editor.commands.setNodeSelection(1);
    editor.commands.updateAttributes("picture", { beside: false });
    expect(markdown()).toBe(`![](${a})\n\n![](${b})\n![](${c})`);
    // Without the one before it, a picture starts a line of its own.
    editor.commands.deleteRange({ from: 1, to: 2 });
    editor.commands.insertContentAt(1, "<p>Between</p>");
    expect(markdown()).toBe(`![](${a})\n\nBetween\n\n![](${c})`);
  });
  it("go where they were dropped", () => {
    edit("<p>One</p><p>Two</p>");
    insertPictures(editor, [a, b], 5);
    expect(markdown()).toBe(`One\n\n![](${a})\n![](${b})\n\nTwo`);
    insertPictures(editor, [c], 999);
    expect(markdown()).toMatch(/Two\n\n!\[\]\(https:\/\/pod\.example\/c\.png\)$/);
  });
});
// A picture stays selected once it is added. The next letter typed took its place without a word.
it("puts what is written after adding a picture under it", () => {
  const picture = "![](https://pod.example/a.png)";
  edit("<p>Words</p>");
  editor.commands.focus("end");
  insertPictures(editor, ["https://pod.example/a.png"]);
  writeBelowPicture(editor.view);
  editor.commands.insertContent("More");
  expect(markdown()).toBe(`Words\n\n${picture}\n\nMore`);
  // With words already there, the new ones get a line of their own.
  editor.commands.setNodeSelection(7);
  writeBelowPicture(editor.view);
  editor.commands.insertContent("Between");
  expect(markdown()).toBe(`Words\n\n${picture}\n\nBetween\n\nMore`);
  // Among words it changes nothing.
  const { state } = editor;
  writeBelowPicture(editor.view);
  expect(editor.state).toBe(state);
});
describe("pasted pictures", () => {
  const site = "https://pod.example/publish/notes/site.ttl";
  it("leaves out pictures that belong to other websites", () => {
    const own = '<img src="https://pod.example/publish/notes/images/a.png">';
    expect(ownPastedHtml(`<p>a</p>${own}`, site)).toEqual({ html: `<p>a</p>${own}`, dropped: 0 });
    expect(ownPastedHtml('<p>a<img src="https://b.example/i.png"><img></p>', site)).toEqual({
      html: "<p>a</p>",
      dropped: 2,
    });
  });
  it("copies a picture without asking the browser to fetch it", () => {
    const site = "https://alice.example/publish/notes/";
    edit({ type: "doc", content: openBody(`![Shore](${site}images/a.png "Low tide")`).content });
    const html = editor.getHTML();
    expect(html).not.toContain(" src=");
    const pasted = ownPastedHtml(html, site);
    expect(pasted.dropped).toBe(0);
    editor.commands.setContent(pasted.html);
    expect(markdown()).toBe(`![Shore](${site}images/a.png "Low tide")`);
  });
});

it("keeps buttons as labelled links and preserves the title across edits and copying", () => {
  const page =
    '[Contact](https://example.org/ "{.button} Write to us") and [Info](../info "{.button}")';
  edit({ type: "doc", content: openBody(page).content });
  const html = editor.getHTML();
  expect(html).toContain('data-button=""');
  expect(html).toContain('title="Write to us"');
  expect(html).not.toContain("{.button}");
  expect(markdown()).toBe(page);
  editor.commands.setContent(html);
  expect(markdown()).toBe(page);
});
