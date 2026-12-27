// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)

import { SafeMarkdown } from "@jeswr/suite-ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { draftPhotos } from "../src/apps/journal/lib/drafts";
import { mentions, mentionsPhotoId, photoLinks } from "../src/apps/journal/lib/photo-references";
import { photo } from "./journal-photo-fixture";

it("uses the shared safe Markdown with entry headings below the page heading", () => {
  const html = renderToStaticMarkup(
    <SafeMarkdown className="jn-prose">
      {
        '# A quiet day\n\n**A small win**\n\n![track](https://foreign.example/track.png)\n\n[link](javascript:alert(1))\n\n<script>alert(1)</script><iframe src="https://foreign.example"></iframe><p onclick="alert(1)">Hidden HTML</p>\n\nKeep these words'
      }
    </SafeMarkdown>,
  );
  expect(html).toContain("<h3>A quiet day</h3>");
  expect(html).toContain("<strong>A small win</strong>");
  expect(html).toContain("Keep these words");
  for (const value of ["<script", "<iframe", "<img", "onclick", "javascript:", "foreign.example"])
    expect(html).not.toContain(value);
});

it.each([
  "\\-",
  "&#45;",
  "&#x2d;",
  "&#X2D;",
])("recognises the same %s destination in a draft as the reader", (escaped) => {
  const text = `[Only picture](${photo.replace("-", escaped)})`;
  expect(renderToStaticMarkup(<SafeMarkdown>{text}</SafeMarkdown>)).toContain(`href="${photo}"`);
  const draft = {
    id: "1",
    text,
    title: "&#128247;",
    created: new Date().toISOString(),
    updated: 1,
    location: "",
    weather: "",
    images: [],
    tags: [],
  };
  const links = draftPhotos(() => ({
    length: 1,
    key: () => 'journal:draft:1:["https://example.org/#me","https://example.org/","1"]',
    getItem: () => JSON.stringify(draft),
    setItem: () => {},
    removeItem: () => {},
  }));
  expect(links).toEqual(new Set(photoLinks(draft)));
  expect(mentions(links ?? [], photo)).toBe(true);
  expect(mentionsPhotoId(text)).toBe(true);
});
