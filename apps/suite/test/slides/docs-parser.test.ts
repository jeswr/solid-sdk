// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { renderSlideMarkdown } from "@jeswr/solid-slides";
import { marked } from "marked";
import { expect, it } from "vitest";
import { importMarkdown } from "../../src/apps/docs/lib/convert/markdown";

// Every app shares one page, so Docs' list tokenizer must not reach the parser other apps use.
it("still renders lists in a slide after Docs has loaded", () => {
  importMarkdown("- One", "one.md");
  expect(renderSlideMarkdown("- One\n- Two")).toContain("<li>One</li>");
  expect(marked.parse("- One", { async: false })).toContain("<li>One</li>");
});
