// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// The editor itself: what pasted HTML becomes, and what copying gives back.
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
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
    edit({ type: "doc", content: openBody("| a | b |\n|---|---|\n| 1 | 2 |").content });
    const copied = editor.getHTML();
    expect(copied).toContain("<pre data-markdown");
    editor.destroy();
    edit(copied);
    expect(markdown()).toBe("| a | b |\n|---|---|\n| 1 | 2 |");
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
