// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// Review M7: the sanitiser keeps <figure> only in the editor's own shape, so HTML import of a
// third-party figure never collapses it into a single image node.
import type { JSONContent } from "@tiptap/react";
import { expect, it } from "vitest";
import { sanitiseImport } from "../src/apps/docs/lib/convert/sanitise";
import { importHtml } from "../src/apps/docs/lib/convert/schema";

const a = "https://example.org/a.png";
const b = "https://example.org/b.png";
function nodes(json: JSONContent, type: string): JSONContent[] {
  const found = json.type === type ? [json] : [];
  return [...found, ...(json.content ?? []).flatMap((child) => nodes(child, type))];
}
const text = (json: JSONContent) =>
  nodes(json, "text")
    .map((node) => node.text)
    .join(" ");

it("keeps a one-image figure, linked or captioned, as the editor's image figure", () => {
  expect(
    sanitiseImport(`<figure><img src="${a}"><figcaption>Cap <b>one</b></figcaption></figure>`),
  ).toBe(`<figure><img src="${a}" /><figcaption>Cap <b>one</b></figcaption></figure>`);
  expect(
    sanitiseImport(`<figure>\n <a href="https://example.org/"><img src="${a}"></a>\n</figure>`),
  ).toContain("<figure>");
  const { json } = importHtml(
    `<figure><img src="${a}" alt="A"><figcaption>Sales</figcaption></figure>`,
  );
  const images = nodes(json, "image");
  expect(images).toHaveLength(1);
  expect(images[0]?.attrs?.src).toBe(a);
});

it("unwraps a figure with two images, keeping both (review M7)", () => {
  expect(sanitiseImport(`<figure><img src="${a}"><img src="${b}"></figure>`)).toBe(
    `<img src="${a}" /><img src="${b}" />`,
  );
  const { json } = importHtml(
    `<figure><img src="${a}"><img src="${b}"><figcaption>Both</figcaption></figure>`,
  );
  expect(nodes(json, "image").map((node) => node.attrs?.src)).toEqual([a, b]);
  expect(text(json)).toContain("Both");
});

it("unwraps a figure wrapping a table with an image, keeping the table (review M7)", () => {
  const { json } = importHtml(
    `<figure><table><tr><td><img src="${a}"></td><td>Cell text</td></tr></table><figcaption>Table 1</figcaption></figure>`,
  );
  expect(nodes(json, "table")).toHaveLength(1);
  expect(nodes(json, "image")).toHaveLength(1);
  expect(text(json)).toContain("Cell text");
  expect(text(json)).toContain("Table 1");
});

it("unwraps figures with stray text, two captions, a captioned image, extra link content or a nested figure", () => {
  const unwrapped = [
    `<figure>Loose text<img src="${a}"></figure>`,
    `<figure><a href="https://example.org/">Link text<img src="${a}"></a></figure>`,
    `<figure><a href="https://example.org/"><span>x</span><img src="${a}"></a></figure>`,
    `<figure><img src="${a}"><figcaption>One</figcaption><figcaption>Two</figcaption></figure>`,
    `<figure><figcaption><img src="${a}"></figcaption></figure>`,
    `<figure><p>No image</p></figure>`,
    `<figure><div><img src="${a}"></div></figure>`,
  ];
  for (const html of unwrapped) expect(sanitiseImport(html)).not.toContain("<figure");
  // A figure inside a figure: the outer one is unwrapped, the inner one-image figure stays.
  expect(sanitiseImport(`<figure><figure><img src="${a}"></figure><img src="${b}"></figure>`)).toBe(
    `<figure><img src="${a}" /></figure><img src="${b}" />`,
  );
  // Unbalanced markup cannot leave a stale verdict for a later figure.
  expect(sanitiseImport(`<figure><span><img src="${a}"></figure></span>`)).toContain("<img");
});
