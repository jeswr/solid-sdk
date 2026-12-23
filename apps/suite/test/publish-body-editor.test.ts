// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// The editor itself: what pasted HTML becomes, and what copying gives back.
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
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
