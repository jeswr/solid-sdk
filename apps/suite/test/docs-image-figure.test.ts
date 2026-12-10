// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// DOC-04 (sst-9qg): image captions, alignment and their HTML, Markdown and DOCX forms.
import { Editor, type JSONContent } from "@tiptap/react";
import { Packer } from "docx";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { afterEach, expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { exportMarkdown, importMarkdown } from "../src/apps/docs/lib/convert/markdown";
import {
  captionFromHtml,
  figureAttributes,
  figureImageAttributes,
  imageAlignment,
  imageCaption,
  MAX_IMAGE_CAPTION,
} from "../src/apps/docs/lib/editor/image-figure";

const src = "https://pod.test/docs/plan.ttl/assets/chart.png";
const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
function editor(content: string | JSONContent) {
  const element = document.createElement("div");
  document.body.append(element);
  const readImage = vi.fn(async () => new Response(null, { status: 404 }));
  const result = new Editor({ element, extensions: baseExtensions(readImage), content });
  editors.push(result);
  return result;
}
const image = (attrs: Record<string, unknown>): JSONContent => ({
  type: "doc",
  content: [{ type: "image", attrs: { src, alt: "Chart", ...attrs } }],
});
const firstImage = (json: JSONContent) => json.content?.find((node) => node.type === "image");

it("normalises captions and image alignments", () => {
  expect(imageCaption("  A   chart\nof sales ")).toBe("A chart of sales");
  expect(imageCaption("   ")).toBeNull();
  expect(imageCaption(42)).toBeNull();
  expect(imageCaption("x".repeat(MAX_IMAGE_CAPTION + 20))).toHaveLength(MAX_IMAGE_CAPTION);
  expect(["left", "center", "right", "justify", null].map(imageAlignment)).toEqual([
    "left",
    "center",
    "right",
    null,
    null,
  ]);
  expect(figureAttributes({})).toBeNull();
  expect(figureAttributes({ textAlign: "justify" })).toBeNull();
  expect(figureAttributes({ caption: "Sales" })).toEqual({ class: "docs-figure" });
  expect(figureAttributes({ textAlign: "right" })).toEqual({
    class: "docs-figure",
    "data-align": "right",
    style: "text-align: right",
  });
});

it("reads a figure's caption and image, rejecting figures without an acceptable image", () => {
  const host = document.createElement("div");
  host.innerHTML = `<figure><img src="${src}" alt="Chart" title="T" width="320" height="50%"><figcaption> Sales </figcaption></figure><figure><img src="javascript:x"></figure><figure><p>No image</p></figure><p>Not a figure</p><figure><img src="${src}"></figure>`;
  const [figure, unsafe, empty, paragraph, bare] = Array.from(host.children) as HTMLElement[];
  const accept = (url: string) => (url.startsWith("https:") ? url : null);
  expect(captionFromHtml(figure as HTMLElement)).toBe("Sales");
  expect(captionFromHtml(paragraph as HTMLElement)).toBeNull();
  expect(figureImageAttributes(figure as HTMLElement, accept)).toEqual({
    src,
    alt: "Chart",
    title: "T",
    width: 320,
    height: "50%",
  });
  expect(figureImageAttributes(bare as HTMLElement, accept)).toEqual({
    src,
    alt: null,
    title: null,
    width: null,
    height: null,
  });
  expect(figureImageAttributes(unsafe as HTMLElement, accept)).toBe(false);
  expect(figureImageAttributes(empty as HTMLElement, accept)).toBe(false);
});

it("renders a captioned, aligned image as a figure and parses it back", () => {
  const source = editor(image({ caption: "Quarterly sales", textAlign: "center", width: 320 }));
  const html = source.getHTML();
  expect(html).toMatch(
    /^<figure class="docs-figure" data-align="center" style="text-align: center;?">/,
  );
  expect(html).toContain("<figcaption>Quarterly sales</figcaption>");
  // The alignment belongs to the figure, not the image.
  expect(html).not.toMatch(/<img[^>]*style=/);
  const parsed = editor(html);
  expect(firstImage(parsed.getJSON())?.attrs).toMatchObject({
    src,
    alt: "Chart",
    width: 320,
    caption: "Quarterly sales",
    textAlign: "center",
  });
});

it("keeps a plain image as a bare img and keeps a figure's link", () => {
  expect(editor(image({})).getHTML()).not.toContain("<figure");
  const linked = editor(
    `<figure><a href="https://example.org/report"><img src="${src}" alt="Chart"></a><figcaption>Report</figcaption></figure>`,
  );
  const attrs = firstImage(linked.getJSON())?.attrs;
  expect(attrs?.link).toMatchObject({ href: "https://example.org/report" });
  expect(attrs?.caption).toBe("Report");
  expect(linked.getHTML()).toMatch(
    /<figure class="docs-figure"><a [^>]*href="https:\/\/example.org\/report"[^>]*><img [^>]*><\/a><figcaption>Report<\/figcaption><\/figure>/,
  );
  // A figure without a usable image is not an image.
  expect(
    firstImage(editor('<figure><img src="javascript:alert(1)"></figure>').getJSON()),
  ).toBeUndefined();
});

it("aligns a selected image with the text-alignment commands and shows caption and alignment in the editor", () => {
  const target = editor(image({}));
  target.commands.setNodeSelection(0);
  expect(target.commands.setTextAlign("right")).toBe(true);
  expect(firstImage(target.getJSON())?.attrs?.textAlign).toBe("right");
  expect(target.isActive({ textAlign: "right" })).toBe(true);
  const view = target.view.dom.querySelector(".docs-image") as HTMLElement;
  expect(view.dataset.align).toBe("right");
  expect(view.querySelector(".docs-image-caption")).toBeNull();
  target.commands.setNodeSelection(0);
  target.commands.updateAttributes("image", {
    caption: "Revenue",
    link: { href: "https://example.org/" },
  });
  expect(view.querySelector(".docs-image-caption")?.textContent).toBe("Revenue");
  expect(view.firstElementChild?.tagName).toBe("A");
  expect(view.querySelector("a > img")).not.toBeNull();
  target.commands.setNodeSelection(0);
  target.commands.updateAttributes("image", { caption: null, link: null, textAlign: "justify" });
  expect(view.querySelector(".docs-image-caption")).toBeNull();
  expect(view.firstElementChild?.tagName).toBe("IMG");
  expect(view.dataset.align).toBeUndefined();
});

it("round-trips caption and alignment through Markdown", () => {
  const markdown = exportMarkdown(image({ caption: "Sales", textAlign: "center" }));
  expect(markdown).toContain("<img");
  expect(markdown).toContain("text-align: center");
  const imported = importMarkdown(markdown, "plan.md");
  expect(firstImage(imported.json)?.attrs).toMatchObject({
    src,
    caption: "Sales",
    textAlign: "center",
  });
  // A plain image stays Markdown image syntax.
  expect(exportMarkdown(image({}))).toBe(`![Chart](${src})`);
});

async function documentXml(json: JSONContent, readImage = vi.fn()) {
  const archive = await openArrayBuffer(await Packer.toArrayBuffer(await toDocx(json, readImage)));
  return String(await archive.read("word/document.xml", "utf-8"));
}
it("exports an image's alignment and caption to DOCX", async () => {
  const png = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    ),
    (character) => character.charCodeAt(0),
  );
  const xml = await documentXml(
    image({ caption: "Sales chart", textAlign: "right" }),
    vi.fn(async () => ({ data: png, type: "png" as const, width: 1, height: 1 })),
  );
  expect(xml.match(/<w:jc w:val="right"\/>/g)).toHaveLength(2);
  expect(xml).toMatch(/<w:i\/>[\s\S]*Sales chart/);
  // An unavailable image keeps its alignment; an image without either adds nothing.
  const missing = await documentXml(
    image({ textAlign: "center" }),
    vi.fn().mockRejectedValue(new Error("gone")),
  );
  expect(missing).toContain('<w:jc w:val="center"/>');
  expect(missing).toContain("[Image unavailable: Chart]");
  const plain = await documentXml(image({}), vi.fn().mockRejectedValue(new Error("gone")));
  expect(plain).not.toContain("<w:jc ");
});
