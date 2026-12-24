// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// The editor itself: what pasted HTML becomes, and what copying gives back.
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { insertPictures } from "../src/apps/publish/lib/body/insert";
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
  // Each used to replace the one before it, which was still selected.
  it.each([
    ["an empty text", "<p></p>", `![](${a})\n\n![](${b})`],
    ["the end of a text", "<p>Words</p>", `Words\n\n![](${a})\n\n![](${b})`],
  ])("are all kept, in order, in %s", (_name, before, after) => {
    edit(before);
    editor.commands.focus("end");
    insertPictures(editor, [a, b]);
    expect(markdown()).toBe(after);
    // And so are they when more are added.
    insertPictures(editor, [c]);
    expect(markdown()).toContain(`${after}\n\n![](${c})`);
  });
  it("go where they were dropped", () => {
    edit("<p>One</p><p>Two</p>");
    insertPictures(editor, [a, b], 5);
    expect(markdown()).toBe(`One\n\n![](${a})\n\n![](${b})\n\nTwo`);
    insertPictures(editor, [c], 999);
    expect(markdown()).toMatch(/Two\n\n!\[\]\(https:\/\/pod\.example\/c\.png\)$/);
  });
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
