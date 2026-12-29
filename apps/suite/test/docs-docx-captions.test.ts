// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// sst-eb46: DOCX import of image captions and alignment (the mammoth path every new export takes).
import type { JSONContent } from "@tiptap/react";
import { Packer } from "docx";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { expect, it, vi } from "vitest";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { figures, importDocx } from "../src/apps/docs/lib/convert/docx-import";
import { importHtml } from "../src/apps/docs/lib/convert/schema";

const src = "https://pod.test/docs/plan.ttl/assets/chart.png";
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);
const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
async function roundTrip(content: JSONContent[]) {
  const readImage = vi.fn(async () => ({ data: png, type: "png" as const, width: 1, height: 1 }));
  const archive = await openArrayBuffer(
    await Packer.toArrayBuffer(await toDocx({ type: "doc", content }, readImage)),
  );
  const uploaded: string[] = [];
  const result = await importDocx(await archive.toArrayBuffer(), {
    uploadImage: vi.fn(async () => {
      uploaded.push(src);
      return src;
    }),
    progress: vi.fn(),
  });
  return {
    json: importHtml(result.html).json,
    xml: await archive.read("word/document.xml", "utf-8"),
  };
}
const images = (json: JSONContent) =>
  (json.content ?? []).filter((node) => node.type === "image").map((node) => node.attrs);

it("reads an exported image's caption and alignment back into the image", async () => {
  const { json, xml } = await roundTrip([
    paragraph("Before"),
    { type: "image", attrs: { src, alt: "Chart", caption: "Sales chart", textAlign: "right" } },
    { type: "image", attrs: { src, alt: "Map", caption: "Plain caption" } },
    { type: "image", attrs: { src, alt: "Logo", textAlign: "center" } },
    { type: "image", attrs: { src, alt: "Photo" } },
    paragraph("After"),
  ]);
  expect(String(xml)).toContain('<w:pStyle w:val="Caption"/>');
  expect(images(json)).toMatchObject([
    { alt: "Chart", caption: "Sales chart", textAlign: "right" },
    { alt: "Map", caption: "Plain caption" },
    { alt: "Logo", textAlign: "center" },
    { alt: "Photo" },
  ]);
  const [, map, logo, photo] = images(json);
  expect(map?.textAlign ?? null).toBeNull();
  expect(logo?.caption ?? null).toBeNull();
  expect(photo?.caption ?? null).toBeNull();
  expect(photo?.textAlign ?? null).toBeNull();
  // Captions are not left behind as separate paragraphs.
  const text = JSON.stringify(json);
  expect(text.match(/Sales chart/g)).toHaveLength(1);
  expect(text).toContain("Before");
  expect(text).toContain("After");
});

it("builds figures only from an image-only paragraph and keeps a stray caption as text", () => {
  const linked = figures(
    '<p style="text-align: center"><a href="https://example.com/"><img src="https://x.test/a.png"></a></p><p class="suite-docx-caption"><em>Linked</em></p>',
  );
  expect(linked).toBe(
    '<figure style="text-align: center"><a href="https://example.com/"><img src="https://x.test/a.png"></a><figcaption>Linked</figcaption></figure>',
  );
  // A caption with no image before it, or after a paragraph with text, stays a paragraph.
  expect(figures('<p class="suite-docx-caption">Orphan</p>')).toBe("<p>Orphan</p>");
  expect(
    figures('<p>Text <img src="https://x.test/a.png"></p><p class="suite-docx-caption x">C</p>'),
  ).toBe('<p>Text <img src="https://x.test/a.png"></p><p class="x">C</p>');
  // Two images, a justified image and an unaligned link are left alone.
  for (const html of [
    '<p style="text-align: right"><img src="https://x.test/a.png"><img src="https://x.test/b.png"></p>',
    '<p style="text-align: justify"><img src="https://x.test/a.png"></p>',
    '<p><a href="https://example.com/"><img src="https://x.test/a.png"> more</a></p>',
    '<p style="text-align: left"><a href="https://example.com/"><b>x</b></a></p>',
    '<p style="text-align: left"><a href="https://example.com/"></a></p>',
    '<p style="text-align: left"><a href="https://example.com/"><img src="https://x.test/a.png"><img src="https://x.test/b.png"></a></p>',
    '<p style="text-align: left"><span><img src="https://x.test/a.png"></span></p>',
  ])
    expect(figures(html)).toBe(html);
});
