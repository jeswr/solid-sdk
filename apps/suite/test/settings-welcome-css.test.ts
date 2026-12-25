// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8").replace(/\s+/gu, " ");

it("spaces Settings' fields, keeps its arrows whole and its headings as large as an app's", () => {
  const css = read("shell/settings/settings.css");
  expect(css).toContain(".settings-group-row h3 svg { flex: none; }");
  expect(css).toMatch(/\.settings-group-form > div:not\(\[class\]\) \{ display: grid; gap:/u);
  expect(css).toMatch(/fieldset > p:has\(\+ label\) \{ margin-block:/u);
  expect(css).toMatch(/h1:has\(\+ \.settings-content\) \{ font-size: var\(--text-xl\);/u);
  expect(css).toMatch(/:has\(\.settings-brand\) \.suite-nav-heading \{ position: absolute;/u);
});

it("keeps the phone's walkthrough guide clear of the create button and the tab bar", () => {
  const phone = read("welcome/welcome.css").split("@media (max-width: 767px)")[1];
  // The button is 56px wide and 16px from the edge, above a 56px tab bar.
  expect(phone).toMatch(
    /\[data-collapsed\] \{ inset-inline-end: 88px; bottom: calc\(56px \+ 16px/u,
  );
});
